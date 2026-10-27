import { ref } from 'vue';

import type { LibraryRevisionSnapshot, LibraryUpdatedPayload } from '@shared/types/library.js';

import { apiClient } from '../utils/apiClient.js';

/**
 * 曲库版本（ADR-0018）：renderer 侧的唯一权威副本 + 派生缓存作废广播。
 *
 * 解决的问题：renderer 里凡是「由曲库派生、按查询参数缓存」的数据，查询参数完全可能
 * 一字未变而曲库已经换了——音乐库路径由 D:\Music\jp 改为 F:\music\jp 后，
 * 词频统计的查询仍然是 scope=library&pos=content，缓存签名不变，于是旧库的词条
 * 会被无限期复用。只有把「曲库版本」并入缓存归属，才能识别这种变化。
 *
 * 两个版本来源（互为兜底）：
 * 1. 主进程推送的 `library-index-updated` 事件（载荷带 revision，走 IPC —— 原生面）；
 * 2. 进入派生数据页面前的主动探测（HTTP `/api/library-revision`，见 `utils/apiClient`）。
 *    事件在窗口不存在等极端情形下可能丢失，探测保证「回到页面时版本一定是对过的」。
 *
 * 版本只前进不回退：探测结果小于等于本地已知版本时视为无变化（不广播、不作废）。
 *
 * 0.56.1：版本分两域，广播带「哪个域变了」。
 *
 * 单域版本的缺陷是失效范围与变化范围脱节：一次只改时长/metadata 的事件也会让歌词、
 * 语法与分词缓存整批清空，全屏面板于是闪空、语法页签被顶回「滚动歌词」。现在：
 * - `revision`（catalog）= 曲目集合 / 歌词原文 / 时间轴 / 投影；
 * - `tokenRevision` = 分词 token（`enrich` 或 catalog 变化）。
 *
 * 归属：歌词行 / 歌词元信息 / 语法只看 catalog；分词与词频统计看 token。
 * catalog 必须**同时**推进两域，否则分词会继续吃旧 token（旧库串味）。
 */
const catalogRevision = ref(0);
const libraryTokenRevision = ref(0);

export interface CorpusChange {
  /** 曲目集合或歌词数据变化：歌词行 / 元信息 / 语法缓存据此作废。 */
  catalogChanged: boolean;
  /** 分词 token 变化：分词行与词频统计缓存据此作废。 */
  tokensChanged: boolean;
  revision: number;
  tokenRevision: number;
}

const invalidationListeners = new Set<(change: CorpusChange) => void>();

/** 当前曲库内容版本（catalog）。歌词类缓存条目按它归属。 */
export function getCorpusRevision(): number {
  return catalogRevision.value;
}

/** 当前 token 版本。分词行与词频统计缓存按它归属。 */
export function getTokenRevision(): number {
  return libraryTokenRevision.value;
}

/** 只读暴露给需要感知版本变化的视图层（App.vue）。 */
export function useCorpusRevision() {
  return catalogRevision;
}

/** 订阅曲库变更：派生缓存在这里作废自己；返回退订函数。 */
export function onCorpusChanged(listener: (change: CorpusChange) => void): () => void {
  invalidationListeners.add(listener);
  return () => {
    invalidationListeners.delete(listener);
  };
}

function broadcastCorpusChanged(change: CorpusChange): void {
  for (const listener of [...invalidationListeners]) {
    listener(change);
  }
}

function isFiniteVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * 采纳一个更大的 catalog 版本号；未前进则不广播（探测路径语义）。
 *
 * 兼容入口：按「catalog 变化」处理并**同步推进 token 版本**（catalog 必然换 token）。
 */
export function applyCorpusRevision(revision: number): boolean {
  if (!isFiniteVersion(revision) || revision <= catalogRevision.value) {
    return false;
  }
  catalogRevision.value = revision;
  libraryTokenRevision.value = Math.max(libraryTokenRevision.value, revision);
  broadcastCorpusChanged({
    catalogChanged: true,
    tokensChanged: true,
    revision: catalogRevision.value,
    tokenRevision: libraryTokenRevision.value
  });
  return true;
}

