/**
 * 删除类短事务之后的词频派生表后台重建（ADR-0071）。
 *
 * 主进程只启动索引族 light 任务；真正的 better-sqlite3 重建在 `indexWorker` 内执行，
 * 避免真实库约 12.5s 的同步写阻塞 HTTP / 窗口事件循环。删除事务已先作废
 * `word_stats_meta`，任务失败时下一次 index/rebuild 会按 meta 缺失自愈。
 */
import { emitLibraryUpdated } from './libraryEvents.js';
import { startIndexTask } from './indexTaskRunner.js';
import { getWorkspacePaths } from './workspaceConfig.js';

export async function rebuildWordStatsInBackground(targetDbPath?: string): Promise<void> {
  try {
    const dbPath = targetDbPath ?? (await getWorkspacePaths()).dbPath;
    const task = await startIndexTask({
      mode: 'word-stats',
      dbPath,
      audioDirs: [],
      lyricsDirs: [],
      videoDirs: [],
      subtitleDirs: [],
      jaDictKind: '',
      zhDictKind: '',
      commitEverySongs: 1
    });
    const result = await task.done;
    if (!result.ok) {
      if (!result.cancelled) {
        console.error(`[word-stats] ${result.error ?? '重建失败'}`);
      }
      return;
    }
    emitLibraryUpdated('word-stats');
  } catch (error) {
    console.error('[word-stats] 启动后台重建失败：', error instanceof Error ? error.message : error);
  }
}
