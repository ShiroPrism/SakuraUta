import { EventEmitter } from 'node:events';

/**
 * 曲库变更事件（ADR-0016 查询路径串行化的配套）：
 * 主进程内任何让「歌曲列表可见数据」发生变化的完成点（增量索引、重建、
 * 时长回填、metadata 后台补全）都通过 emitLibraryUpdated 广播；
 * main/index.ts 订阅后转发 IPC 'library-index-updated' 给 renderer，
 * renderer 收到后自动刷新歌曲列表——用户不再需要手动点刷新。
 *
 * 无依赖的纯 EventEmitter 封装，避免服务层互相 import。
 */
const emitter = new EventEmitter();

export function onLibraryUpdated(listener: () => void): () => void {
  emitter.on('library-updated', listener);
  return () => {
    emitter.off('library-updated', listener);
  };
}

export function emitLibraryUpdated(): void {
  emitter.emit('library-updated');
}
