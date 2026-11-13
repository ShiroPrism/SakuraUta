/**
 * 命中队列首屏渲染上限（hits-only）。命中队列的数据本身按页加载（ADR-0055），这里只限制
 * 挂载到 DOM 的条目数，播放顺序 / 游标语义不变，避免大搜索结果（如 2 万条命中）打开队列时整树重挂。
 *
 * 曲目队列是本地列表的全量快照，改走固定行高虚拟窗口（`PlaybackQueueList.vue` 内联），
 * **不消费**这里的 DOM 前缀。别把它加回曲目队列。
 */
export const INITIAL_QUEUE_ENTRY_LIMIT = 200;
export const QUEUE_ENTRY_PAGE = 200;

/** 可见前缀长度：至少 `limit`，且必须覆盖 currentIndex（当前播放项不得被截掉）。 */
export function queueVisibleCount(total: number, currentIndex: number, limit: number): number {
  const safeTotal = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  const currentNeed = Number.isFinite(currentIndex) && currentIndex >= 0 ? Math.floor(currentIndex) + 1 : 0;
  return Math.min(safeTotal, Math.max(safeLimit, currentNeed));
}

/**
 * 当前项越过可见前缀时揭示一整页已加载条目（hits-only）。
 *
 * 队列数据本身按页加载；DOM 上限只控制挂载量。若只靠 `queueVisibleCount` 把当前项补进来，
 * 每点一次「下一条」只会多显示一行，看起来像逐条请求。这里一次多揭示一页，保持“整页前进”的观感。
 */
export function revealQueuePage(total: number, currentIndex: number, limit: number): number {
  const safeTotal = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  if (!Number.isFinite(currentIndex) || currentIndex < safeLimit || currentIndex >= safeTotal) {
    return safeLimit;
  }
  return Math.min(safeTotal, Math.max(safeLimit + QUEUE_ENTRY_PAGE, Math.floor(currentIndex) + 1));
}
