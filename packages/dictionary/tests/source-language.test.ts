import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DictionaryStore, normalizeDictionaryLanguage } from '../src/index.js';

function withTempStore(fn: (store: DictionaryStore) => void): void {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-dict-lang-'));
  const store = new DictionaryStore(path.join(dir, 'dictionaries.sqlite'));
  try {
    fn(store);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function seedEntry(
  store: DictionaryStore,
  meta: { title: string; sourceLanguage: string | null },
  expression: string,
  gloss: string
): string {
  const tx = store.beginImport({
    title: meta.title,
    sourceFormat: 'yomitan',
    revision: '1',
    sourceLanguage: meta.sourceLanguage,
    targetLanguage: 'zh',
    stylesCss: null
  });
  tx.addEntries([
    {
      expression,
      reading: '',
      definitionTags: [],
      termTags: [],
      rules: [],
      score: 10,
      glossary: [{ type: 'text', text: gloss }],
      sequence: 1
    }
  ]);
  return tx.commit().dictionaryId;
}

test('normalizeDictionaryLanguage：归一化常见语种代码', () => {
  assert.equal(normalizeDictionaryLanguage('ja'), 'ja');
  assert.equal(normalizeDictionaryLanguage('jpn'), 'ja');
  assert.equal(normalizeDictionaryLanguage('ja-JP'), 'ja');
  assert.equal(normalizeDictionaryLanguage('en-US'), 'en');
  assert.equal(normalizeDictionaryLanguage('zh-CN'), 'zh');
  assert.equal(normalizeDictionaryLanguage('cmn'), 'zh');
  assert.equal(normalizeDictionaryLanguage('kor'), 'ko');
  assert.equal(normalizeDictionaryLanguage(''), null);
  assert.equal(normalizeDictionaryLanguage(null), null);
});

test('DictionaryStore.lookup：按源语种隔离日中同形汉字词，未标注词典通用命中', () => {
  withTempStore((store) => {
    const jaId = seedEntry(store, { title: '日语词典', sourceLanguage: 'jpn' }, '恋人', 'こいびと');
    const zhId = seedEntry(store, { title: '中文词典', sourceLanguage: 'zh-CN' }, '恋人', '相爱的人');
    const universalId = seedEntry(store, { title: '通用词典', sourceLanguage: null }, '恋人', 'universal');

    // 未指定语种：全部命中
    assert.deepEqual(
      store.lookup(['恋人']).map((r) => r.dictionaryId),
      [jaId, zhId, universalId]
    );

    // 查日语词元：只命中日语词典 + 通用词典
    assert.deepEqual(
      store.lookup(['恋人'], { sourceLanguage: 'ja' }).map((r) => r.dictionaryId),
      [jaId, universalId]
    );

    // 查中文词元：只命中中文词典 + 通用词典
    assert.deepEqual(
      store.lookup(['恋人'], { sourceLanguage: 'zh' }).map((r) => r.dictionaryId),
      [zhId, universalId]
    );

    // 手动把通用词典标为日语，再切回通用
    assert.equal(store.setSourceLanguage(universalId, 'ja'), true);
    assert.deepEqual(
      store.lookup(['恋人'], { sourceLanguage: 'zh' }).map((r) => r.dictionaryId),
      [zhId]
    );

    assert.equal(store.setSourceLanguage(universalId, null), true);
    assert.deepEqual(
      store.lookup(['恋人'], { sourceLanguage: 'zh' }).map((r) => r.dictionaryId),
      [zhId, universalId]
    );
  });
});
