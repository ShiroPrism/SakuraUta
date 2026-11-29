/**
 * 索引库文件级跨进程写锁（ADR-0038 决策 1 的**跨进程**那一层；Trellis `10-02-desktop-single-instance`）。
 *
 * 为什么要有它（2026-10-02 的事故）：`apps/desktop` 的 `indexTaskRunner` 用模块级 `currentTask`
 * 保证「索引族同一时刻至多一个任务」，但那只在**单个进程**里成立。两个进程（两个桌面端实例、
 * 或桌面端与 `pnpm dev:cli -- rebuild`）各有一把自己的进程内锁，并发跑逐曲 `DELETE + INSERT`
 * 把 `song_lyrics` 整表写成了两倍。ADR-0038 决策 1 立的是进程内口径，本模块补上跨进程口径。
 *
 * 为什么落在 `@okashi/indexer`：CLI 不 import 桌面端代码，而 `SqliteIndexer` 的五个公开写方法
 * 各自持有自己的 `new Database`；锁放桌面端的 `indexDb.ts` 只能挡「桌面端 vs 桌面端」，
 * 挡不住真实风险的那一类（桌面端 vs CLI）。于是**协议只有这一份实现**，两个调用面都从这里取
 * （R6：不得出现第二份锁路径规则 / 第二套锁文件 / 「桌面端一套 CLI 一套」）。
 *
 * ⚠️ 接管判据**只有 pid 存活**，刻意不做心跳/陈旧判定 —— 这是一次被实测推翻的设计，别改回去：
 * `better-sqlite3` 是同步 API，持有者的事件循环会在整条同步事务期间被占住，心跳定时器与
 * `run()` 在同一条线程上排队。真实库副本上量到 rebuild 的整表 DELETE 同步块 = **4.29s**
 * （549,926 行 `lyric_tokens` + FTS 触发器），而心跳间隔当时取的是 5s、陈旧阈值 15s —— 余量只有
 * 3.5 倍，且**没有任何东西保证**enrich/backfill 的单块不越过它。更要紧的是方向：陈旧判定是
 * fail-**unsafe** 的（持有者正在干活时可能把锁判给第二个进程 ⇒ 双写窗口重新打开），而本次事故里
 * 第一个持有者始终**活着** —— pid 判据会直接拒绝第二个实例（正确），陈旧判据可能在 rebuild 中途放行。
 * pid 唯一会出错的形态是"死者的 pid 被别的进程复用"，那只让我们**过度拒绝**（安全方向）。
 *
 * 代价（明确接受）：一个「活着但永久卡死」的持有者会一直占着锁，需要人工确认该进程已结束后删除
 * 锁文件；拒绝消息里给出 pid / 任务 / 起始时间 / 锁路径，正是判断所需的三样。
 *
 * 只用 Node 文件系统语义：`packages/*` 不得依赖 Electron（根 AGENTS 硬约束）。
 */
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { link, readFile, unlink, writeFile } from 'node:fs/promises';
import { threadId } from 'node:worker_threads';

/** 接管重试上限：超过就不再抢（避免两个进程互相顶掉对方的锁而成活循环）。 */
const MAX_TAKEOVER_ATTEMPTS = 3;

/**
 * 锁文件的持有者种类（拒绝消息要说清"谁在干什么"）。
 *
 * 前 5 类与 `@okashi/indexer` 的公开写方法一一对应；`remote-*` / `webdav-*` / `word-stats`
 * 是桌面端主进程的短写任务（ADR-0042 / 0071）；`metadata-backfill` / `song-duration` 是
 * 主进程用户交互路径上的短写（ADR-0038 修订注记 2026-11-28）。
 */
export type IndexWriteMode =
  | 'rebuild'
  | 'index'
  | 'upsert'
  | 'backfill-durations'
  | 'enrich-tokens'
  // 远程曲目目录与投影（ADR-0042）：remote-sync = 歌单/曲目/落定写入；remote-project = 歌词投影。
  | 'remote-sync'
  | 'remote-project'
  | 'webdav-connection-remove'
  | 'word-stats'
  // 主进程写点（ADR-0038 修订注记 2026-11-28）：元数据补全 / 播放器时长回写。
  | 'metadata-backfill'
  | 'song-duration';

/** 锁文件内容（一次性写入后关闭句柄；`nonce` 是本次持有期的随机指纹）。 */
export interface IndexLockRecord {
  pid: number;
  /** worker_thread 编号；主线程为 `null`。仅作诊断用，不参与判定。 */
  threadId: number | null;
  /**
   * 写入方一定写 `IndexWriteMode` 的取值；解析时按字符串保留 —— 未知取值**不得**被当成
   * 「坏锁」，否则新旧版本共存时旧进程的正常锁会被误判。
   */
  mode: string;
  /** 本次持有期的起始时刻（epoch ms）。 */
  startedAt: number;
  /** 人类可读的持有者标签（进程标题 + 任务种类）。 */
  holderLabel: string;
  /** 只有 nonce 相符才允许删除 —— 防止"我以为锁是我的"而删掉别人的。 */
  nonce: string;
}

