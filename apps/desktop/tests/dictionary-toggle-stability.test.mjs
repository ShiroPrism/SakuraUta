/**
 * 释义词典开关：单行乐观更新，不得用整表 loading 替换列表。
 *
 * 用户报告：切换「启用」时整个词典盒子会抖动一下。根因是 setEnabled 成功后
 * 重新 load()，模板把 <ul> 换成「加载中…」，列表高度先塌再展开。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { useDictionaries } from '../src/renderer/composables/useDictionaries.ts';
import { setUiLocale } from '../src/renderer/i18n/index.ts';

setUiLocale('zh-CN');

afterEach(() => {
  delete globalThis.fetch;
});

function dictionary(overrides = {}) {
  return {
    id: 'dict-a',
    title: 'Test Dictionary',
    sourceFormat: 'yomitan',
    revision: null,
    sourceLanguage: 'ja',
    targetLanguage: 'zh',
    priority: 0,
    enabled: true,
    entryCount: 10,
    hasStyles: false,
    importedAt: '2026-11-17T00:00:00.000Z',
    ...overrides
  };
}

test('setEnabled 乐观更新当前行，不触发整表 loading / 二次 GET', async () => {
  const requests = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), init });
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const state = useDictionaries();
  state.dictionaries.value = [dictionary()];

  await state.setEnabled('dict-a', false);

  assert.equal(state.dictionaries.value[0].enabled, false);
  assert.equal(state.isLoading.value, false, '开关保存不得进入整表 loading');
  assert.equal(requests.length, 1, '不得在保存后重新 GET 整表');
  assert.match(requests[0].url, /\/api\/dictionaries\/dict-a\/enabled$/);
  assert.equal(JSON.parse(requests[0].init.body).enabled, false);
  assert.equal(state.isEnabledPending('dict-a'), false);
});

test('setEnabled 失败时回滚开关并保留可读错误', async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: 'Update dictionary failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });

  const state = useDictionaries();
  state.dictionaries.value = [dictionary()];

  await state.setEnabled('dict-a', false);

  assert.equal(state.dictionaries.value[0].enabled, true);
  assert.match(state.error.value, /更新失败/);
  assert.equal(state.isLoading.value, false);
});

test('setEnabled 请求在途时标记 pending，避免连续点击竞态', async () => {
  let resolveFetch;
  globalThis.fetch = () =>
    new Promise((resolve) => {
      resolveFetch = resolve;
    });

  const state = useDictionaries();
  state.dictionaries.value = [dictionary()];

  const pending = state.setEnabled('dict-a', false);
  assert.equal(state.dictionaries.value[0].enabled, false, '开关应先乐观翻转');
  assert.equal(state.isEnabledPending('dict-a'), true);

  resolveFetch(
    new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })
  );
  await pending;

  assert.equal(state.isEnabledPending('dict-a'), false);
});

test('setSourceLanguage 乐观更新当前词典语种并在失败时回滚', async () => {
  const requests = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), init });
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const state = useDictionaries();
  state.dictionaries.value = [dictionary({ sourceLanguage: null })];

  await state.setSourceLanguage('dict-a', 'ko');
  assert.equal(state.dictionaries.value[0].sourceLanguage, 'ko');
  assert.equal(requests[0].init.method, 'PATCH');
  assert.match(requests[0].url, /\/api\/dictionaries\/dict-a\/language$/);
  assert.equal(JSON.parse(requests[0].init.body).sourceLanguage, 'ko');
  assert.equal(state.isLanguagePending('dict-a'), false);

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: 'sourceLanguage failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  await state.setSourceLanguage('dict-a', 'zh');
  assert.equal(state.dictionaries.value[0].sourceLanguage, 'ko');
  assert.match(state.error.value, /更新语种失败/);
});

test('释义词典语种选择器为现有最长语言名保留完整宽度', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const source = fs.readFileSync(
    path.join(here, '..', 'src', 'renderer', 'components', 'DictionaryManager.vue'),
    'utf8'
  );
  assert.match(source, /<SelectTrigger[^>]+class="h-8 w-\[112px\] shrink-0 text-xs"/);
  assert.doesNotMatch(source, /class="h-8 w-\[92px\] shrink-0 text-xs"/);
});