/** 本地推进两域版本（拿不到版本号时的兜底：宁多作废一次，也不留旧数据）。 */
export function markCorpusChanged(): void {
  catalogRevision.value += 1;
  libraryTokenRevision.value += 1;
  broadcastCorpusChanged({
    catalogChanged: true,
    tokensChanged: true,
    revision: catalogRevision.value,
    tokenRevision: libraryTokenRevision.value
  });
}

/**
 * 事件载荷入口：按 `impact` 只推进对应域并只广播该域。
 *
 * - `catalog`：两域一起推进（token 必须跟着换，否则分词串库）；
 * - `tokens`：只推进 token 版本，歌词 / 元信息 / 语法缓存保持可见；
 * - `view`：不推进任何版本、不广播（歌曲列表刷新由调用方单独触发）。
 *
 * 载荷缺字段（旧主进程 / 测试构造）时保守处理：无 impact 视为 catalog，
 * 缺 tokenRevision 视为与 catalog 同版本。
 */
export function applyLibraryUpdatedPayload(payload: LibraryUpdatedPayload | null | undefined): void {
  const revision = Number(payload?.revision);
  if (!Number.isFinite(revision)) {
    markCorpusChanged();
    return;
  }

  const impact = payload?.impact ?? 'catalog';
  if (impact === 'view') {
    return; // 展示信息变化：不作废任何派生缓存，也不推版本
  }

  const rawTokenRevision = (payload as { tokenRevision?: unknown } | null)?.tokenRevision;
  const payloadTokenRevision = isFiniteVersion(rawTokenRevision) ? rawTokenRevision : revision;

  const catalogAdvanced = impact === 'catalog' && revision > catalogRevision.value;
  // catalog 必然换 token：即使载荷里的 tokenRevision 看起来没前进（乱序事件），
  // 分词缓存也必须按「token 已变」处理，否则会继续吃旧库 token。
  const tokensAdvanced = payloadTokenRevision > libraryTokenRevision.value || catalogAdvanced;
  if (!catalogAdvanced && !tokensAdvanced) {
    return; // 迟到或重复的事件：本地已通过探测知道更新的版本
  }

  if (catalogAdvanced) {
    catalogRevision.value = revision;
  }
  if (tokensAdvanced) {
    libraryTokenRevision.value = Math.max(libraryTokenRevision.value, payloadTokenRevision, revision);
  }
  broadcastCorpusChanged({
    catalogChanged: catalogAdvanced,
    tokensChanged: tokensAdvanced,
    revision: catalogRevision.value,
    tokenRevision: libraryTokenRevision.value
  });
}

function readSnapshotFromPayload(payload: unknown): LibraryRevisionSnapshot | null {
  const record = payload as { revision?: unknown; tokenRevision?: unknown } | null;
  const revision = record?.revision;
  if (!isFiniteVersion(revision)) {
    return null;
  }
  return {
    revision,
    tokenRevision: isFiniteVersion(record?.tokenRevision) ? record.tokenRevision : revision
  };
}

/**
 * 主动探测主进程当前曲库版本（HTTP；ADR-0018 的「探测」通道）。
 * 事件推送（`onLibraryUpdated`）不走这里 —— 那是原生面。
 * 两域分别比较、只广播实际前进的域（事件丢失后 token 数据也能收敛）。
 * 探测失败保持现有版本；返回是否发生了任一版本前进。
 */
export async function syncCorpusRevision(): Promise<boolean> {
  try {
    const snapshot = readSnapshotFromPayload(await apiClient.libraryRevision());
    if (!snapshot) {
      return false;
    }
    const catalogAdvanced = snapshot.revision > catalogRevision.value;
    // 与事件路径同一条口径：catalog 前进必然意味着 token 也换了。
    const tokensAdvanced = snapshot.tokenRevision > libraryTokenRevision.value || catalogAdvanced;
    if (!catalogAdvanced && !tokensAdvanced) {
      return false;
    }
    if (catalogAdvanced) {
      catalogRevision.value = snapshot.revision;
    }
    if (tokensAdvanced) {
      libraryTokenRevision.value = Math.max(libraryTokenRevision.value, snapshot.tokenRevision);
    }
    broadcastCorpusChanged({
      catalogChanged: catalogAdvanced,
      tokensChanged: tokensAdvanced,
      revision: catalogRevision.value,
      tokenRevision: libraryTokenRevision.value
    });
    return true;
  } catch {
    return false;
  }
}
