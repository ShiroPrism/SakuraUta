import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';
import { mainMessages } from '../src/main/i18n.ts';
import { isUiLocale, normalizeOsLocaleToUiLocale, UI_LOCALES } from '../src/shared/types/locale.ts';
import { WALKURE_SLOGANS } from '../src/renderer/utils/brandSlogan.ts';

function collectLeafMessages(node, prefix = '', out = new Map()) {
  if (typeof node === 'string') {
    out.set(prefix, node);
    return out;
  }
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    for (const [key, value] of Object.entries(node)) {
      const nextPrefix = prefix ? `${prefix}.${key}` : key;
      collectLeafMessages(value, nextPrefix, out);
    }
  }
  return out;
}

function extractPlaceholders(text) {
  const placeholders = new Set();
  for (const match of text.matchAll(/\{([A-Za-z0-9_]+)\}/g)) {
    placeholders.add(match[1]);
  }
  return [...placeholders].sort();
}

test('zh-CN 与 en 语言包保持完全一致的叶子 key 与插值参数集合', () => {
  const zhLeaves = collectLeafMessages(zhCN);
  const enLeaves = collectLeafMessages(en);

  assert.deepEqual([...zhLeaves.keys()].sort(), [...enLeaves.keys()].sort());

  for (const [key, zhValue] of zhLeaves.entries()) {
    const enValue = enLeaves.get(key);
    assert.equal(typeof enValue, 'string', `en 缺少 key: ${key}`);
    assert.deepEqual(
      extractPlaceholders(zhValue),
      extractPlaceholders(enValue),
      `key "${key}" 在 zh-CN 与 en 中的插值参数不一致`
    );
  }
});

test('Walküre 品牌语录保持特制日语原文，不进入任何翻译语言包', () => {
  const zhValues = [...collectLeafMessages(zhCN).values()];
  const enValues = [...collectLeafMessages(en).values()];
  for (const entry of WALKURE_SLOGANS) {
    assert.equal(zhValues.includes(entry.slogan), false);
    assert.equal(enValues.includes(entry.slogan), false);
  }
});

test('normalizeOsLocaleToUiLocale 与 mainMessages 覆盖 zh-CN 与 en', () => {
  assert.deepEqual(UI_LOCALES, ['zh-CN', 'en']);
  assert.equal(isUiLocale('zh-CN'), true);
  assert.equal(isUiLocale('en'), true);
  assert.equal(isUiLocale('ja'), false);

  assert.equal(normalizeOsLocaleToUiLocale('zh-CN'), 'zh-CN');
  assert.equal(normalizeOsLocaleToUiLocale('zh-TW'), 'zh-CN');
  assert.equal(normalizeOsLocaleToUiLocale('zh_Hans'), 'zh-CN');
  assert.equal(normalizeOsLocaleToUiLocale('zh'), 'zh-CN');
  assert.equal(normalizeOsLocaleToUiLocale(''), 'zh-CN');
  assert.equal(normalizeOsLocaleToUiLocale(undefined), 'zh-CN');
  assert.equal(normalizeOsLocaleToUiLocale('en-US'), 'en');
  assert.equal(normalizeOsLocaleToUiLocale('en'), 'en');
  assert.equal(normalizeOsLocaleToUiLocale('ja-JP'), 'en');
  assert.equal(normalizeOsLocaleToUiLocale('ko-KR'), 'en');

  const zhMain = mainMessages('zh-CN');
  const enMain = mainMessages('en');
  assert.deepEqual(Object.keys(zhMain.menu).sort(), Object.keys(enMain.menu).sort());
  assert.deepEqual(Object.keys(zhMain.dialogs).sort(), Object.keys(enMain.dialogs).sort());
});

test('分词调试页特制梗文案与示例保持原文，不进入翻译语言包', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const renderer = path.join(here, '..', 'src', 'renderer');
  const tokenizerView = fs.readFileSync(path.join(renderer, 'views', 'TokenizerView.vue'), 'utf8');
  const useTokenizer = fs.readFileSync(path.join(renderer, 'composables', 'useTokenizer.ts'), 'utf8');

  assert.match(tokenizerView, /placeholder="例：やりますね。&#10;悔い改めて。"/);
  assert.match(useTokenizer, /人間の三大欲求は食欲、性欲、睡眠欲、ｽｰｯ/);
  assert.match(useTokenizer, /提供しております！（半ギレ）/);

  const zhValues = [...collectLeafMessages(zhCN).values()];
  const enValues = [...collectLeafMessages(en).values()];
  for (const value of [...zhValues, ...enValues]) {
    assert.equal(value.includes('やりますね'), false);
    assert.equal(value.includes('人間の三大欲求'), false);
  }
});
