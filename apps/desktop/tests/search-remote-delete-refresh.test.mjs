/**
 * 在线歌单删除后搜索页自动收敛（环境无关）。
 *
 * 钉住：
 * - remote-delete 刷新用当前查询词整体替换结果；
 * - 空结果进入空态、失败保留旧结果；
 * - 手动搜索与自动刷新共用世代，迟到响应不得回写；
 * - 自动刷新不写搜索历史；未搜索/空查询不发请求。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRenderer, defineComponent, h, ref } from 'vue';

globalThis.localStorage = {
  getItem: () => null,
  setItem: () => undefined
};

const responses = new Map();
let requests = [];

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  const word = url.searchParams.get('word') ?? '';
  requests.push(word);
  const response = responses.get(word);
  if (response instanceof Error) {
    throw response;
  }
  return new Response(
    JSON.stringify(
      response ?? {
        results: [],
        query: { originalWord: word, word },
        page: { totalHits: 0, totalGroups: 0, nextCursor: null, hasMore: false, revision: 1 }
      }
    ),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    }
  );
};

const { useSearch } = await import('../src/renderer/composables/useSearch.js');
const { useDerivedDataRefresh } = await import('../src/renderer/composables/useDerivedDataRefresh.js');

function makeSearch() {
  return useSearch({
    isSearchLocked: ref(false),
    setError: () => undefined,
    clearError: () => undefined,
    persistUiSettings: () => undefined
  });
}

function makePayload(word, songIds) {
  const results = songIds.map((songId) => ({
    songId,
    mediaKind: 'audio',
    origin: 'remote',
    hits: [{ songId, time: 1, rawText: word, mediaKind: 'audio', tokens: [] }]
  }));
  return {
    results,
    query: { originalWord: word, word, normalizedByWanakana: false, candidates: [word], tokens: [] },
    page: {
      totalHits: results.reduce((sum, group) => sum + group.hits.length, 0),
      totalGroups: results.length,
      nextCursor: null,
      hasMore: false,
      revision: 1
    }
  };
}

test('remote-delete：自动刷新整体替换结果，不写搜索历史', async () => {
  requests = [];
  responses.clear();
  responses.set('潜在的', makePayload('潜在的', ['remote:old']));
  const search = makeSearch();
  search.setDisplayedSearchQuery('潜在的');
  await search.handleSearch();
  assert.equal(search.results.value[0].songId, 'remote:old');
  const historyBefore = [...search.searchHistory.value];

  responses.set('潜在的', makePayload('潜在的', ['remote:kept']));
  await search.refreshAfterRemoteDelete();

  assert.equal(search.results.value[0].songId, 'remote:kept');
  assert.deepEqual(search.searchHistory.value, historyBefore, '自动刷新不得改写搜索历史');
  assert.deepEqual(requests, ['潜在的', '潜在的']);
});

test('remote-delete：空结果进入空态', async () => {
  requests = [];
  responses.clear();
  responses.set('潜在的', makePayload('潜在的', ['remote:old']));
  const search = makeSearch();
  search.setDisplayedSearchQuery('潜在的');
  await search.handleSearch();

  responses.set('潜在的', makePayload('潜在的', []));
  await search.refreshAfterRemoteDelete();

  assert.equal(search.results.value.length, 0);
  assert.equal(search.hasSearched.value, true);
});

test('remote-delete：刷新失败保留旧结果', async () => {
  requests = [];
  responses.clear();
  responses.set('潜在的', makePayload('潜在的', ['remote:old']));
  const search = makeSearch();
  search.setDisplayedSearchQuery('潜在的');
  await search.handleSearch();

  responses.set('潜在的', new Error('network down'));
  await search.refreshAfterRemoteDelete();

  assert.equal(search.results.value[0].songId, 'remote:old');
});

test('世代守卫：自动刷新后迟到的旧响应不得覆盖', async () => {
  requests = [];
  responses.clear();
  responses.set('潜在的', makePayload('潜在的', ['remote:old']));
  const search = makeSearch();
  search.setDisplayedSearchQuery('潜在的');
  await search.handleSearch();

  let releaseOld;
  const oldGate = new Promise((resolve) => {
    releaseOld = resolve;
  });
  globalThis.fetch = async (input) => {
    const word = new URL(String(input)).searchParams.get('word') ?? '';
    requests.push(word);
    await oldGate;
    return new Response(JSON.stringify(makePayload(word, ['remote:stale'])), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const manual = search.handleSearch();
  await new Promise((resolve) => setTimeout(resolve, 0));
  globalThis.fetch = async (input) => {
    const word = new URL(String(input)).searchParams.get('word') ?? '';
    return new Response(JSON.stringify(makePayload(word, ['remote:fresh'])), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  await search.refreshAfterRemoteDelete();
  releaseOld();
  await manual;

  assert.equal(search.results.value[0].songId, 'remote:fresh');
  assert.equal(search.isSearching.value, false);
});

test('未搜索 / 空查询：收到删除事件不发请求', async () => {
  requests = [];
  responses.clear();
  const search = makeSearch();
  await search.refreshAfterRemoteDelete();
  assert.deepEqual(requests, []);
});

test('事件接线：在线歌单 / WebDAV 连接删除触发搜索刷新', async () => {
  let listener = null;
  globalThis.window = {
    okashi: {
      onLibraryUpdated(callback) {
        listener = callback;
        return () => undefined;
      }
    }
  };

  const calls = [];
  const renderer = createRenderer({
    createElement: (type) => ({ type }),
    createText: (text) => ({ text }),
    createComment: (text) => ({ comment: text }),
    setText: () => {},
    setElementText: () => {},
    insert: () => {},
    remove: () => {},
    parentNode: () => null,
    nextSibling: () => null,
    patchProp: () => {},
    querySelector: () => null,
    setScopeId: () => {},
    cloneNode: (node) => node,
    insertStaticContent: () => null
  });
  const Fixture = defineComponent({
    setup() {
      useDerivedDataRefresh({
        currentView: ref('search'),
        isRebuilding: ref(false),
        playbackQueue: ref([]),
        wordStatsScope: ref('library'),
        wordStatsLanguage: ref('ja'),
        wordStatsPosFilter: ref('content'),
        wordStatsSort: ref('songCount'),
        wordStatsInitial: ref(null),
        wordStatsSingleOnly: ref(false),
        currentMediaSongId: ref(''),
        loadWordStats: () => undefined,
        loadMoreWordStats: () => undefined,
        invalidatePlaylistWordStatsCache: () => undefined,
        invalidateMediaWordStatsCache: () => undefined,
        refreshSongs: () => undefined,
        refreshSearchAfterRemoteDelete: () => {
          calls.push('refresh');
        }
      });
      return () => h('div');
    }
  });
  renderer.createApp(Fixture).mount({});

  assert.ok(listener, '必须注册 onLibraryUpdated');
  listener({ revision: 1, reason: 'index' });
  assert.deepEqual(calls, [], '非删除事件不得刷新搜索');
  listener({ revision: 2, reason: 'remote-delete' });
  assert.deepEqual(calls, ['refresh']);
  listener({ revision: 3, reason: 'webdav-delete' });
  assert.deepEqual(calls, ['refresh', 'refresh']);
});
