/**
 * 索引库文件级跨进程写锁的用例（`writeLock.ts`；ADR-0038 决策 1 的跨进程层）。
 *
 * 存在的原因：2026-10-02 深夜两个进程并发跑索引族，把 `song_lyrics` 整表写成两倍
 * （Trellis `10-02-desktop-single-instance`）。这里的用例钉住"闸门真的会拒绝第二个写者"
 * 这件事本身，而不是只钉住协议函数的返回值。
 *
 * ⚠️ 环境无关（仓库纪律）：全部夹具都在 `fs.mkdtemp(os.tmpdir())` 下，**绝不**指向真实曲库根
 * `data/`；"应当被拒绝 / 应当失败"的输入一律自造。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { StubJpNlpAnalyzer } from '@okashi/jp-nlp';
import {
  IndexWriteLockedError,
  SqliteIndexer,
  forceReleaseIndexLockForOwnProcess,
  indexLockFilePath,
  isIndexWriteLockedError,
  withIndexWriteLock,
  type IndexLockRecord
} from '../src/index.js';

const LRC_SONG_ONE = `[00:01.00]創聖のアクエリオン
[00:02.50]意識し合わずに
[00:04.00]時を過ごした
`;

const LRC_SONG_TWO = `[00:00.35]風の記憶
[00:03.00]抱きしめて
[00:06.50]もう一度
`;

async function makeDbPath(label: string): Promise<{ dir: string; dbPath: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), `okashi-write-lock-${label}-`));
  return { dir, dbPath: path.join(dir, 'okashi.sqlite') };
}

/** 两份歌 + 两份 lrc 的最小夹具库（`rebuild` 产出 6 行歌词，时间戳互不重复）。 */
async function makeLibrary(): Promise<{ dir: string; dbPath: string }> {
  const { dir, dbPath } = await makeDbPath('library');
  await writeFile(path.join(dir, 'song1.mp3'), Buffer.from('dummy-audio-bytes'));
  await writeFile(path.join(dir, 'song1.lrc'), LRC_SONG_ONE, 'utf8');
  await writeFile(path.join(dir, 'song2.mp3'), Buffer.from('dummy-audio-bytes'));
  await writeFile(path.join(dir, 'song2.lrc'), LRC_SONG_TWO, 'utf8');
  return { dir, dbPath };
}

function makeIndexer(dir: string, dbPath: string): SqliteIndexer {
  // StubJpNlpAnalyzer：index/rebuild 阶段本来就不跑分词引擎（两阶段入库，ADR-0007），
  // 传桩是为了不依赖词典资产（`pnpm fetch:dicts`），保持环境无关。
  return new SqliteIndexer({ dbPath, libraryDir: dir, analyzer: new StubJpNlpAnalyzer() });
}

async function readLock(dbPath: string): Promise<IndexLockRecord> {
  return JSON.parse(await readFile(indexLockFilePath(dbPath), 'utf8')) as IndexLockRecord;
}

async function lockExists(dbPath: string): Promise<boolean> {
  try {
    await readFile(indexLockFilePath(dbPath), 'utf8');
    return true;
  } catch {
    return false;
  }
}

/** 写一份"伪造的他人锁"（模拟另一个进程留下的锁文件），返回其内容。 */
async function writeForgedLock(dbPath: string, override: Partial<IndexLockRecord> | string): Promise<void> {
  const lockPath = indexLockFilePath(dbPath);
  if (typeof override === 'string') {
    await writeFile(lockPath, override, 'utf8');
    return;
  }
  const record: IndexLockRecord = {
    pid: 999_999,
    threadId: null,
    mode: 'rebuild',
    startedAt: Date.now(),
    holderLabel: 'forged-holder',
    nonce: 'forged-nonce',
    ...override
  };
  await writeFile(lockPath, JSON.stringify(record), 'utf8');
}

/**
 * 找一个**保证不存在**的 pid：不硬编码数字（Windows 的 pid 空间与本机负载都不可假设），
 * 用 `process.kill(pid, 0)` 抛 `ESRCH` 作为判据 —— 与 `writeLock.ts` 里的探活同一口径。
 */
function findDeadPid(): number {
  for (let candidate = 4_000_000; candidate < 4_000_100; candidate += 1) {
    try {
      process.kill(candidate, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
        return candidate;
      }
    }
  }
  throw new Error('夹具前提不成立：找不到一个不存在的 pid');
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/** 等锁内容真的可读（避免与持有者的"创建 → 写内容"抢跑）。 */
async function waitForLock(dbPath: string): Promise<IndexLockRecord> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      const record = await readLock(dbPath);
      if (typeof record?.nonce === 'string' && record.nonce.length > 0) {
        return record;
      }
    } catch {
      // 还没创建 / 半写：继续等
    }
    await sleep(5);
  }
  throw new Error(`锁文件迟迟不可读：${indexLockFilePath(dbPath)}`);
}

