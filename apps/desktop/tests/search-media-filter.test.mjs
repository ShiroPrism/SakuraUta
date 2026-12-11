/**
 * 搜索媒体筛选（ADR-0075）：
 * - 主进程把 mediaFilter 转成包层 mediaKind；
 * - HTTP 解析 media=audio|video；
 * - apiClient 只在非全部时写 media；
 * - useSearch 的自动重搜、历史、空输入清结果；
 * - 命中队列 pager 继承筛选。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { setUiLocale } from '../src/renderer/i18n/index.ts';

setUiLocale('zh-CN');

const storage = new Map();
let historyWrites = 0;
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => {
    if (key === 'okashi:search-history:v2') {
      historyWrites += 1;
    }
    storage.set(key, value);
  }
};
globalThis.HTMLInputElement = class HTMLInputElement {};

const { executeSearch } = await import('../src/main/services/searchEngine.ts');
const { handleSearchRequest } = await import('../src/main/handlers/queryHandlers.ts');
const { apiClient } = await import('../src/renderer/utils/apiClient.ts');
const { useSearch } = await import('../src/renderer/composables/useSearch.ts');
const { usePlaybackQueue } = await import('../src/renderer/composables/usePlaybackQueue.ts');
const { searchQueueSource } = await import('../src/renderer/utils/playbackQueue.ts');

const token = (surface, base, pos, reading) => ({
  surface,
  base,
  pos,
  ...(reading ? { reading } : {}),
  lang: 'ja'
});

function makeAnalyzer(tokens) {
  return {
    async analyze() {
      return tokens;
    },
    async analyzeForSearch() {
      return { routed: tokens, jaPath: null };
    }
  };
}

function hit(songId, time, mediaKind = 'audio', rawText = `line-${time}`) {
  return {
    songId,
    time,
    rawText,
    mediaKind,
    tokens: [{ surface: rawText, base: rawText, pos: '名詞-普通名詞-一般', matched: true }]
  };
}

function page(hits, overrides = {}) {
  return {
    hits,
    totalHits: hits.length,
    totalGroups: new Set(hits.map((item) => item.songId)).size,
    nextCursor: null,
    hasMore: false,
    ...overrides
  };
}

function makeSearch() {
  return useSearch({
    isSearchLocked: { value: false },
    setError: () => undefined,
    clearError: () => undefined,
    persistUiSettings: () => undefined
  });
}

function installSearchFetch(responder = () => []) {
  const requests = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const request = {
      word: url.searchParams.get('word') ?? '',
      mode: url.searchParams.get('mode') ?? 'vocabulary',
      cursor: url.searchParams.get('cursor'),
      limit: url.searchParams.get('limit'),
      media: url.searchParams.get('media')
    };
    requests.push(request);
    const hits = await responder(request);
    return new Response(
      JSON.stringify({
        results: hits,
        query: {
          mode: request.mode,
          originalWord: request.word,
          word: request.word,
          normalizedByWanakana: false,
          candidates: [],
          tokens: []
        },
        page: {
          totalHits: hits.reduce((sum, group) => sum + group.hits.length, 0),
          totalGroups: hits.length,
          nextCursor: null,
          hasMore: false,
          revision: 1
        }
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  return requests;
}

test('executeSearch：raw 分页把 mediaFilter=video 转成 mediaKind', async () => {
  const calls = [];
  const service = {
    async searchRawPage(query, options) {
      calls.push({ query, options });
      return page([hit('video:show', 1, 'video', '君')], { totalHits: 1, totalGroups: 1 });
    }
  };

  await executeSearch('君', null, service, {
    mode: 'raw',
    page: { cursor: null, limit: 200, mediaFilter: 'video' },
    revision: 1
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.mediaKind, 'video');
});

test('executeSearch：词汇分页把 mediaFilter=audio 转成 mediaKind', async () => {
  const calls = [];
  const service = {
    async searchPage(terms, options) {
      calls.push({ terms, options });
      return page([hit('audio-a', 1, 'audio', '夢')], { totalHits: 1, totalGroups: 1 });
    }
  };
  const analyzer = makeAnalyzer([token('夢', '夢', '名詞-普通名詞-一般', 'ゆめ')]);

  await executeSearch('夢', analyzer, service, {
    page: { cursor: null, limit: 200, mediaFilter: 'audio' },
    revision: 1
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.mediaKind, 'audio');
});

test('executeSearch：全部筛选不向包层传 mediaKind', async () => {
  const calls = [];
  const service = {
    async searchRaw(query, options) {
      calls.push({ query, options });
      return [];
    }
  };

  await executeSearch('君', null, service, { mode: 'raw' });
  assert.deepEqual(calls[0], { query: '君', options: undefined });
});

test('handleSearchRequest：解析 media=audio|video，非法值省略', async () => {
  const calls = [];
  const handler = async (word, mode, request) => {
    calls.push({ word, mode, request });
    return {
      results: [],
      query: { mode, originalWord: word, word, normalizedByWanakana: false, candidates: [], tokens: [] },
      page: { totalHits: 0, totalGroups: 0, nextCursor: null, hasMore: false, revision: 1 }
    };
  };
  const makeRes = () => {
    const res = {
      status: 0,
      body: '',
      writeHead(status) {
        res.status = status;
      },
      end(body) {
        res.body = body;
      }
    };
    return res;
  };
  const request = (url) =>
    handleSearchRequest({ url, headers: { host: 'localhost' }, method: 'GET' }, makeRes(), handler);

  await request('/api/search?word=君&media=video');
  assert.equal(calls.at(-1).request.mediaFilter, 'video');

  await request('/api/search?word=君&media=audio');
  assert.equal(calls.at(-1).request.mediaFilter, 'audio');

  await request('/api/search?word=君&media=all');
  assert.equal('mediaFilter' in calls.at(-1).request, false);

  await request('/api/search?word=君&media=unknown');
  assert.equal('mediaFilter' in calls.at(-1).request, false);
});

test('apiClient.search：只在非全部时写 media 参数', async () => {
  const urls = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    urls.push(url);
    return new Response(
      JSON.stringify({
        results: [],
        query: { mode: 'raw', originalWord: '君', word: '君', normalizedByWanakana: false, candidates: [], tokens: [] },
        page: { totalHits: 0, totalGroups: 0, nextCursor: null, hasMore: false, revision: 1 }
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  await apiClient.search('君', 'raw', { limit: 20, mediaFilter: 'video' });
  await apiClient.search('君', 'raw', { limit: 20, mediaFilter: 'all' });
  await apiClient.search('君', 'raw', { limit: 20 });

  assert.equal(urls[0].searchParams.get('media'), 'video');
  assert.equal(urls[1].searchParams.has('media'), false);
  assert.equal(urls[2].searchParams.has('media'), false);
});

test('useSearch：筛选进入首搜、翻页、pager 快照与队列来源', async () => {
  const requests = installSearchFetch((request) => {
    if (request.cursor === null) {
      return [
        {
          songId: 'video:show',
          mediaKind: 'video',
          origin: 'local',
          hits: [hit('video:show', 1, 'video')]
        }
      ];
    }
    return [
      {
        songId: 'video:show-2',
        mediaKind: 'video',
        origin: 'local',
        hits: [hit('video:show-2', 2, 'video')]
      }
    ];
  });

  const search = makeSearch();
  await search.setMediaFilter('video');
  assert.equal(requests.length, 0, '未搜索时只改筛选，不发请求');

  search.setDisplayedSearchQuery('君');
  await search.handleSearch();
  assert.equal(requests.at(-1).media, 'video');
  assert.equal(search.pagerSnapshot().mediaFilter, 'video');

  search.nextCursor.value = '1';
  search.hasMore.value = true;
  await search.loadMore();
  assert.equal(requests.at(-1).media, 'video');

  assert.equal(searchQueueSource('君', 'video').label, '搜索结果 · 君 · 仅视频');
  assert.equal(searchQueueSource('君', 'audio').label, '搜索结果 · 君 · 仅音频');
  assert.equal(searchQueueSource('君').label, '搜索结果 · 君');
});

test('useSearch：自动重搜不写历史；空输入切筛选清结果', async () => {
  const requests = installSearchFetch((request) => [
    {
      songId: request.media === 'video' ? 'video:show' : 'audio-a',
      mediaKind: 'video',
      origin: 'local',
      hits: [
        hit(request.media === 'video' ? 'video:show' : 'audio-a', 1, request.media === 'video' ? 'video' : 'audio')
      ]
    }
  ]);
  const search = makeSearch();

  search.setDisplayedSearchQuery('ねこ');
  await search.handleSearch();
  assert.deepEqual(search.searchHistory.value, ['ねこ']);
  const historyWritesAfterManualSearch = historyWrites;

  await search.setMediaFilter('video');
  assert.equal(requests.at(-1).word, 'ねこ');
  assert.equal(requests.at(-1).media, 'video');
  assert.deepEqual(search.searchHistory.value, ['ねこ'], '筛选自动重搜不写历史');
  assert.equal(historyWrites, historyWritesAfterManualSearch, '筛选自动重搜不落盘历史');

  await search.setSearchMode('raw');
  assert.equal(requests.at(-1).word, 'ねこ');
  assert.equal(requests.at(-1).mode, 'raw');
  assert.deepEqual(search.searchHistory.value, [], '切模式自动重搜不写新模式历史');
  assert.equal(historyWrites, historyWritesAfterManualSearch, '切模式自动重搜不落盘历史');

  const requestCount = requests.length;
  search.clearSearchQuery();
  await search.setMediaFilter('audio');
  assert.equal(requests.length, requestCount, '空输入切筛选不发请求');
  assert.deepEqual(search.results.value, []);
  assert.equal(search.hasSearched.value, false);
  assert.equal(search.mediaFilter.value, 'audio');
});

test('useSearch：输入非空时切模式即使尚未搜索也自动重搜', async () => {
  const requests = installSearchFetch(() => []);
  const search = makeSearch();

  search.setDisplayedSearchQuery('love');
  await search.setSearchMode('raw');

  assert.equal(requests.length, 1);
  assert.equal(requests[0].word, 'love');
  assert.equal(requests[0].mode, 'raw');
  assert.equal(search.hasSearched.value, true);
});

test('remote-delete 刷新携带当前媒体筛选', async () => {
  const requests = installSearchFetch(() => []);
  const search = makeSearch();

  search.setDisplayedSearchQuery('君');
  await search.setMediaFilter('video');
  assert.equal(requests.length, 0, '未搜索时只改筛选');

  await search.handleSearch();
  await search.refreshAfterRemoteDelete();

  assert.deepEqual(
    requests.map((request) => request.media),
    ['video', 'video']
  );
});

test('命中队列：pager 带媒体筛选，续页请求原样透传', async () => {
  const calls = [];
  const group = {
    songId: 'video:show',
    mediaKind: 'video',
    origin: 'local',
    hits: [hit('video:show', 1, 'video')]
  };
  const queue = usePlaybackQueue({
    getPlayingHit: () => null,
    playEntry: async () => undefined,
    playTrackEntry: async () => undefined,
    fetchHitPage: async (pager) => {
      calls.push(pager);
      return {
        results: [
          {
            songId: 'video:show-2',
            mediaKind: 'video',
            origin: 'local',
            hits: [hit('video:show-2', 2, 'video')]
          }
        ],
        page: { totalHits: 2, totalGroups: 2, nextCursor: null, hasMore: false, revision: 1 }
      };
    }
  });

  queue.replaceFromResults([group], searchQueueSource('君', 'video'), {
    word: '君',
    mode: 'vocabulary',
    mediaFilter: 'video',
    nextCursor: '1',
    hasMore: true,
    totalHits: 2,
    revision: 1
  });
  const firstNewIndex = await queue.loadNextHitPage();

  assert.equal(firstNewIndex, 1);
  assert.equal(calls[0].mediaFilter, 'video');
  assert.equal(queue.queueSource.value.label, '搜索结果 · 君 · 仅视频');
});
