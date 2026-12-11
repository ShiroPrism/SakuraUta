/**
 * 命中队列按需续页（0.63.0）：
 * - 队列自持 pager，不依赖搜词页当前查询；
 * - 末尾「下一条」续页只追加完整新歌组，游标 / 总数更新；
 * - 重复命中不追加；失败保留队列；队列被整体替换时迟到响应丢弃。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { setUiLocale } from '../src/renderer/i18n/index.ts';

setUiLocale('zh-CN');

const { usePlaybackQueue } = await import('../src/renderer/composables/usePlaybackQueue.ts');
const { searchQueueSource } = await import('../src/renderer/utils/playbackQueue.ts');

const hit = (songId, time) => ({
  songId,
  time,
  rawText: `line-${time}`,
  mediaKind: 'audio',
  tokens: [],
  songTitle: songId
});

const group = (songId, times) => ({
  songId,
  mediaKind: 'audio',
  origin: 'local',
  hits: times.map((time) => hit(songId, time))
});

const page = (results, overrides = {}) => ({
  results,
  page: {
    totalHits: results.reduce((sum, item) => sum + item.hits.length, 0),
    totalGroups: results.length,
    nextCursor: null,
    hasMore: false,
    revision: 1,
    ...overrides
  }
});

const pager = (overrides = {}) => ({
  word: '君',
  mode: 'vocabulary',
  mediaFilter: 'all',
  nextCursor: '1',
  hasMore: true,
  totalHits: 3,
  revision: 1,
  ...overrides
});

function makeQueue(fetchHitPage) {
  return usePlaybackQueue({
    getPlayingHit: () => null,
    playEntry: async () => undefined,
    playTrackEntry: async () => undefined,
    fetchHitPage
  });
}

test('命中队列末尾 canPlayNext 由 pager.hasMore 决定；续页追加并播放第一条新命中', async () => {
  const calls = [];
  const queue = makeQueue(async (currentPager) => {
    calls.push(currentPager);
    return page([group('song-c', [3])], {
      totalHits: 3,
      totalGroups: 3,
      nextCursor: null,
      hasMore: false,
      revision: 1
    });
  });

  queue.replaceFromResults([group('song-a', [1]), group('song-b', [2])], searchQueueSource('君'), pager());
  queue.alignCursorToSongStart('song-b');

  assert.equal(queue.currentQueueIndex.value, 1);
  assert.equal(queue.canPlayNext.value, true, '末尾但还有下一页时应允许下一条');
  assert.equal(queue.canLoadMoreHits.value, true);
  assert.equal(queue.hitQueueTotalHits.value, 3);
  assert.equal(queue.hitQueueHasMore.value, true);

  const firstNewIndex = await queue.loadNextHitPage();

  assert.equal(firstNewIndex, 2);
  assert.equal(queue.playbackQueue.value.length, 3);
  assert.equal(queue.playbackQueue.value[2].songId, 'song-c');
  assert.equal(queue.currentQueueIndex.value, 1, '续页不得移动当前游标');
  assert.equal(queue.canPlayNext.value, true, '新条目已追加，仍可前进');
  assert.equal(queue.canLoadMoreHits.value, false);
  assert.equal(queue.hitQueueHasMore.value, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].nextCursor, '1');
});

test('命中队列续页携带 pager 的媒体筛选', async () => {
  const calls = [];
  const queue = makeQueue(async (currentPager) => {
    calls.push(currentPager);
    return page([group('video:show-2', [3])], {
      totalHits: 2,
      totalGroups: 2,
      nextCursor: null,
      hasMore: false,
      revision: 1
    });
  });

  queue.replaceFromResults(
    [group('video:show', [1])],
    searchQueueSource('君', 'video'),
    pager({ mediaFilter: 'video' })
  );
  await queue.loadNextHitPage();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].mediaFilter, 'video');
  assert.equal(queue.queueSource.value.label, '搜索结果 · 君 · 仅视频');
});

test('续页一次追加完整页：206 条同页命中全部进队列，不逐条请求', async () => {
  let calls = 0;
  const queue = makeQueue(async () => {
    calls += 1;
    const times = Array.from({ length: 206 }, (_, index) => index + 1);
    return page([group('song-page-2', times)], {
      totalHits: 1000,
      totalGroups: 10,
      nextCursor: '9',
      hasMore: true,
      revision: 1
    });
  });

  queue.replaceFromResults([group('song-a', [1])], searchQueueSource('君'), pager());
  queue.alignCursorToSongStart('song-a');
  const firstNewIndex = await queue.loadNextHitPage();

  assert.equal(calls, 1, '一次下一条只发一次请求');
  assert.equal(firstNewIndex, 1);
  assert.equal(queue.playbackQueue.value.length, 207, '整页 206 条全部追加，而不是只追加一条');
  assert.equal(queue.hitQueueTotalHits.value, 1000);
  assert.equal(queue.canLoadMoreHits.value, true);
});

test('续页遇到重复命中：不追加、不回退游标', async () => {
  const queue = makeQueue(async () =>
    page([group('song-a', [1])], {
      totalHits: 3,
      totalGroups: 2,
      nextCursor: '2',
      hasMore: true,
      revision: 1
    })
  );

  queue.replaceFromResults([group('song-a', [1])], searchQueueSource('君'), pager());
  queue.alignCursorToSongStart('song-a');
  const firstNewIndex = await queue.loadNextHitPage();

  assert.equal(firstNewIndex, null);
  assert.equal(queue.playbackQueue.value.length, 1);
  assert.equal(queue.hitQueueTotalHits.value, 3);
  assert.equal(queue.canLoadMoreHits.value, true, '后端仍报有更多时保留续页能力');
});

test('续页失败：队列不变，loading 复位，可重试', async () => {
  let shouldFail = true;
  const queue = makeQueue(async () => {
    if (shouldFail) {
      throw new Error('network down');
    }
    return page([group('song-b', [2])], {
      totalHits: 2,
      totalGroups: 2,
      nextCursor: null,
      hasMore: false,
      revision: 1
    });
  });

  queue.replaceFromResults([group('song-a', [1])], searchQueueSource('君'), pager());
  queue.alignCursorToSongStart('song-a');

  await assert.rejects(() => queue.loadNextHitPage(), /network down/);
  assert.equal(queue.playbackQueue.value.length, 1);
  assert.equal(queue.isLoadingNextPage.value, false);
  assert.equal(queue.canLoadMoreHits.value, true);
  assert.match(queue.hitQueueLoadError.value, /network down/);

  shouldFail = false;
  assert.equal(await queue.loadNextHitPage(), 1);
  assert.equal(queue.playbackQueue.value.length, 2);
});

test('loadMoreHits：失败只写 hitQueueLoadError，不向 UI 抛', async () => {
  const queue = makeQueue(async () => {
    throw new Error('network down');
  });
  queue.replaceFromResults([group('song-a', [1])], searchQueueSource('君'), pager());
  queue.alignCursorToSongStart('song-a');

  const result = await queue.loadMoreHits();
  assert.equal(result, null);
  assert.match(queue.hitQueueLoadError.value, /network down/);
  assert.equal(queue.isLoadingNextPage.value, false);
  assert.equal(queue.playbackQueue.value.length, 1);
});

test('队列整体替换后，迟到的续页响应不得写进新队列', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const queue = makeQueue(async () => {
    await gate;
    return page([group('song-stale', [9])], {
      totalHits: 9,
      totalGroups: 9,
      nextCursor: null,
      hasMore: false,
      revision: 1
    });
  });

  queue.replaceFromResults([group('song-a', [1])], searchQueueSource('君'), pager());
  const loading = queue.loadNextHitPage();

  queue.replaceFromResults([group('song-fresh', [2])], searchQueueSource('別の検索'), null);
  release();
  const result = await loading;

  assert.equal(result, null);
  assert.deepEqual(
    queue.playbackQueue.value.map((entry) => entry.songId),
    ['song-fresh']
  );
  assert.equal(queue.hitQueueHasMore.value, false);
});

test('曲目队列不参与续页', async () => {
  const queue = makeQueue(async () =>
    page([group('song-c', [3])], {
      totalHits: 3,
      totalGroups: 3,
      nextCursor: null,
      hasMore: false,
      revision: 1
    })
  );

  queue.replaceFromTracks(
    [
      {
        mode: 'tracks',
        songId: 'track-a',
        title: 'A',
        artist: 'artist',
        album: '',
        durationSec: 180,
        mediaKind: 'audio',
        playable: true
      }
    ],
    { kind: 'library', label: '歌曲 · 整个曲库' }
  );
  assert.equal(queue.canLoadMoreHits.value, false);
  assert.equal(queue.hitQueueTotalHits.value, 0);
  assert.equal(await queue.loadNextHitPage(), null);
  assert.equal(queue.playbackQueue.value.length, 1);
});
