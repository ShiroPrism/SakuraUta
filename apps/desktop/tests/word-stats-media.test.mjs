/**
 * 歌词统计的当前歌曲范围与缓存归属（环境无关）。
 *
 * stub 全局 fetch，驱动真实 useWordStats / useDerivedDataRefresh：
 * - 无当前媒体不发请求，旧结果立即清空；
 * - 当前媒体切换只清 media 缓存并自动重取；
 * - 旧媒体迟到响应不得上屏；
 * - media 空歌词保持空态，不回落到 library/playlist。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';

globalThis.window = { okashi: {} };

const jsonResponse = (data) =>
  new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

const makePayload = (word, songId = word) => ({
  entries: [
    {
      lang: 'ja',
      word,
      reading: word,
      romaji: word,
      pos: '名詞-一般',
      songCount: 1,
      tokenCount: 3,
      count: 3,
      percentage: 1
    }
  ],
  totalSongs: songId ? 1 : 0,
  totalCount: songId ? 3 : 0,
  totalWords: songId ? 1 : 0,
  hasMore: false
});

let requests = [];
let responseDelay = new Map();
let responses = new Map();
let failNextRequest = false;

globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.includes('/api/library-revision')) {
    return jsonResponse({ revision: 0 });
  }
  if (!url.includes('/api/word-stats')) {
    throw new Error(`unexpected fetch: ${url}`);
  }
  if (failNextRequest) {
    failNextRequest = false;
    throw new Error('network down');
  }
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  const parsed = new URL(url);
  const scope = body?.scope ?? parsed.searchParams.get('scope');
  const lang = body?.lang ?? parsed.searchParams.get('lang') ?? '';
  const sort = body?.sort ?? parsed.searchParams.get('sort');
  const songId = body?.songId ?? parsed.searchParams.get('songId') ?? '';
  const limit = body?.limit ?? parsed.searchParams.get('limit');
  const offset = body?.offset ?? parsed.searchParams.get('offset');
  requests.push({
    method: init?.method ?? 'GET',
    lang,
    scope,
    sort,
    songId,
    limit,
    offset
  });
  const delay = responseDelay.get(songId) ?? 0;
  if (delay > 0) {
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  return jsonResponse(responses.get(songId) ?? makePayload(songId || 'empty', songId));
};

const { useWordStats } = await import('../src/renderer/composables/useWordStats.js');
const { useDerivedDataRefresh } = await import('../src/renderer/composables/useDerivedDataRefresh.js');

const reset = () => {
  requests = [];
  responseDelay = new Map();
  responses = new Map();
  failNextRequest = false;
};

const waitFor = async (predicate, timeoutMs = 1000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return predicate();
};

test('没有当前媒体：media 范围不发请求，并清掉旧范围结果', async () => {
  reset();
  const wordStats = useWordStats();
  await wordStats.loadStats('media', 'content', undefined, 'tokenCount', '');
  assert.equal(requests.length, 0);
  assert.equal(wordStats.stats.value.length, 0);
  assert.equal(wordStats.totalSongs.value, 0);
  assert.equal(wordStats.scope.value, 'media');
});

test('当前媒体切换：清空旧结果并自动重取，只保留新媒体', async () => {
  reset();
  const wordStats = useWordStats();
  const scope = ref('library');
  const pos = ref('content');
  const sort = ref('songCount');
  const mediaSongId = ref('song/a');
  const queue = ref([]);
  const derived = useDerivedDataRefresh({
    currentView: ref('word-stats'),
    isRebuilding: ref(false),
    playbackQueue: queue,
    wordStatsScope: scope,
    wordStatsPosFilter: pos,
    wordStatsSort: sort,
    currentMediaSongId: mediaSongId,
    loadWordStats: (nextScope, nextPos, songIds, nextSort, nextMediaSongId) => {
      scope.value = nextScope;
      pos.value = nextPos;
      sort.value = nextSort;
      return wordStats.loadStats(nextScope, nextPos, songIds, nextSort, nextMediaSongId);
    },
    invalidatePlaylistWordStatsCache: wordStats.invalidatePlaylistCache,
    invalidateMediaWordStatsCache: wordStats.invalidateMediaCache,
    refreshSongs: () => undefined
  });

  derived.onUpdateWordStatsScope('media');
  assert.ok(await waitFor(() => wordStats.stats.value[0]?.word === 'song/a'));
  assert.equal(sort.value, 'tokenCount', '切到当前歌曲默认按次数');

  responseDelay.set('song/b', 80);
  responses.set('song/b', makePayload('song/b', 'song/b'));
  mediaSongId.value = 'song/b';
  await Promise.resolve();
  assert.equal(wordStats.stats.value.length, 0, '加载新媒体前旧媒体词表立即清空');
  assert.ok(await waitFor(() => wordStats.stats.value[0]?.word === 'song/b'));
  assert.equal(wordStats.stats.value[0]?.word, 'song/b');
});

test('旧媒体迟到响应不上屏，也不写入新媒体缓存', async () => {
  reset();
  const wordStats = useWordStats();
  responseDelay.set('song/slow', 80);
  const slow = wordStats.loadStats('media', 'content', undefined, 'tokenCount', 'song/slow');
  await new Promise((resolve) => setTimeout(resolve, 10));
  const fast = wordStats.loadStats('media', 'content', undefined, 'tokenCount', 'song/fast');
  await Promise.all([slow, fast]);
  assert.equal(wordStats.stats.value[0]?.word, 'song/fast');
  assert.equal(wordStats.mediaSongId.value, 'song/fast');

  const requestCount = requests.length;
  await wordStats.loadStats('media', 'content', undefined, 'tokenCount', 'song/fast');
  assert.equal(requests.length, requestCount, '新媒体结果应已缓存');
});

test('当前媒体无歌词：保持 media 空态，不回落到其他范围', async () => {
  reset();
  const wordStats = useWordStats();
  responses.set('song/empty', {
    entries: [],
    totalSongs: 0,
    totalCount: 0,
    totalWords: 0
  });
  await wordStats.loadStats('library', 'content', undefined, 'songCount');
  assert.notEqual(wordStats.stats.value.length, 0, '先确认 library 有数据');
  const libraryWord = wordStats.stats.value[0]?.word;

  await wordStats.loadStats('media', 'content', undefined, 'tokenCount', 'song/empty');
  assert.equal(wordStats.scope.value, 'media');
  assert.equal(wordStats.stats.value.length, 0);
  assert.equal(wordStats.totalSongs.value, 0);
  assert.notEqual(wordStats.stats.value[0]?.word, libraryWord);
});

test('排序变化进入缓存签名，并以 tokenCount 参数重取', async () => {
  reset();
  const wordStats = useWordStats();
  await wordStats.loadStats('library', 'content', undefined, 'songCount', '');
  const firstRequest = requests.at(-1);
  assert.equal(firstRequest?.sort, 'songCount');

  await wordStats.loadStats('library', 'content', undefined, 'tokenCount', '');
  assert.equal(requests.length, 2);
  assert.equal(requests.at(-1)?.sort, 'tokenCount');

  await wordStats.loadStats('library', 'content', undefined, 'songCount', '');
  assert.equal(requests.length, 2, '切回旧排序应命中缓存');
});

test('词频语言进入缓存签名：en / ja 各自请求，切回已加载语言命中缓存', async () => {
  reset();
  const wordStats = useWordStats();
  await wordStats.loadStats('library', 'content', undefined, 'songCount', '', 'en');
  assert.equal(requests.at(-1)?.lang, 'en');
  assert.equal(wordStats.language.value, 'en');

  await wordStats.loadStats('library', 'content', undefined, 'songCount', '', 'ja');
  assert.equal(requests.at(-1)?.lang, 'ja');
  assert.equal(wordStats.language.value, 'ja');

  const requestCount = requests.length;
  await wordStats.loadStats('library', 'content', undefined, 'songCount', '', 'en');
  assert.equal(requests.length, requestCount, '切回 en 应命中 en 缓存，不得回落 ja 数据');
  assert.equal(wordStats.language.value, 'en');
});

test('播放队列变化只清 playlist 缓存，不影响 library 缓存', async () => {
  reset();
  const wordStats = useWordStats();
  const scope = ref('library');
  const pos = ref('content');
  const sort = ref('songCount');
  const mediaSongId = ref('song/a');
  const queue = ref([{ mode: 'tracks', songId: 'song/a', title: 'A', artist: '', album: '', durationSec: 0 }]);
  const derived = useDerivedDataRefresh({
    currentView: ref('word-stats'),
    isRebuilding: ref(false),
    playbackQueue: queue,
    wordStatsScope: scope,
    wordStatsPosFilter: pos,
    wordStatsSort: sort,
    currentMediaSongId: mediaSongId,
    loadWordStats: (nextScope, nextPos, songIds, nextSort, nextMediaSongId) => {
      scope.value = nextScope;
      pos.value = nextPos;
      sort.value = nextSort;
      return wordStats.loadStats(nextScope, nextPos, songIds, nextSort, nextMediaSongId);
    },
    invalidatePlaylistWordStatsCache: wordStats.invalidatePlaylistCache,
    invalidateMediaWordStatsCache: wordStats.invalidateMediaCache,
    refreshSongs: () => undefined
  });

  await wordStats.loadStats('library', 'content', undefined, 'songCount', '');
  const libraryRequestCount = requests.length;

  queue.value = [{ mode: 'tracks', songId: 'song/b', title: 'B', artist: '', album: '', durationSec: 0 }];
  await waitFor(() => false, 20);
  assert.equal(requests.length, libraryRequestCount, '看 library 时队列变化不得重取');
  await wordStats.loadStats('library', 'content', undefined, 'songCount', '');
  assert.equal(requests.length, libraryRequestCount, 'library 缓存不受队列变化影响');

  derived.onUpdateWordStatsScope('playlist');
  assert.ok(await waitFor(() => requests.some((request) => request.scope === 'playlist')));
  const playlistRequestCount = requests.length;
  queue.value = [{ mode: 'tracks', songId: 'song/c', title: 'C', artist: '', album: '', durationSec: 0 }];
  await Promise.resolve();
  assert.ok(
    await waitFor(
      () => requests.length > playlistRequestCount && requests.at(-1)?.scope === 'playlist',
      '看 playlist 时队列变化应自动重取'
    )
  );
});

test('playlist 范围使用 POST 请求体，长 songIds 不进入 URL', async () => {
  reset();
  const wordStats = useWordStats();
  const longIds = Array.from({ length: 800 }, (_, index) => `25時、ナイトコードで。 - 曲${index}`);
  await wordStats.loadStats('playlist', 'content', longIds, 'songCount', '');
  const request = requests.at(-1);
  assert.equal(request?.method, 'POST');
  assert.equal(request?.scope, 'playlist');
  assert.equal(request?.limit, 200);
});

test('首屏只取一页；加载更多按 offset 追加且不重复', async () => {
  reset();
  const wordStats = useWordStats();
  responses.set('', { ...makePayload('首頁'), hasMore: true });
  await wordStats.loadStats('library', 'content', undefined, 'songCount', '');
  assert.equal(requests.at(-1)?.limit, '200', '首屏请求必须带 limit=200');
  assert.equal(requests.at(-1)?.offset, null, '首屏不带 offset');

  // 当前测试 fetch 固定返回一条；显式响应第二页以验证追加路径。
  const firstPageEntry = responses.get('')?.entries?.[0];
  responses.set('', {
    entries: [
      ...(firstPageEntry ? [firstPageEntry] : []),
      {
        lang: 'ja',
        word: '次页',
        reading: 'つぎ',
        romaji: 'tsugi',
        pos: '名詞-一般',
        songCount: 1,
        tokenCount: 1,
        count: 1,
        percentage: 1
      }
    ],
    totalSongs: 1,
    totalCount: 2,
    totalWords: 2,
    hasMore: false
  });
  const before = wordStats.stats.value.length;
  await wordStats.loadMore();
  assert.equal(requests.at(-1)?.offset, '200', '加载更多必须带 offset=200');
  assert.equal(wordStats.stats.value.length, before + 2, '第二页按返回条数追加');
  assert.equal(wordStats.stats.value.at(-1)?.word, '次页');

  const after = wordStats.stats.value.length;
  const requestCount = requests.length;
  await wordStats.loadMore();
  assert.equal(requests.length, requestCount, 'hasMore=false 后不得继续请求');
  assert.equal(wordStats.stats.value.length, after, '不得重复追加');
});

test('加载更多失败：保留已有列表，错误单独提示', async () => {
  reset();
  const wordStats = useWordStats();
  responses.set('', { ...makePayload('首頁'), hasMore: true });
  await wordStats.loadStats('library', 'content', undefined, 'songCount', '');
  const before = wordStats.stats.value.length;
  assert.ok(before > 0);

  failNextRequest = true;
  await wordStats.loadMore();
  assert.equal(wordStats.stats.value.length, before, '加载更多失败不得清空已显示列表');
  assert.match(wordStats.loadMoreError.value, /加载更多失败/);
  assert.equal(wordStats.loadError.value, '', '首屏错误位不得被加载更多失败占用');
});

test('离开统计页后：队列 / 当前媒体变化只作废缓存，不后台重取', async () => {
  reset();
  const wordStats = useWordStats();
  const currentView = ref('search');
  const scope = ref('playlist');
  const pos = ref('content');
  const sort = ref('songCount');
  const mediaSongId = ref('song/a');
  const queue = ref([{ mode: 'tracks', songId: 'song/a', title: 'A', artist: '', album: '', durationSec: 0 }]);
  useDerivedDataRefresh({
    currentView,
    isRebuilding: ref(false),
    playbackQueue: queue,
    wordStatsScope: scope,
    wordStatsPosFilter: pos,
    wordStatsSort: sort,
    currentMediaSongId: mediaSongId,
    loadWordStats: (nextScope, nextPos, songIds, nextSort, nextMediaSongId) => {
      scope.value = nextScope;
      pos.value = nextPos;
      sort.value = nextSort;
      return wordStats.loadStats(nextScope, nextPos, songIds, nextSort, nextMediaSongId);
    },
    invalidatePlaylistWordStatsCache: wordStats.invalidatePlaylistCache,
    invalidateMediaWordStatsCache: wordStats.invalidateMediaCache,
    refreshSongs: () => undefined
  });

  await wordStats.loadStats('playlist', 'content', ['song/a'], 'songCount', '');
  const beforeLeaving = requests.length;

  queue.value = [{ mode: 'tracks', songId: 'song/b', title: 'B', artist: '', album: '', durationSec: 0 }];
  mediaSongId.value = 'song/b';
  await waitFor(() => false, 20);
  assert.equal(requests.length, beforeLeaving, '离开统计页后，队列与媒体变化不得后台触发统计查询');

  await wordStats.loadStats('playlist', 'content', ['song/b'], 'songCount', '');
  assert.equal(requests.length, beforeLeaving + 1, '回到统计页后应重新取数（缓存已作废）');
});
