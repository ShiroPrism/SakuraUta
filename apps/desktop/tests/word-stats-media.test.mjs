/**
 * 词频统计 renderer 状态（环境无关）。
 *
 * 覆盖 POST-only 请求形状、500 条分页、首字/单次词、media/playlist 缓存归属、
 * 晚到响应丢弃与派生刷新接线。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';

globalThis.window = { okashi: {} };

const jsonResponse = (data) =>
  new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

const makeEntry = (word, tokenCount = 3) => ({
  lang: 'ja',
  word,
  reading: word,
  romaji: word,
  pos: '名詞-一般',
  songCount: 1,
  tokenCount,
  percentage: 1
});

const makePayload = (word, overrides = {}) => {
  const entries = overrides.entries ?? [makeEntry(word, overrides.tokenCount ?? 3)];
  return {
    entries,
    totalSongs: overrides.totalSongs ?? 1,
    totalCount: overrides.totalCount ?? 3,
    totalWords: overrides.totalWords ?? entries.length,
    matchedWords: overrides.matchedWords ?? entries.length,
    hasMore: overrides.hasMore ?? false
  };
};

let requests = [];
let responseDelay = new Map();
let responseFactory = (body) => makePayload(body.songId || body.scope || 'library');
let failNextRequest = false;

globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.includes('/api/library-revision')) {
    return jsonResponse({ revision: 0, tokenRevision: 0 });
  }
  if (!url.includes('/api/word-stats')) {
    throw new Error(`unexpected fetch: ${url}`);
  }
  assert.equal(init?.method, 'POST', 'word-stats 必须走 POST');
  const body = JSON.parse(String(init.body));
  requests.push(body);

  const delayKey = body.songId || body.scope;
  const delay = responseDelay.get(delayKey) ?? 0;
  if (delay > 0) {
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
  if (failNextRequest) {
    failNextRequest = false;
    throw new Error('network down');
  }
  return jsonResponse(responseFactory(body));
};

const { useWordStats } = await import('../src/renderer/composables/useWordStats.js');
const { useDerivedDataRefresh } = await import('../src/renderer/composables/useDerivedDataRefresh.js');

const reset = () => {
  requests = [];
  responseDelay = new Map();
  responseFactory = (body) => makePayload(body.songId || body.scope || 'library');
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

const loadOptions = (overrides = {}) => ({
  scope: 'library',
  language: 'ja',
  pos: 'content',
  sort: 'songCount',
  initial: null,
  singleOnly: false,
  songIds: [],
  songId: '',
  ...overrides
});

const mountDerived = (wordStats, overrides = {}) => {
  const scope = ref(overrides.scope ?? 'library');
  const language = ref(overrides.language ?? 'ja');
  const pos = ref(overrides.pos ?? 'content');
  const sort = ref(overrides.sort ?? 'songCount');
  const initial = ref(overrides.initial ?? null);
  const singleOnly = ref(overrides.singleOnly ?? false);
  const mediaSongId = ref(overrides.mediaSongId ?? 'song/a');
  const queue = ref(overrides.queue ?? []);
  const currentView = ref(overrides.currentView ?? 'word-stats');

  const derived = useDerivedDataRefresh({
    currentView,
    isRebuilding: ref(false),
    playbackQueue: queue,
    wordStatsScope: scope,
    wordStatsLanguage: language,
    wordStatsPosFilter: pos,
    wordStatsSort: sort,
    wordStatsInitial: initial,
    wordStatsSingleOnly: singleOnly,
    currentMediaSongId: mediaSongId,
    loadWordStats: (options) => {
      scope.value = options.scope;
      language.value = options.language;
      pos.value = options.pos;
      sort.value = options.sort;
      initial.value = options.initial;
      singleOnly.value = options.singleOnly;
      return wordStats.loadStats(options);
    },
    loadMoreWordStats: wordStats.loadMore,
    invalidatePlaylistWordStatsCache: wordStats.invalidatePlaylistCache,
    invalidateMediaWordStatsCache: wordStats.invalidateMediaCache,
    refreshSongs: () => undefined
  });

  return { derived, scope, language, pos, sort, initial, singleOnly, mediaSongId, queue, currentView };
};

test('空播放队列 / 无当前媒体：不发请求并清空旧结果', async () => {
  reset();
  const wordStats = useWordStats();
  await wordStats.loadStats(loadOptions({ scope: 'playlist' }));
  assert.equal(requests.length, 0);
  assert.equal(wordStats.scope.value, 'playlist');
  assert.equal(wordStats.stats.value.length, 0);
  assert.equal(wordStats.matchedWords.value, 0);

  await wordStats.loadStats(loadOptions({ scope: 'media', songId: '', sort: 'tokenCount' }));
  assert.equal(requests.length, 0);
  assert.equal(wordStats.scope.value, 'media');
  assert.equal(wordStats.stats.value.length, 0);
});

test('当前媒体切换：旧结果立即清空，晚到响应不得覆盖新媒体', async () => {
  reset();
  const wordStats = useWordStats();
  responseFactory = (body) => makePayload(body.songId || 'empty');
  responseDelay.set('song/slow', 80);

  const slow = wordStats.loadStats(loadOptions({ scope: 'media', sort: 'tokenCount', songId: 'song/slow' }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  const fast = wordStats.loadStats(loadOptions({ scope: 'media', sort: 'tokenCount', songId: 'song/fast' }));
  await Promise.all([slow, fast]);

  assert.equal(wordStats.stats.value[0]?.word, 'song/fast');
  assert.equal(wordStats.mediaSongId.value, 'song/fast');

  const requestCount = requests.length;
  await wordStats.loadStats(loadOptions({ scope: 'media', sort: 'tokenCount', songId: 'song/fast' }));
  assert.equal(requests.length, requestCount, '新媒体结果应命中缓存');
});

test('当前媒体无歌词：保持 media 空态，不回落到其他范围', async () => {
  reset();
  const wordStats = useWordStats();
  responseFactory = (body) =>
    body.songId === 'song/empty'
      ? makePayload('empty', { entries: [], totalSongs: 0, totalCount: 0, totalWords: 0, matchedWords: 0 })
      : makePayload(body.songId || body.scope);

  await wordStats.loadStats(loadOptions());
  assert.ok(wordStats.stats.value.length > 0);
  await wordStats.loadStats(loadOptions({ scope: 'media', sort: 'tokenCount', songId: 'song/empty' }));

  assert.equal(wordStats.scope.value, 'media');
  assert.equal(wordStats.stats.value.length, 0);
  assert.equal(wordStats.totalSongs.value, 0);
});

test('排序 / 语言进入缓存键；切回已加载组合命中缓存', async () => {
  reset();
  const wordStats = useWordStats();

  await wordStats.loadStats(loadOptions({ sort: 'songCount' }));
  await wordStats.loadStats(loadOptions({ sort: 'tokenCount' }));
  assert.equal(requests.length, 2);
  assert.equal(requests.at(-1).sort, 'tokenCount');
  await wordStats.loadStats(loadOptions({ sort: 'songCount' }));
  assert.equal(requests.length, 2);

  await wordStats.loadStats(loadOptions({ language: 'en' }));
  assert.equal(requests.at(-1).lang, 'en');
  await wordStats.loadStats(loadOptions({ language: 'ja' }));
  const count = requests.length;
  await wordStats.loadStats(loadOptions({ language: 'en' }));
  assert.equal(requests.length, count, '切回 en 应命中 en 缓存');
  assert.equal(wordStats.language.value, 'en');
});

test('initial / singleOnly 进入请求与缓存键；matchedWords 上屏', async () => {
  reset();
  const wordStats = useWordStats();
  responseFactory = () => makePayload('一', { matchedWords: 9 });

  await wordStats.loadStats(loadOptions({ initial: 'か', singleOnly: true }));
  assert.equal(requests.at(-1).initial, 'か');
  assert.equal(requests.at(-1).singleOnly, true);
  assert.equal(wordStats.initial.value, 'か');
  assert.equal(wordStats.singleOnly.value, true);
  assert.equal(wordStats.matchedWords.value, 9);

  const count = requests.length;
  await wordStats.loadStats(loadOptions({ initial: 'か', singleOnly: true }));
  assert.equal(requests.length, count, '同筛选命中缓存');

  await wordStats.loadStats(loadOptions({ initial: 'か', singleOnly: false }));
  assert.equal(requests.length, count + 1, 'singleOnly 变化不得吃旧缓存');
  assert.equal(requests.at(-1).singleOnly, false);
});

test('分页：limit=500、offset 随已显示行数、追加按 word 去重', async () => {
  reset();
  const wordStats = useWordStats();
  responseFactory = (body) => {
    if (body.offset === 0) {
      return makePayload('首頁', {
        entries: [makeEntry('甲'), makeEntry('乙')],
        totalWords: 3,
        totalCount: 6,
        matchedWords: 3,
        hasMore: true
      });
    }
    return makePayload('次頁', {
      entries: [makeEntry('乙'), makeEntry('丙')],
      totalWords: 3,
      totalCount: 6,
      matchedWords: 3,
      hasMore: false
    });
  };

  await wordStats.loadStats(loadOptions());
  assert.equal(requests.at(-1).limit, 500);
  assert.equal(requests.at(-1).offset, 0);

  await wordStats.loadMore();
  assert.equal(requests.at(-1).offset, 2);
  assert.deepEqual(
    wordStats.stats.value.map((entry) => entry.word),
    ['甲', '乙', '丙']
  );
  assert.equal(wordStats.hasMore.value, false);
  assert.equal(wordStats.matchedWords.value, 3);

  const count = requests.length;
  await wordStats.loadMore();
  assert.equal(requests.length, count, 'hasMore=false 后不得继续请求');
});

test('加载更多失败：保留已有列表，错误独立', async () => {
  reset();
  const wordStats = useWordStats();
  responseFactory = () => makePayload('首頁', { hasMore: true });
  await wordStats.loadStats(loadOptions());
  const before = wordStats.stats.value.length;

  failNextRequest = true;
  await wordStats.loadMore();
  assert.equal(wordStats.stats.value.length, before);
  assert.match(wordStats.loadMoreError.value, /network down/);
  assert.equal(wordStats.loadError.value, '');
});

test('播放队列范围超长 songIds 只进 POST 请求体', async () => {
  reset();
  const wordStats = useWordStats();
  const longIds = Array.from({ length: 800 }, (_, index) => `25時、ナイトコードで。 - 曲${index}`);
  await wordStats.loadStats(loadOptions({ scope: 'playlist', songIds: longIds }));
  const request = requests.at(-1);
  assert.equal(request.scope, 'playlist');
  assert.equal(request.songIds.length, longIds.length);
  assert.equal(request.limit, 500);
});

test('队列变化只作废 playlist；media 变化只作废 media；library 缓存保持', async () => {
  reset();
  const wordStats = useWordStats();
  responseFactory = (body) => makePayload(body.songId || body.scope || 'library');
  const fixture = mountDerived(wordStats, {
    scope: 'library',
    queue: [{ mode: 'tracks', songId: 'song/a', title: 'A', artist: '', album: '', durationSec: 0 }]
  });

  await wordStats.loadStats(loadOptions());
  const libraryCount = requests.length;
  fixture.queue.value = [{ mode: 'tracks', songId: 'song/b', title: 'B', artist: '', album: '', durationSec: 0 }];
  await waitFor(() => false, 20);
  await wordStats.loadStats(loadOptions());
  assert.equal(requests.length, libraryCount, '看 library 时队列变化不得作废 library 缓存');

  await wordStats.loadStats(loadOptions({ scope: 'playlist', songIds: ['song/a'] }));
  const playlistCount = requests.length;
  await wordStats.loadStats(loadOptions({ scope: 'playlist', songIds: ['song/a'] }));
  assert.equal(requests.length, playlistCount, '同队列命中 playlist 缓存');

  wordStats.invalidateMediaCache();
  await wordStats.loadStats(loadOptions({ scope: 'playlist', songIds: ['song/a'] }));
  assert.equal(requests.length, playlistCount, 'media 失效不得清掉 playlist 缓存');
});

test('正在看 playlist 时队列变化自动重取；离开后只作废不后台取数', async () => {
  reset();
  const wordStats = useWordStats();
  responseFactory = (body) => makePayload((body.songIds ?? []).join(',') || body.scope || 'library');
  const fixture = mountDerived(wordStats, {
    scope: 'playlist',
    queue: [{ mode: 'tracks', songId: 'song/a', title: 'A', artist: '', album: '', durationSec: 0 }]
  });

  await wordStats.loadStats(loadOptions({ scope: 'playlist', songIds: ['song/a'] }));
  const before = requests.length;
  fixture.queue.value = [{ mode: 'tracks', songId: 'song/c', title: 'C', artist: '', album: '', durationSec: 0 }];
  assert.ok(await waitFor(() => requests.length > before));
  assert.deepEqual(requests.at(-1).songIds, ['song/c']);

  fixture.currentView.value = 'search';
  const afterLeave = requests.length;
  fixture.queue.value = [{ mode: 'tracks', songId: 'song/d', title: 'D', artist: '', album: '', durationSec: 0 }];
  await waitFor(() => false, 20);
  assert.equal(requests.length, afterLeave, '离开统计页不得后台取数');

  await wordStats.loadStats(loadOptions({ scope: 'playlist', songIds: ['song/d'] }));
  assert.equal(requests.length, afterLeave + 1, '缓存已作废，回到页面必须重取');
});

test('语言切换重置 initial 并保留其他筛选；非法 initial 被忽略', async () => {
  reset();
  const wordStats = useWordStats();
  const fixture = mountDerived(wordStats, {
    scope: 'library',
    language: 'ja',
    pos: 'verb',
    sort: 'songCount',
    initial: 'か',
    singleOnly: true
  });
  responseFactory = () => makePayload('word');

  await wordStats.loadStats(
    loadOptions({ language: 'ja', pos: 'verb', sort: 'songCount', initial: 'か', singleOnly: true })
  );

  fixture.derived.onUpdateWordStatsLanguage('en');
  assert.equal(fixture.language.value, 'en');
  assert.equal(fixture.initial.value, null);
  assert.equal(fixture.pos.value, 'verb');
  assert.equal(fixture.singleOnly.value, true);
  assert.equal(requests.at(-1).lang, 'en');
  assert.equal(requests.at(-1).initial, undefined);
  assert.equal(requests.at(-1).pos, 'verb');
  assert.equal(requests.at(-1).singleOnly, true);

  const count = requests.length;
  fixture.derived.onUpdateWordStatsInitial('か');
  await waitFor(() => false, 20);
  assert.equal(requests.length, count, '英语下非法日语首字不得触发请求');

  fixture.derived.onUpdateWordStatsInitial('Q');
  assert.ok(await waitFor(() => requests.length === count + 1));
  assert.equal(requests.at(-1).initial, 'Q');
});
