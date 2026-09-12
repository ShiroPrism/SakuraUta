import { EventEmitter } from 'node:events';

import type { LibraryChangeReason, LibraryUpdatedPayload } from '@shared/types/library.js';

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
 * 无依赖的纯 EventEmitter 封装，避免服务层互相 import。
 */
const emitter = new EventEmitter();

/**
 * 曲库版本号：主进程生命周期内的单调递增计数。
 *
 * 语义是「库里可被查询的歌词数据变过一次」，因此只在 emitLibraryUpdated 里自增，
 * 保证「发出事件」与「版本前进」严格一一对应。进程重启后归零不影响正确性：
 * renderer 侧的派生缓存同为会话内存在，重启即空，不存在跨进程比较旧版本的情况。
 */
let libraryRevision = 0;

/** 读取当前曲库版本号（供 IPC / HTTP 端点的主动探测使用）。 */
export function getLibraryRevision(): number {
  return libraryRevision;
}

export function onLibraryUpdated(listener: (payload: LibraryUpdatedPayload) => void): () => void {
  emitter.on('library-updated', listener);
  return () => {
    emitter.off('library-updated', listener);
  };
}

export function emitLibraryUpdated(reason: LibraryChangeReason = 'index'): void {
  libraryRevision += 1;
  const payload: LibraryUpdatedPayload = { revision: libraryRevision, reason };
  emitter.emit('library-updated', payload);
}