/**
 * 取锁被拒（持有者进程仍活着）。消息即「索引库正被持有：pid=… 任务=… 起始=…」一行，
 * 并附锁路径 —— 那是"持有者活着但确实卡死"时唯一的人工出口。
 */
export class IndexWriteLockedError extends Error {
  /** 拒绝时读到的持有者；锁内容读不出时为 `null`（此时消息给出锁路径便于诊断）。 */
  readonly holder: IndexLockRecord | null;
  readonly lockPath: string;

  constructor(message: string, holder: IndexLockRecord | null, lockPath: string) {
    super(message);
    this.name = 'IndexWriteLockedError';
    this.holder = holder;
    this.lockPath = lockPath;
  }
}

/**
 * 跨模块副本（src 与 dist 并存时）也能认出来的判定。与 `@okashi/tts` 的 `isTtsError` 同形：
 * 调用方（桌面端 worker / CLI）只靠它决定"这是拒绝、不是没变更"。
 */
export function isIndexWriteLockedError(error: unknown): error is IndexWriteLockedError {
  if (error instanceof IndexWriteLockedError) {
    return true;
  }
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'IndexWriteLockedError';
}

/**
 * 锁文件路径的**唯一**派生规则：按库文件走 ⇒ 换 userData 目录、换端口、换 cwd 都指向同一把锁（R2），
 * 而 `dbPath` 本身只有 `resolveWorkspacePaths` / `workspaceConfig` 一份真相（R6）。
 */
export function indexLockFilePath(dbPath: string): string {
  return `${dbPath}.index.lock`;
}

function formatHolderMessage(holder: IndexLockRecord | null, lockPath: string): string {
  if (!holder) {
    return `索引库写锁内容不可读（${lockPath}）`;
  }
  const startedAt =
    Number.isFinite(holder.startedAt) && holder.startedAt > 0 ? new Date(holder.startedAt).toISOString() : '?';
  return `索引库正被持有：pid=${holder.pid} 任务=${holder.mode} 起始=${startedAt}；确认该进程已结束后删除 ${lockPath} 可强行接管`;
}

function errnoCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

/**
 * `process.kill(pid, 0)` 探活（**本模块唯一的接管判据**）：
 * - 成功返回 ⇒ 进程存在 ⇒ 拒绝，不看锁文件有多老；
 * - `ESRCH` ⇒ 不存在 ⇒ 立即接管（本次事故的形态：包装进程没了、主进程还在 ⇒ 仍然正确拒绝）；
 * - `EPERM` ⇒ 存在但我们无权探问（POSIX 语义）⇒ **算活着**，否则会去抢一个真实持有者的锁。
 * Windows 上 Node 对不存在的 pid 同样抛 `ESRCH`（signal 0 不发信号，仅做存在性检查，本机实测）。
 *
 * ⚠️ 这里**故意不**用 mtime/心跳做二次判据，理由见文件头。
 */
function processIsAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errnoCode(error) === 'EPERM';
  }
}

function parseLockRecord(raw: string): IndexLockRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }
  const candidate = parsed as Partial<IndexLockRecord>;
  if (
    typeof candidate.pid !== 'number' ||
    !Number.isInteger(candidate.pid) ||
    typeof candidate.mode !== 'string' ||
    typeof candidate.startedAt !== 'number' ||
    !Number.isFinite(candidate.startedAt) ||
    typeof candidate.nonce !== 'string' ||
    candidate.nonce.length === 0
  ) {
    return null;
  }
  return {
    pid: candidate.pid,
    threadId: typeof candidate.threadId === 'number' ? candidate.threadId : null,
    mode: candidate.mode,
    startedAt: candidate.startedAt,
    holderLabel: typeof candidate.holderLabel === 'string' ? candidate.holderLabel : '',
    nonce: candidate.nonce
  };
}

async function readLockRecord(lockPath: string): Promise<IndexLockRecord | null> {
  let raw: string;
  try {
    raw = await readFile(lockPath, 'utf8');
  } catch {
    return null;
  }
  return parseLockRecord(raw);
}

async function unlinkQuietly(target: string): Promise<void> {
  try {
    await unlink(target);
  } catch (error) {
    if (errnoCode(error) !== 'ENOENT') {
      throw error;
    }
  }
}

/**
 * 原子地"创建并带内容"：先把内容写进同目录的临时文件，再用 `link()` 挂成锁文件名。
 *
 * ⚠️ 不能用 `open('wx')` 后再 `writeFile` —— 那会留出一个"锁文件存在但内容为空"的窗口，
 * 而后人读不出内容时只能把它当垃圾接管 ⇒ 等于给并发开了门。`link()` 的语义是
 * "目标已存在则 `EEXIST`"，且新链接一旦可见内容就是完整的。临时文件与锁文件**必须同目录**
 * （同卷才允许硬链接）。
 */
