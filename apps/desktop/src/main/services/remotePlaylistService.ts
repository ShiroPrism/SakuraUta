/**
 * 在线歌单的用户数据删除用例（ADR-0042 2026-10-18 修订注记）。
 *
 * 删除是一次无网络 I/O 的短事务：不扩成第八类 worker 任务，也不在 main 里重写删库 SQL。
 * 唯一写入形态：
 * - 连接经 `indexDb.openIndexWrite`（ADR-0038 决策 2）；
 * - 跨进程互斥经 `@okashi/indexer` 的 `withIndexWriteLock`（唯一锁协议）；
 * - 行级删除经 `@okashi/indexer` 的 `deleteRemotePlaylistRow`（唯一 SQL 实现）。
 * - 删除事务提交后启动 `word-stats` light 任务（ADR-0071）；主进程不做同步重建。
 */

import { deleteRemotePlaylistRow, isIndexWriteLockedError, withIndexWriteLock } from '@okashi/indexer';

import { emitLibraryUpdated } from './libraryEvents.js';
import { getCurrentIndexTask } from './indexTaskRunner.js';
import { openIndexWrite } from './indexDb.js';
import * as importService from './importService.js';
import { getRemotePlaylistDetail } from './remoteLibraryService.js';
import { rebuildWordStatsInBackground } from './wordStatsRebuildService.js';

export type DeleteRemotePlaylistOutcome =
  | { ok: true; removedTracks: number; retainedTracks: number }
  | { ok: false; code: 'not_found' | 'busy' | 'locked' | 'failed'; message: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const BUSY_MESSAGE = '在线导入、同步或索引任务正在运行，请等待完成后再删除';

/** 忙判定取后端真值（不依赖 renderer 缓存）：覆盖导入 / 同步 / 索引族全部任务。 */
function taskIsRunning(): boolean {
  return importService.isRunning() || getCurrentIndexTask() !== null;
}

/**
 * 删除一张在线歌单：歌单行 + 成员关系 + 本次失去全部引用且未本地化的远程曲目及其歌词投影。
 * 历史已本地化曲目、仍被其他歌单引用的曲目、本地文件 / `song_state` / 本地语料与缓存均不触碰。
 */
export async function deleteRemotePlaylist(input: {
  dbPath: string;
  playlistRowId: number;
}): Promise<DeleteRemotePlaylistOutcome> {
  if (taskIsRunning()) {
    return { ok: false, code: 'busy', message: BUSY_MESSAGE };
  }

  try {
    if (getRemotePlaylistDetail(input.dbPath, input.playlistRowId) === null) {
      return { ok: false, code: 'not_found', message: '在线歌单不存在' };
    }

    const outcome = await withIndexWriteLock(input.dbPath, 'remote-sync', async () => {
      // 取锁窗口里可能刚好有任务启动（导入的「启动中」态在 await 之后才落句柄）；
      // 取到锁后再判一次，避免删到一半与任务抢写。
      if (taskIsRunning()) {
        return { kind: 'busy' as const };
      }
      const db = openIndexWrite(input.dbPath);
      try {
        const result = db.transaction(() => deleteRemotePlaylistRow(db, input.playlistRowId)).immediate();
        return {
          kind: 'done' as const,
          result
        };
      } finally {
        db.close();
      }
    });

    if (outcome.kind === 'busy') {
      return { ok: false, code: 'busy', message: BUSY_MESSAGE };
    }

    if (!outcome.result.deleted) {
      return { ok: false, code: 'not_found', message: '在线歌单不存在' };
    }

    // 删除已提交：广播失败只记日志，绝不把已落库的删除报成失败（用户重试会得到 404）。
    try {
      emitLibraryUpdated('remote-delete');
    } catch (error) {
      console.error('Remote playlist delete: library update emit failed:', error);
    }
    if (outcome.result.removedTrackIds.length > 0) {
      void rebuildWordStatsInBackground(input.dbPath);
    }
    return {
      ok: true,
      removedTracks: outcome.result.removedTrackIds.length,
      retainedTracks: outcome.result.retainedTrackIds.length
    };
  } catch (error) {
    if (isIndexWriteLockedError(error)) {
      return { ok: false, code: 'locked', message: messageOf(error) };
    }
    console.error('Remote playlist delete error:', error);
    return { ok: false, code: 'failed', message: messageOf(error) };
  }
}
