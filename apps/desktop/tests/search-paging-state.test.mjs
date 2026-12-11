/**
 * useSearch 后端分页状态（0.63.0）：
 * - 首次请求第 1 页；
 * - loadMore 用 cursor 追加、总数/是否还有更多来自后端；
 * - 翻页失败保留已加载结果；
 * - revision 变化丢弃旧游标并回到第 1 页；
 * - 重复点「显示更多」不得重复请求。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';

import { setUiLocale } from '../src/renderer/i18n/index.ts';

setUiLocale('zh-CN');

globalThis.localStorage = {
  getItem: () => null,
  setItem: () => undefined
};

const { useSearch } = await import('../src/renderer/composables/useSearch.js');

const hit = (songId, time, text = `line-${time}`) => ({
  songId,
  time,
  rawText: text,
  mediaKind: 'audio',
  tokens: []
});

const group = (songId, times) => ({
  songId,
  mediaKind: 'audio',
  origin: 'local',
  hits: times.map((time) => hit(songId, time))
});

function makePayload(word, results, page) {
  return {
    results,
    query: {
      mode: 'vocabulary',
      originalWord: word,
      word,
      normalizedByWanakana: false,
      candidates: [word],
      tokens: []
    },
    page
  };
}

function installFetch(responder) {
  const requests = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const request = {
      word: url.searchParams.get('word') ?? '',
      cursor: url.searchParams.get('cursor'),
      limit: url.searchParams.get('limit')
    };
    requests.push(request);
    const payload = await responder(request);
    if (payload instanceof Error) {
      throw payload;
    }
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  return requests;
}

function makeSearch() {
  return useSearch({
    isSearchLocked: ref(false),
    setError: () => undefined,
    clearError: () => undefined,
    persistUiSettings: () => undefined
  });
}

test('handleSearch 请求第 1 页；loadMore 用 cursor 追加并更新总数', async () => {
  const requests = installFetch(({ cursor }) => {
    if (cursor === null) {
      return makePayload('ねこ', [group('song-a', [1, 2])], {
        totalHits: 4,
        totalGroups: 2,
        nextCursor: '1',
        hasMore: true,
        revision: 1
      });
    }
    return makePayload('ねこ', [group('song-b', [3, 4])], {
      totalHits: 4,
      totalGroups: 2,
      nextCursor: null,
      hasMore: false,
      revision: 1
    });
  });

  const search = makeSearch();
  search.setDisplayedSearchQuery('ねこ');
  await search.handleSearch();

  assert.equal(search.totalHits.value, 4);
  assert.equal(search.totalGroups.value, 2);
  assert.equal(search.hasMore.value, true);
  assert.equal(search.nextCursor.value, '1');
  assert.equal(search.loadedHitCount.value, 2);
  assert.deepEqual(
    search.results.value.map((item) => item.songId),
    ['song-a']
  );
  assert.deepEqual(requests, [{ word: 'ねこ', cursor: null, limit: '200' }]);

  await search.loadMore();

  assert.deepEqual(
    search.results.value.map((item) => item.songId),
    ['song-a', 'song-b']
  );
  assert.equal(search.loadedHitCount.value, 4);
  assert.equal(search.totalHits.value, 4);
  assert.equal(search.hasMore.value, false);
  assert.equal(search.nextCursor.value, null);
  assert.deepEqual(requests, [
    { word: 'ねこ', cursor: null, limit: '200' },
    { word: 'ねこ', cursor: '1', limit: '200' }
  ]);
  assert.deepEqual(search.searchHistory.value, ['ねこ'], '翻页不得重复写搜索历史');
  assert.deepEqual(search.pagerSnapshot(), {
    word: 'ねこ',
    mode: 'vocabulary',
    mediaFilter: 'all',
    nextCursor: null,
    hasMore: false,
    totalHits: 4,
    revision: 1
  });
});

test('loadMore 失败保留已加载结果并给出页级错误', async () => {
  installFetch(({ cursor }) => {
    if (cursor === null) {
      return makePayload('ねこ', [group('song-a', [1])], {
        totalHits: 3,
        totalGroups: 2,
        nextCursor: '1',
        hasMore: true,
        revision: 1
      });
    }
    return new Error('network down');
  });

  const search = makeSearch();
  search.setDisplayedSearchQuery('ねこ');
  await search.handleSearch();
  await search.loadMore();

  assert.deepEqual(
    search.results.value.map((item) => item.songId),
    ['song-a']
  );
  assert.equal(search.loadedHitCount.value, 1);
  assert.equal(search.hasMore.value, true);
  assert.match(search.loadMoreError.value, /加载更多失败/);
  assert.equal(search.isLoadingMore.value, false);
});

test('loadMore 发现 revision 变化：丢弃旧游标并回到第 1 页', async () => {
  const requests = installFetch(({ cursor }) => {
    if (cursor === null) {
      const isReload = requests.length > 1;
      return makePayload('ねこ', [group(isReload ? 'song-fresh' : 'song-a', [1])], {
        totalHits: isReload ? 1 : 3,
        totalGroups: isReload ? 1 : 2,
        nextCursor: isReload ? null : '1',
        hasMore: !isReload,
        revision: isReload ? 2 : 1
      });
    }
    return makePayload('ねこ', [group('song-stale', [2])], {
      totalHits: 3,
      totalGroups: 2,
      nextCursor: null,
      hasMore: false,
      revision: 2
    });
  });

  const search = makeSearch();
  search.setDisplayedSearchQuery('ねこ');
  await search.handleSearch();
  await search.loadMore();

  assert.deepEqual(
    search.results.value.map((item) => item.songId),
    ['song-fresh']
  );
  assert.equal(search.totalHits.value, 1);
  assert.equal(search.hasMore.value, false);
  assert.equal(search.revision.value, 2);
  assert.equal(search.loadMoreError.value, '曲库已更新，已回到第 1 页');
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[2], { word: 'ねこ', cursor: null, limit: '200' });
});

test('重复点显示更多：加载中只发一次请求', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const requests = installFetch(async ({ cursor }) => {
    if (cursor === null) {
      return makePayload('ねこ', [group('song-a', [1])], {
        totalHits: 2,
        totalGroups: 2,
        nextCursor: '1',
        hasMore: true,
        revision: 1
      });
    }
    await gate;
    return makePayload('ねこ', [group('song-b', [2])], {
      totalHits: 2,
      totalGroups: 2,
      nextCursor: null,
      hasMore: false,
      revision: 1
    });
  });

  const search = makeSearch();
  search.setDisplayedSearchQuery('ねこ');
  await search.handleSearch();

  const first = search.loadMore();
  const second = search.loadMore();
  assert.equal(search.isLoadingMore.value, true);
  release();
  await Promise.all([first, second]);

  const pageRequests = requests.filter((request) => request.cursor !== null);
  assert.equal(pageRequests.length, 1, '加载中重复点击不得重复请求');
  assert.equal(search.loadedHitCount.value, 2);
});

test('翻页进行中发起新查询：迟到页响应丢弃，加载态必须复位', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const requests = installFetch(async ({ word, cursor }) => {
    if (word === 'いぬ') {
      return makePayload('いぬ', [group('song-new', [9])], {
        totalHits: 1,
        totalGroups: 1,
        nextCursor: null,
        hasMore: false,
        revision: 1
      });
    }
    if (cursor === null) {
      return makePayload('ねこ', [group('song-a', [1])], {
        totalHits: 2,
        totalGroups: 2,
        nextCursor: '1',
        hasMore: true,
        revision: 1
      });
    }
    await gate;
    return makePayload('ねこ', [group('song-stale', [2])], {
      totalHits: 2,
      totalGroups: 2,
      nextCursor: null,
      hasMore: false,
      revision: 1
    });
  });

  const search = makeSearch();
  search.setDisplayedSearchQuery('ねこ');
  await search.handleSearch();

  const pendingPage = search.loadMore();
  assert.equal(search.isLoadingMore.value, true);

  search.setDisplayedSearchQuery('いぬ');
  await search.handleSearch();
  release();
  await pendingPage;

  assert.deepEqual(
    requests.map((request) => request.word),
    ['ねこ', 'ねこ', 'いぬ']
  );
  assert.deepEqual(
    search.results.value.map((item) => item.songId),
    ['song-new'],
    '旧查询的迟到页不得写进新结果'
  );
  assert.equal(search.isLoadingMore.value, false, '加载态必须复位，否则「显示更多」永远停在加载中');
});

test('remote delete 刷新重取已加载前缀（limit = 已加载命中数）', async () => {
  const pageHits = (songId, from, count) =>
    group(
      songId,
      Array.from({ length: count }, (_, i) => from + i)
    );
  const requests = installFetch(({ cursor }) => {
    if (cursor === null) {
      return makePayload('ねこ', [pageHits('song-a', 1, 250)], {
        totalHits: 500,
        totalGroups: 2,
        nextCursor: '1',
        hasMore: true,
        revision: 1
      });
    }
    return makePayload('ねこ', [pageHits('song-b', 1000, 250)], {
      totalHits: 500,
      totalGroups: 2,
      nextCursor: null,
      hasMore: false,
      revision: 1
    });
  });

  const search = makeSearch();
  search.setDisplayedSearchQuery('ねこ');
  await search.handleSearch();
  await search.loadMore();
  assert.equal(search.loadedHitCount.value, 500);

  await search.refreshAfterRemoteDelete();

  assert.deepEqual(
    requests.at(-1),
    { word: 'ねこ', cursor: null, limit: '500' },
    '刷新必须一次取回已加载前缀，不能回到第 1 页丢掉用户已展开的页'
  );
});
