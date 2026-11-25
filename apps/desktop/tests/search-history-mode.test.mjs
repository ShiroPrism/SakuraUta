/**
 * 搜索双模式与历史 v2（ADR-0054）。
 *
 * 钉住：
 * - 默认词汇模式；原文模式不做 WanaKana，切回时恢复原始输入；
 * - 请求带 mode；原文提交原始字符串；
 * - 历史按模式分离、v2 存储、清空只清当前模式；
 * - 旧 `string[]` 历史不迁移；
 * - 切换模式清结果 / meta / hasSearched，但保留输入。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key)
};
globalThis.HTMLInputElement = class HTMLInputElement {};

const requests = [];
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  const word = url.searchParams.get('word') ?? '';
  const mode = url.searchParams.get('mode') ?? 'vocabulary';
  requests.push({ word, mode });
  return new Response(
    JSON.stringify({
      results: [],
      query: { mode, originalWord: word, word, normalizedByWanakana: false, candidates: [], tokens: [] },
      page: { totalHits: 0, totalGroups: 0, nextCursor: null, hasMore: false, revision: 1 }
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
};

const { useSearch } = await import('../src/renderer/composables/useSearch.js');

function makeSearch() {
  return useSearch({
    isSearchLocked: ref(false),
    setError: () => undefined,
    clearError: () => undefined,
    persistUiSettings: () => undefined
  });
}

function type(search, value) {
  const input = new globalThis.HTMLInputElement();
  input.value = value;
  search.onSearchInput({ target: input });
}

test('默认词汇模式；输入框保留原文，原文模式切回恢复原始输入', async () => {
  const search = makeSearch();
  assert.equal(search.searchMode.value, 'vocabulary');

  type(search, 'taberu');
  assert.equal(search.searchQuery.value, 'taberu', '词汇模式输入框不再改写为假名');

  type(search, 'love');
  assert.equal(search.searchQuery.value, 'love', '英语输入必须原样保留');

  await search.setSearchMode('raw');
  assert.equal(search.searchMode.value, 'raw');
  assert.equal(search.searchQuery.value, 'love', '原文模式恢复用户原始输入');

  type(search, '你好');
  assert.equal(search.searchQuery.value, '你好', '原文模式不做转换');
});

test('原文搜索请求带 mode=raw，提交原始字符串', async () => {
  requests.length = 0;
  const search = makeSearch();
  await search.setSearchMode('raw');
  type(search, 'Hello');
  await search.handleSearch();

  assert.deepEqual(requests, [{ word: 'Hello', mode: 'raw' }]);
  assert.deepEqual(search.searchHistory.value, ['Hello']);
});

test('历史按模式分离；清空只清当前模式；v2 存储带 mode', async () => {
  storage.clear();
  const search = makeSearch();

  await search.setSearchMode('raw');
  type(search, 'hello');
  await search.handleSearch();

  await search.setSearchMode('vocabulary');
  search.setDisplayedSearchQuery('ねこ');
  await search.handleSearch();

  assert.deepEqual(search.searchHistory.value, ['ねこ'], '词汇模式只看到词汇历史');
  await search.setSearchMode('raw');
  assert.deepEqual(search.searchHistory.value, ['hello'], '原文模式只看到原文历史');

  const stored = JSON.parse(storage.get('okashi:search-history:v2'));
  assert.deepEqual(stored, [
    { word: 'ねこ', mode: 'vocabulary' },
    { word: 'hello', mode: 'raw' }
  ]);

  search.clearSearchHistory();
  assert.deepEqual(search.searchHistory.value, [], '清空只清原文模式');
  await search.setSearchMode('vocabulary');
  assert.deepEqual(search.searchHistory.value, ['ねこ'], '词汇历史不受影响');
});

test('旧 string[] 历史不迁移', () => {
  storage.clear();
  storage.set('okashi:search-history', JSON.stringify(['old-word']));
  const search = makeSearch();
  search.loadSearchHistoryFromStorage();
  assert.deepEqual(search.searchHistory.value, []);
});

test('切换模式自动按新模式重搜，保留输入与筛选，但不写自动搜索历史', async () => {
  const search = makeSearch();
  search.setDisplayedSearchQuery('ねこ');
  await search.handleSearch();
  assert.equal(search.hasSearched.value, true);

  const requestsBefore = requests.length;
  await search.setSearchMode('raw');

  assert.equal(requests.length, requestsBefore + 1);
  assert.deepEqual(requests.at(-1), { word: 'ねこ', mode: 'raw' });
  assert.equal(search.searchQuery.value, 'ねこ');
  assert.equal(search.searchMode.value, 'raw');
  assert.equal(search.hasSearched.value, true);
  assert.deepEqual(search.searchHistory.value, [], '自动重搜不写新模式历史');
});
