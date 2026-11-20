import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WORD_STATS_OVERSCAN_ROWS,
  WORD_STATS_ROW_HEIGHT,
  calculateWordStatsVirtualRange,
  shouldAutoLoadMore
} from '../src/renderer/utils/wordStatsVirtual.ts';

test('空列表：窗口为空、总高度为 0', () => {
  const range = calculateWordStatsVirtualRange({
    scrollTop: 0,
    viewportHeight: 600,
    totalRows: 0
  });
  assert.deepEqual(range, {
    start: 0,
    end: 0,
    offsetY: 0,
    totalHeight: 0,
    visibleCount: 0,
    distanceToBottom: -600
  });
});

test('顶部窗口：10 行视口 + 上下 6 行 overscan', () => {
  const range = calculateWordStatsVirtualRange({
    scrollTop: 0,
    viewportHeight: WORD_STATS_ROW_HEIGHT * 10,
    totalRows: 1000
  });
  assert.equal(range.start, 0);
  assert.equal(range.end, 10 + WORD_STATS_OVERSCAN_ROWS);
  assert.equal(range.offsetY, 0);
  assert.equal(range.visibleCount, 16);
  assert.equal(range.totalHeight, 44_000);
});

test('中部窗口：start/end 同时包含 overscan，translate 按行高计算', () => {
  const range = calculateWordStatsVirtualRange({
    scrollTop: WORD_STATS_ROW_HEIGHT * 30,
    viewportHeight: WORD_STATS_ROW_HEIGHT * 10,
    totalRows: 1000
  });
  assert.equal(range.start, 24);
  assert.equal(range.end, 46);
  assert.equal(range.offsetY, 24 * WORD_STATS_ROW_HEIGHT);
  assert.equal(range.visibleCount, 22);
});

test('底部窗口不会越过列表长度', () => {
  const range = calculateWordStatsVirtualRange({
    scrollTop: WORD_STATS_ROW_HEIGHT * 995,
    viewportHeight: WORD_STATS_ROW_HEIGHT * 10,
    totalRows: 1000
  });
  assert.equal(range.start, 989);
  assert.equal(range.end, 1000);
  assert.ok(range.end >= range.start);
  assert.ok(range.distanceToBottom <= 0);
});

test('异常输入收敛为非负值', () => {
  const range = calculateWordStatsVirtualRange({
    scrollTop: -100,
    viewportHeight: -20,
    totalRows: -5
  });
  assert.equal(range.start, 0);
  assert.equal(range.end, 0);
  assert.equal(range.totalHeight, 0);
});

test('自动预取：接近底部且无错误时触发', () => {
  assert.equal(
    shouldAutoLoadMore({
      isLoading: false,
      isLoadingMore: false,
      loadMoreError: '',
      hasMore: true,
      rowCount: 500,
      distanceToBottom: 100,
      threshold: 320
    }),
    true
  );
});

test('自动预取：加载更多错误后不自动重发（等用户点重试）', () => {
  assert.equal(
    shouldAutoLoadMore({
      isLoading: false,
      isLoadingMore: false,
      loadMoreError: 'boom',
      hasMore: true,
      rowCount: 500,
      distanceToBottom: 0,
      threshold: 320
    }),
    false
  );
});

test('自动预取：加载中 / 没有更多 / 空列表 / 距离过远都不触发', () => {
  const base = {
    isLoading: false,
    isLoadingMore: false,
    loadMoreError: '',
    hasMore: true,
    rowCount: 500,
    distanceToBottom: 0,
    threshold: 320
  };
  assert.equal(shouldAutoLoadMore({ ...base, isLoading: true }), false);
  assert.equal(shouldAutoLoadMore({ ...base, isLoadingMore: true }), false);
  assert.equal(shouldAutoLoadMore({ ...base, hasMore: false }), false);
  assert.equal(shouldAutoLoadMore({ ...base, rowCount: 0 }), false);
  assert.equal(shouldAutoLoadMore({ ...base, distanceToBottom: 400 }), false);
});
