import { EventEmitter } from 'node:events';

import type {
  LibraryChangeImpact,
  LibraryChangeReason,
  LibraryRevisionSnapshot,
  LibraryUpdatedPayload
} from '@shared/types/library.js';

/**
 * 曲库变更事件（ADR-0016 查询路径串行化的配套）：
 * 主进程内任何让「歌曲列表可见数据」发生变化的完成点（增量索引、重建、
 * 时长回填、metadata 后台补全）都通过 emitLibraryUpdated 广播；
 * main/index.ts 订阅后转发 IPC 'library-index-updated' 给 renderer，
 * renderer 收到后自动刷新歌曲列表——用户不再需要手动点刷新。
 *
 * ADR-0018 扩展：事件载荷携带曲库版本号（revision），renderer 用它判断自己手里的
 * 派生数据（词频统计等）是否仍属于当前曲库，从而在「查询参数不变但曲库换了
 * （例如音乐库路径由 D:\Music\jp 改为 F:\music\jp）」时作废缓存。
 *
 * 0.56.1：版本分两域（catalog / token）并携带 `impact`，失效范围与变化范围对齐
 * （见 `@shared/types/library`）。**影响分类只在本文件决定一次** —— 消费者不得
 * 按 reason 自行推断，否则会退化成「同一分类两份真相」。
 *
 * 无依赖的纯 EventEmitter 封装，避免服务层互相 import。
 */
const emitter = new EventEmitter();

/**
 * 各变更来源的影响类型（唯一映射表）。
 *
 * `index` 是否真的发生了内容变化由调用方判定（`hasIndexContentChange`）：本函数
 * 不猜测业务结果，只负责分类与版本推进。
 */
const IMPACT_BY_REASON: Record<LibraryChangeReason, LibraryChangeImpact> = {
  index: 'catalog',
  rebuild: 'catalog',
  'remote-import': 'catalog',
  'remote-sync': 'catalog',
  'remote-reproject': 'catalog',
  'remote-delete': 'catalog',
  'webdav-delete': 'catalog',
  enrich: 'tokens',
  'word-stats': 'tokens',
  metadata: 'view',
  'backfill-durations': 'view',
  // 扫描根集合变化不是歌词内容变化：只刷新歌曲列表 / 文件夹树，
  // 不让词频、分词、语法等派生缓存失效（ADR-0068）。
  'library-roots': 'view',
  'online-visibility': 'catalog'
};

/**
 * 曲库内容版本号（catalog）：主进程生命周期内的单调递增计数。
 *
 * 语义是「库里可被查询的歌词数据变过一次」，因此只在 emitLibraryUpdated 里自增，
 * 保证「发出事件」与「版本前进」严格一一对应。进程重启后归零不影响正确性：
 * renderer 侧的派生缓存同为会话内存在，重启即空，不存在跨进程比较旧版本的情况。
 */
let libraryRevision = 0;

/** token 版本号：catalog 变化或 enrich 实际写入 token 时前进（view 事件不动）。 */
let libraryTokenRevision = 0;

/** 读取当前曲库版本号（供 IPC / HTTP 端点的主动探测使用）。 */
export function getLibraryRevision(): number {
  return libraryRevision;
}

/** 读取双域版本快照（`GET /api/library-revision` 的响应体）。 */
export function getLibraryRevisionSnapshot(): LibraryRevisionSnapshot {
  return { revision: libraryRevision, tokenRevision: libraryTokenRevision };
}

export function onLibraryUpdated(listener: (payload: LibraryUpdatedPayload) => void): () => void {
  emitter.on('library-updated', listener);
  return () => {
    emitter.off('library-updated', listener);
  };
}

export function emitLibraryUpdated(reason: LibraryChangeReason = 'index'): void {
  const impact = IMPACT_BY_REASON[reason];
  if (impact === 'catalog') {
    libraryRevision += 1;
    libraryTokenRevision += 1;
  } else if (impact === 'tokens') {
    libraryTokenRevision += 1;
  }
  const payload: LibraryUpdatedPayload = {
    revision: libraryRevision,
    tokenRevision: libraryTokenRevision,
    reason,
    impact
  };
  emitter.emit('library-updated', payload);
}

/**
 * 增量索引是否真的改变了曲库内容。
 *
 * 判据固定为 `indexedSongs > 0 || removedSongs > 0`：`scannedSongs` / 文件事件本身
 * 都不能代替（空转扫描实测 1369 scanned / 0 indexed，却曾广播事件让面板闪屏）。
 */
export function hasIndexContentChange(summary: { indexedSongs?: number; removedSongs?: number } | null): boolean {
  const indexed = Number(summary?.indexedSongs ?? 0);
  const removed = Number(summary?.removedSongs ?? 0);
  return (Number.isFinite(indexed) && indexed > 0) || (Number.isFinite(removed) && removed > 0);
}

/** 时长回填是否真的写了库（`filled > 0`）。 */
export function hasBackfillChange(summary: { filled?: number } | null): boolean {
  const filled = Number(summary?.filled ?? 0);
  return Number.isFinite(filled) && filled > 0;
}

/** token 富化是否真的写了库（`enriched > 0`）。 */
export function hasEnrichChange(summary: { enriched?: number } | null): boolean {
  const enriched = Number(summary?.enriched ?? 0);
  return Number.isFinite(enriched) && enriched > 0;
}
