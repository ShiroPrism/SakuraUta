export const WORD_STATS_ROW_HEIGHT = 44;
export const WORD_STATS_OVERSCAN_ROWS = 6;

export interface WordStatsVirtualRangeInput {
  scrollTop: number;
  viewportHeight: number;
  totalRows: number;
  rowHeight?: number;
  overscan?: number;
}

export interface WordStatsVirtualRange {
  start: number;
  end: number;
  offsetY: number;
  totalHeight: number;
  visibleCount: number;
  distanceToBottom: number;
}

export interface WordStatsAutoLoadInput {
  isLoading: boolean;
  isLoadingMore: boolean;
  loadMoreError: string;
  hasMore: boolean;
  rowCount: number;
  distanceToBottom: number;
  threshold: number;
}

/** 自动预取守卫：错误态必须等用户点「重试」，不能让滚动/ResizeObserver 无限重发。 */
export function shouldAutoLoadMore(input: WordStatsAutoLoadInput): boolean {
  return (
    !input.isLoading &&
    !input.isLoadingMore &&
    !input.loadMoreError &&
    input.hasMore &&
    input.rowCount > 0 &&
    input.distanceToBottom < input.threshold
  );
}

/**
 * 固定行高窗口计算。
 *
 * `end` 是开区间；`distanceToBottom` 可直接用于 320px 预取阈值。所有输入先收敛到
 * 非负值，避免 KeepAlive 恢复期间拿到负 scrollTop 或超出列表长度的瞬时值。
 */
export function calculateWordStatsVirtualRange(input: WordStatsVirtualRangeInput): WordStatsVirtualRange {
  const rowHeight = input.rowHeight ?? WORD_STATS_ROW_HEIGHT;
  const overscan = input.overscan ?? WORD_STATS_OVERSCAN_ROWS;
  const totalRows = Math.max(0, Math.floor(input.totalRows));
  const scrollTop = Math.max(0, input.scrollTop);
  const viewportHeight = Math.max(0, input.viewportHeight);
  const totalHeight = totalRows * rowHeight;

  const firstVisibleRow = Math.floor(scrollTop / rowHeight);
  const lastVisibleRow = Math.ceil((scrollTop + viewportHeight) / rowHeight);
  const start = Math.min(totalRows, Math.max(0, firstVisibleRow - overscan));
  const end = Math.max(start, Math.min(totalRows, lastVisibleRow + overscan));

  return {
    start,
    end,
    offsetY: start * rowHeight,
    totalHeight,
    visibleCount: end - start,
    distanceToBottom: totalHeight - (scrollTop + viewportHeight)
  };
}
