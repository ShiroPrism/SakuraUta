import { ref } from 'vue';

import type { LibraryUpdatedPayload } from '@shared/types/library.js';

/**
 * 曲库版本（ADR-0018）：renderer 侧的唯一权威副本 + 派生缓存作废广播。
 *
 * 解决的问题：renderer 里凡是「由曲库派生、按查询参数缓存」的数据，查询参数完全可能
 * 一字未变而曲库已经换了——音乐库路径由 D:\Music\jp 改为 F:\music\jp 后，
 * 词频统计的查询仍然是 scope=library&pos=content，缓存签名不变，于是旧库的词条
 * 会被无限期复用。只有把「曲库版本」并入缓存归属，才能识别这种变化。
 *
 * 两个版本来源（互为兜底）：
 * 1. 主进程推送的 `library-index-updated` 事件（载荷带 revision）；
 * 2. 进入派生数据页面前的主动探测（IPC 'library-revision' / HTTP /api/library-revision）。
 *    事件在窗口不存在等极端情形下可能丢失，探测保证「回到页面时版本一定是对过的」。
 *
 * 版本只前进不回退：探测结果小于等于本地已知版本时视为无变化（不广播、不作废）。
 */
const corpusRevision = ref(0);
const invalidationListeners = new Set<() => void>();

/** 当前曲库版本（读用；缓存条目按它归属）。 */
export function getCorpusRevision(): number {
  return corpusRevision.value;
}

/** 只读暴露给需要感知版本变化的视图层（App.vue）。 */
export function useCorpusRevision() {
  return corpusRevision;
}

/** 订阅曲库变更：派生缓存在这里作废自己；返回退订函数。 */
export function onCorpusChanged(listener: () => void): () => void {
  invalidationListeners.add(listener);
  return () => {
    invalidationListeners.delete(listener);
  };
}

function broadcastCorpusChanged(): void {
  for (const listener of [...invalidationListeners]) {
    listener();
  }
}

/** 采纳一个更大的版本号；未前进则不广播（探测路径语义）。 */
export function applyCorpusRevision(revision: number): boolean {
  if (!Number.isFinite(revision) || revision <= corpusRevision.value) {
    return false;
  }
  corpusRevision.value = revision;
  broadcastCorpusChanged();
  return true;
}

/** 本地推进版本（拿不到版本号时的兜底：宁多作废一次，也不留旧数据）。 */
export function markCorpusChanged(): void {
  corpusRevision.value += 1;
  broadcastCorpusChanged();
}

/**
 * 事件载荷入口：主进程的变更事件本身就是「曲库变了」的信号，
 * 因此版本号不小于本地已知版本即按变更处理（只有明显过期的事件才忽略）。
 */
export function applyLibraryUpdatedPayload(payload: LibraryUpdatedPayload | null | undefined): void {
  const revision = Number(payload?.revision);
  if (!Number.isFinite(revision)) {
    markCorpusChanged();
    return;
  }

  if (revision < corpusRevision.value) {
    return; // 迟到的事件：本地已通过探测知道更新的版本
  }

  corpusRevision.value = revision;
  broadcastCorpusChanged();
}

function readRevisionFromPayload(payload: unknown): number {
  const value = (payload as { revision?: unknown } | null)?.revision;
  return typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN;
}

/**
 * 主动探测主进程当前曲库版本。IPC 桥优先（桌面端），否则回落到 HTTP（浏览器模式）。
 * 探测失败保持现有版本；返回是否发生了版本前进。
 */
export async function syncCorpusRevision(): Promise<boolean> {
  try {
    if (window.okashi) {
      // 桌面端只走 IPC：桥在但方法缺失意味着主进程/preload 是旧构建，
      // 此时静默跳过，不退化成 HTTP（那只会换来一个 404 控制台噪声）。
      const bridge: { getLibraryRevision?: () => Promise<number> } = window.okashi;
      if (!bridge.getLibraryRevision) {
        return false;
      }
      return applyCorpusRevision(Number(await bridge.getLibraryRevision()));
    }

    const response = await fetch('http://localhost:3001/api/library-revision');
    if (!response.ok) {
      return false;
    }
    return applyCorpusRevision(readRevisionFromPayload(await response.json()));
  } catch {
    return false;
  }
}