/** `(song_id, timestamp, original_text)` 的重复组数 + 总行数（AC3 的判据，与事故现场同口径）。 */
function measureLyricGroups(dbPath: string): { rows: number; groups: number; extraRows: number } {
  const db = new Database(dbPath, { readonly: true });
  try {
    const rows = db.prepare('SELECT COUNT(*) AS n FROM song_lyrics').get() as { n: number };
    const groups = db
      .prepare(
        `
          SELECT COUNT(*) AS n FROM (
            SELECT song_id, timestamp, original_text
            FROM song_lyrics
            GROUP BY song_id, timestamp, original_text
            HAVING COUNT(*) > 1
          )
        `
      )
      .get() as { n: number };
    const extra = db
      .prepare(
        `
          SELECT COALESCE(SUM(c - 1), 0) AS n FROM (
            SELECT COUNT(*) AS c FROM song_lyrics GROUP BY song_id, timestamp, original_text
          )
        `
      )
      .get() as { n: number };
    return { rows: Number(rows.n), groups: Number(groups.n), extraRows: Number(extra.n) };
  } finally {
    db.close();
  }
}

test('indexLockFilePath：锁路径按库文件派生（唯一一份规则）', () => {
  assert.equal(indexLockFilePath(path.join('data', 'okashi.sqlite')), path.join('data', 'okashi.sqlite.index.lock'));
});