async function tryCreateLock(lockPath: string, payload: string, nonce: string): Promise<boolean> {
  const tempPath = join(dirname(lockPath), `.${basename(lockPath)}.${nonce}.tmp`);
  try {
    await writeFile(tempPath, payload, 'utf8');
    try {
      await link(tempPath, lockPath);
    } catch (error) {
      if (errnoCode(error) === 'EEXIST') {
        return false;
      }
      throw error;
    }
    return true;
  } finally {
    // 链接成功后临时文件已无用途；失败路径也要清干净，不留垃圾。
    await unlink(tempPath).catch(() => undefined);
  }
}

interface AcquiredLock {
  lockPath: string;
  record: IndexLockRecord;
}

async function acquireLock(dbPath: string, mode: IndexWriteMode): Promise<AcquiredLock> {
  const lockPath = indexLockFilePath(dbPath);
  const record: IndexLockRecord = {
    pid: process.pid,
    threadId: typeof threadId === 'number' ? threadId : null,
    mode,
    startedAt: Date.now(),
    holderLabel: `${process.title?.trim() || 'node'}:${mode}`,
    nonce: randomUUID()
  };
  const payload = JSON.stringify(record);

  let takeovers = 0;
  for (;;) {
    if (await tryCreateLock(lockPath, payload, record.nonce)) {
      return { lockPath, record };
    }

    const holder = await readLockRecord(lockPath);

    // 读不出内容 ⇒ 垃圾（原子创建保证活着的人一定写得出完整内容）⇒ 接管，坏锁不得永久挡路（R4）。
    if (!holder) {
      if (takeovers >= MAX_TAKEOVER_ATTEMPTS) {
        throw new IndexWriteLockedError(
          `索引库写锁接管失败（已尝试 ${takeovers} 次）：${formatHolderMessage(null, lockPath)}`,
          null,
          lockPath
        );
      }
      takeovers += 1;
      await unlinkQuietly(lockPath);
      continue;
    }

    // 唯一的拒绝条件：持有者进程还活着。锁文件多老都不影响判定。
    if (processIsAlive(holder.pid)) {
      throw new IndexWriteLockedError(formatHolderMessage(holder, lockPath), holder, lockPath);
    }

    if (takeovers >= MAX_TAKEOVER_ATTEMPTS) {
      throw new IndexWriteLockedError(
        `索引库写锁接管失败（已尝试 ${takeovers} 次）：${formatHolderMessage(holder, lockPath)}`,
        holder,
        lockPath
      );
    }
    takeovers += 1;
    await unlinkQuietly(lockPath);
  }
}

/** 释放：只有读回的内容 nonce 与自己相符才删 —— 中途被接管说明"已经不是我的锁了"。 */
async function releaseOwnedLock(lockPath: string, nonce: string): Promise<void> {
  const holder = await readLockRecord(lockPath);
  if (!holder || holder.nonce !== nonce) {
    return;
  }
  try {
    await unlink(lockPath);
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') {
      return;
    }
    // 删不掉时锁会一直显示"被本进程持有"，直到本进程退出后由后人按 pid 判定接管。必须出声。
    console.warn(`[indexer] 索引库写锁释放失败（持有进程退出后会被自动接管）：${lockPath} — ${String(error)}`);
  }
}

/**
 * 在 `dbPath` 对应的索引库上取跨进程写锁，跑完 `run` 后释放。
 *
 * 拒绝时抛 `IndexWriteLockedError`（带 `holder`）；**调用方不得把它吞成「没有变更 / 零结果」**
 * —— 与 `@okashi/search` 的 `SearchQueryError` 同一条纪律。
 */
export async function withIndexWriteLock<T>(dbPath: string, mode: IndexWriteMode, run: () => Promise<T>): Promise<T> {
  const { lockPath, record } = await acquireLock(dbPath, mode);
  try {
    return await run();
  } finally {
    await releaseOwnedLock(lockPath, record.nonce);
  }
}

/**
 * 强制释放**属于本进程**的锁：仅限 `pid === process.pid`，否则一律不动。
 *
 * 存在的原因（design §4.5）：桌面端 `cancel()` = `worker.terminate()`，worker 内的 `finally`
 * 不会执行，锁会留在原地；而主线程与 worker **共用同一个 `process.pid`**，pid 存活判定只会
 * 把它读成"我们还活着"⇒ 没有这条强制释放，"取消后立刻重试重建"会一直被我自己的尸体挡住。
 * "同 pid"就是"我们自己"：只要本进程活着，别的进程不可能持有我们的 pid。
 *
 * 返回是否真的删掉了（`false` = 没有锁 / 锁不属于我们 / 释放失败）。
 */
export async function forceReleaseIndexLockForOwnProcess(dbPath: string): Promise<boolean> {
  const lockPath = indexLockFilePath(dbPath);
  const holder = await readLockRecord(lockPath);
  if (!holder || holder.pid !== process.pid) {
    return false;
  }
  try {
    await unlink(lockPath);
    return true;
  } catch (error) {
    if (errnoCode(error) === 'ENOENT') {
      return false;
    }
    console.warn(`[indexer] 索引库写锁强制释放失败（持有进程退出后会被自动接管）：${lockPath} — ${String(error)}`);
    return false;
  }
}