test('取锁成功：锁内容含 pid/mode/nonce，结束后文件消失', async () => {
  const { dir, dbPath } = await makeDbPath('acquire');
  try {
    let seenDuringRun: IndexLockRecord | null = null;
    const result = await withIndexWriteLock(dbPath, 'enrich-tokens', async () => {
      seenDuringRun = await readLock(dbPath);
      return 'done';
    });

    assert.equal(result, 'done');
    const record = seenDuringRun as unknown as IndexLockRecord;
    assert.equal(record.pid, process.pid);
    assert.equal(record.mode, 'enrich-tokens');
    assert.equal(typeof record.nonce, 'string');
    assert.ok((record.nonce ?? '').length > 0);
    assert.equal(typeof record.startedAt, 'number');
    assert.ok(record.holderLabel.includes('enrich-tokens'));
    assert.equal(await lockExists(dbPath), false, 'finally 必须把锁清掉');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('第二个持有者被拒：抛 IndexWriteLockedError 且 holder 可读', async () => {
  const { dir, dbPath } = await makeDbPath('reject');
  try {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holder = withIndexWriteLock(dbPath, 'rebuild', () => gate);
    const held = await waitForLock(dbPath);

    let caught: unknown;
    try {
      await withIndexWriteLock(dbPath, 'index', async () => '不该跑到这里');
    } catch (error) {
      caught = error;
    }

    assert.ok(caught instanceof IndexWriteLockedError, '活着且心跳新鲜的锁必须被拒绝');
    assert.ok(isIndexWriteLockedError(caught), '跨副本判定也要认');
    const error = caught as IndexWriteLockedError;
    assert.equal(error.holder?.pid, held.pid);
    assert.equal(error.holder?.mode, 'rebuild');
    assert.equal(error.holder?.startedAt, held.startedAt, '拒绝必须给出持有者身份（AC3/AC4）');
    assert.match(error.message, /^索引库正被持有：pid=\d+ 任务=rebuild 起始=\S+/);

    release();
    await holder;
    assert.equal(await lockExists(dbPath), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('持有者 pid 已死 ⇒ 立即接管（锁文件 mtime 再新鲜也不需等待）', async () => {
  const { dir, dbPath } = await makeDbPath('dead-pid');
  try {
    const deadPid = findDeadPid();
    await writeForgedLock(dbPath, { pid: deadPid, nonce: 'dead-holder-nonce' });

    const acquired = await withIndexWriteLock(dbPath, 'index', async () => await readLock(dbPath));
    assert.equal(acquired.pid, process.pid, '死锁应被接管');
    assert.notEqual(acquired.nonce, 'dead-holder-nonce');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * 本版推翻「心跳陈旧即接管」的回归测试。
 *
 * 原设计用 mtime 陈旧做第二条接管判据，而 `better-sqlite3` 是同步 API：持有者在跑一条长事务时
 * 心跳定时器与它排在同一条线程上，根本发不出去（真实库副本上量到整表 DELETE = 4.29s，而心跳间隔
 * 当时取 5s）。⇒ 陈旧判定会把**正在干活**的持有者抢掉，双写窗口重新打开。本次事故的第一个持有者
 * 始终活着，pid 判据会直接拒绝第二个实例，陈旧判据则可能在 rebuild 中途放行。
 */
test('持有者进程还活着 ⇒ 锁文件老到 60 秒前也拒绝（mtime 不参与判定）', async () => {
  const { dir, dbPath } = await makeDbPath('alive-but-old');
  try {
    // pid 用一个确实活着的（就是我们自己）：证明"活着"这一条单独就足以拒绝。
    await writeForgedLock(dbPath, { pid: process.pid, nonce: 'alive-holder-nonce' });
    const past = new Date(Date.now() - 60_000);
    await utimes(indexLockFilePath(dbPath), past, past);

    await assert.rejects(
      () => withIndexWriteLock(dbPath, 'rebuild', async () => undefined),
      (error: unknown) => {
        assert.ok(isIndexWriteLockedError(error), '应抛 IndexWriteLockedError');
        assert.equal(error.holder?.nonce, 'alive-holder-nonce', '拒绝消息要能报出持有者');
        return true;
      }
    );

    const left = await readLock(dbPath);
    assert.equal(left.nonce, 'alive-holder-nonce', '被拒的一方不得把活着的持有者的锁删掉');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('锁内容是坏 JSON ⇒ 视为垃圾并接管（原子创建保证活着的持有者一定写得出完整内容）', async () => {
  const { dir, dbPath } = await makeDbPath('broken');
  try {
    await writeForgedLock(dbPath, '{ "pid": 123, "mode": '); // 半写 / 被人塞坏
    const acquired = await withIndexWriteLock(dbPath, 'index', async () => await readLock(dbPath));
    assert.equal(acquired.pid, process.pid);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * 创建必须是"存在即内容完整"：`open('wx')` + 后写内容会留出一个空内容窗口，
 * 而后人读不出内容时按垃圾接管 ⇒ 两个进程同时自认为持有者，锁当场失效。
 * 同一拍并发是这里唯一能稳定复现该窗口的形态。
 */
test('创建是原子的：锁一可见内容就完整，后人只能被拒不能接管', async () => {
  const { dir, dbPath } = await makeDbPath('atomic-create');
  try {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = withIndexWriteLock(dbPath, 'rebuild', () => gate);
    await waitForLock(dbPath);

    // 此刻第二个发起者读到的是**完整内容**（而不是空文件）⇒ 只能按"活着的人持有"被拒。
    // 若创建用 open('wx') + 后写内容，这里会读到空内容 ⇒ 被判垃圾 ⇒ 两个进程同时自认为持有者。
    let secondError: unknown = null;
    try {
      await withIndexWriteLock(dbPath, 'index', async () => 'second-won');
    } catch (error) {
      secondError = error;
    }
    assert.ok(isIndexWriteLockedError(secondError), '第二个发起者必须被拒，而不是接管一个空内容的锁');
    assert.equal(secondError.holder?.mode, 'rebuild', '拒绝消息里的持有者就是先到者');

    release();
    await first;

    const leftovers = (await readdir(dir)).filter((name) => name.includes('.tmp'));
    assert.deepEqual(leftovers, [], `临时文件必须清干净，实际残留 ${leftovers.join(', ')}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('forceReleaseIndexLockForOwnProcess：pid 相符才删，不符不许删', async () => {
  const { dir, dbPath } = await makeDbPath('force-release');
  try {
    // ① 别人的锁（foreign pid）：一个字节都不能动。
    await writeForgedLock(dbPath, { pid: findDeadPid(), nonce: 'foreign-nonce' });
    const foreign = await readLock(dbPath);
    assert.equal(await forceReleaseIndexLockForOwnProcess(dbPath), false);
    assert.equal((await readLock(dbPath)).nonce, foreign.nonce, '绝不误删他人锁');

    // ② 我们自己的锁（worker 被 terminate 后残留的形态）：立刻回收。
    await writeForgedLock(dbPath, { pid: process.pid, nonce: 'own-nonce' });
    assert.equal(await forceReleaseIndexLockForOwnProcess(dbPath), true);
    assert.equal(await lockExists(dbPath), false);

    // ③ 根本没有锁：空操作，不抛错（正常完成路径每次都会走到这里）。
    assert.equal(await forceReleaseIndexLockForOwnProcess(dbPath), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('释放比对 nonce：中途被接管时不误删接手的锁', async () => {
  const { dir, dbPath } = await makeDbPath('nonce');
  try {
    const thief: IndexLockRecord = {
      pid: findDeadPid(),
      threadId: null,
      mode: 'index',
      startedAt: Date.now(),
      holderLabel: 'thief',
      nonce: 'thief-nonce'
    };
    await withIndexWriteLock(dbPath, 'index', async () => {
      const ours = await readLock(dbPath);
      assert.equal(ours.pid, process.pid);
      // 模拟"另一个进程按陈旧判定接管"：内容换成别人的 nonce + 别人的 pid。
      await writeFile(indexLockFilePath(dbPath), JSON.stringify(thief), 'utf8');
    });

    assert.equal(await lockExists(dbPath), true, 'nonce 不符 ⇒ 那不是我们的锁，不得删');
    assert.equal((await readLock(dbPath)).nonce, thief.nonce);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('不做同进程重入：嵌套取锁响亮失败', async () => {
  const { dir, dbPath } = await makeDbPath('reentrancy');
  try {
    let caught: unknown;
    try {
      await withIndexWriteLock(dbPath, 'index', () => withIndexWriteLock(dbPath, 'index', async () => undefined));
    } catch (error) {
      caught = error;
    }
    assert.ok(isIndexWriteLockedError(caught), '嵌套必须失败（五个写方法彼此不调用，真嵌套属编程错误）');
    assert.equal(await lockExists(dbPath), false, '内层失败后外层仍要正常释放');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('索引器写入口：锁被他人持有时 rebuild/index/enrich 一律明确拒绝，且不写任何东西（AC3）', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    // 单写者基线。
    await makeIndexer(dir, dbPath).rebuild();
    const baseline = measureLyricGroups(dbPath);
    assert.equal(baseline.rows, 6, '夹具应有 6 行歌词');
    assert.equal(baseline.groups, 0, '夹具基线重复组应为 0（真实库的基线是 2，夹具自测得出）');

    // 一个持有者 + 一个被拒的写者。
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holder = withIndexWriteLock(dbPath, 'rebuild', () => gate);
    await waitForLock(dbPath);

    for (const attempt of ['rebuild', 'index', 'enrichTokens', 'backfillDurations'] as const) {
      let caught: unknown;
      try {
        const indexer = makeIndexer(dir, dbPath);
        await (attempt === 'rebuild'
          ? indexer.rebuild()
          : attempt === 'index'
            ? indexer.index()
            : attempt === 'enrichTokens'
              ? indexer.enrichTokens()
              : indexer.backfillDurations());
      } catch (error) {
        caught = error;
      }
      assert.ok(isIndexWriteLockedError(caught), `${attempt} 应被拒绝（不得静默并发）`);
      assert.equal((caught as IndexWriteLockedError).holder?.mode, 'rebuild', '拒绝要报出当前持有者');
    }

    release();
    await holder;
    assert.deepEqual(measureLyricGroups(dbPath), baseline, '被拒的写者必须一行都不写');
    assert.equal(await lockExists(dbPath), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('upsert([]) 不取锁（空写入不进索引库）', async () => {
  const { dir, dbPath } = await makeDbPath('upsert-empty');
  try {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holder = withIndexWriteLock(dbPath, 'upsert', () => gate);
    const held = await waitForLock(dbPath);

    await makeIndexer(dir, dbPath).upsert([]); // 不应抛锁冲突

    assert.equal((await readLock(dbPath)).nonce, held.nonce, '空 upsert 不得碰锁');
    release();
    await holder;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('upsert(records) 走锁：写入生效且不残留锁', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    await makeIndexer(dir, dbPath).index();
    const before = measureLyricGroups(dbPath);

    await makeIndexer(dir, dbPath).upsert([
      { songId: 'upsert-probe', lineIndex: 0, time: 1.5, base: '', surface: '', rawText: '追加された行' }
    ]);

    assert.equal(measureLyricGroups(dbPath).rows, before.rows + 1, '一条新行应落库');
    assert.equal(await lockExists(dbPath), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('真实写入口跑完后不残留锁；两次串行（backfill → enrich 同进程链）不被自己顶掉', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    assert.equal(await lockExists(dbPath), false);

    // 既有串行链：同一次索引完成后的 backfill → enrich 各自取锁、各自释放。
    await indexer.backfillDurations();
    assert.equal(await lockExists(dbPath), false);
    await indexer.enrichTokens();
    assert.equal(await lockExists(dbPath), false);

    // 连续两次（互不重叠）必须都能取到锁 —— 锁不得把正常的串行推进变成互顶（AC5）。
    const second = await indexer.index();
    assert.equal(second.scannedSongs, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
