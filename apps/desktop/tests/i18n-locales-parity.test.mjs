import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';
import zhTW from '../src/renderer/i18n/locales/zh-TW.ts';
import ja from '../src/renderer/i18n/locales/ja.ts';
import { mainMessages } from '../src/main/i18n.ts';
import { isUiLocale, normalizeOsLocaleToUiLocale, UI_LOCALES } from '../src/shared/types/locale.ts';
import {
  convertSimplifiedContentToTraditional,
  i18n,
  setConvertSimplifiedContentToTraditional,
  setUiLocale,
  shouldConvertSimplifiedContent
} from '../src/renderer/i18n/index.ts';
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

test('zh-CN、zh-TW、en 与 ja 语言包保持完全一致的叶子 key 与插值参数集合', () => {
  const zhLeaves = collectLeafMessages(zhCN);
  for (const [locale, messages] of Object.entries({ 'zh-TW': zhTW, en, ja })) {
    const localizedLeaves = collectLeafMessages(messages);
    assert.deepEqual([...zhLeaves.keys()].sort(), [...localizedLeaves.keys()].sort());

    for (const [key, zhValue] of zhLeaves.entries()) {
      const localizedValue = localizedLeaves.get(key);
      assert.equal(typeof localizedValue, 'string', `${locale} 缺少 key: ${key}`);
      assert.deepEqual(
        extractPlaceholders(zhValue),
        extractPlaceholders(localizedValue),
        `key "${key}" 在 zh-CN 与 ${locale} 中的插值参数不一致`
      );
    }
  }
});

test('Walküre 品牌语录保持特制日语原文，不进入任何翻译语言包', () => {
  const zhValues = [...collectLeafMessages(zhCN).values()];
  const enValues = [...collectLeafMessages(en).values()];
  const zhTwValues = [...collectLeafMessages(zhTW).values()];
  const jaValues = [...collectLeafMessages(ja).values()];
  for (const entry of WALKURE_SLOGANS) {
    assert.equal(zhValues.includes(entry.slogan), false);
    assert.equal(enValues.includes(entry.slogan), false);
    assert.equal(zhTwValues.includes(entry.slogan), false);
    assert.equal(jaValues.includes(entry.slogan), false);
  }
});

test('zh-TW 与 ja 保留日语词性标签与搜索示例原文', () => {
  assert.deepEqual(zhTW.pos.ja, zhCN.pos.ja);
  assert.deepEqual(ja.pos.ja, zhCN.pos.ja);
  assert.match(zhTW.search.placeholderVocabulary, /食べる/);
  assert.match(ja.search.placeholderVocabulary, /食べる/);
});

test('normalizeOsLocaleToUiLocale 与 mainMessages 覆盖 zh-CN、zh-TW、en 与 ja', () => {
  assert.deepEqual(UI_LOCALES, ['zh-CN', 'zh-TW', 'en', 'ja']);
  assert.equal(isUiLocale('zh-CN'), true);
  assert.equal(isUiLocale('zh-TW'), true);
  assert.equal(isUiLocale('en'), true);
  assert.equal(isUiLocale('ja'), true);
  assert.equal(isUiLocale('fr'), false);

  assert.equal(normalizeOsLocaleToUiLocale('zh-CN'), 'zh-CN');
  assert.equal(normalizeOsLocaleToUiLocale('zh-TW'), 'zh-TW');
  assert.equal(normalizeOsLocaleToUiLocale('zh-Hant'), 'zh-TW');
  assert.equal(normalizeOsLocaleToUiLocale('zh-Hant-HK'), 'zh-TW');
  assert.equal(normalizeOsLocaleToUiLocale('zh-Hant-CN'), 'zh-TW');
  assert.equal(normalizeOsLocaleToUiLocale('zh-HK'), 'zh-TW');
  assert.equal(normalizeOsLocaleToUiLocale('zh_MO'), 'zh-TW');
  assert.equal(normalizeOsLocaleToUiLocale('zh_Hans'), 'zh-CN');
  assert.equal(normalizeOsLocaleToUiLocale('zh-Hans-HK'), 'zh-CN');
  assert.equal(normalizeOsLocaleToUiLocale('zh'), 'zh-CN');
  assert.equal(normalizeOsLocaleToUiLocale(''), 'en');
  assert.equal(normalizeOsLocaleToUiLocale(undefined), 'en');
  assert.equal(normalizeOsLocaleToUiLocale('en-US'), 'en');
  assert.equal(normalizeOsLocaleToUiLocale('en'), 'en');
  assert.equal(normalizeOsLocaleToUiLocale('ja'), 'ja');
  assert.equal(normalizeOsLocaleToUiLocale('ja-JP'), 'ja');
  assert.equal(normalizeOsLocaleToUiLocale('ja_JP'), 'ja');
  assert.equal(normalizeOsLocaleToUiLocale('ko-KR'), 'en');

  const zhMain = mainMessages('zh-CN');
  const zhTwMain = mainMessages('zh-TW');
  const enMain = mainMessages('en');
  const jaMain = mainMessages('ja');
  assert.deepEqual(Object.keys(zhMain.menu).sort(), Object.keys(enMain.menu).sort());
  assert.deepEqual(Object.keys(zhMain.menu).sort(), Object.keys(zhTwMain.menu).sort());
  assert.deepEqual(Object.keys(zhMain.menu).sort(), Object.keys(jaMain.menu).sort());
  assert.deepEqual(Object.keys(zhMain.dialogs).sort(), Object.keys(enMain.dialogs).sort());
  assert.deepEqual(Object.keys(zhMain.dialogs).sort(), Object.keys(zhTwMain.dialogs).sort());
  assert.deepEqual(Object.keys(zhMain.dialogs).sort(), Object.keys(jaMain.dialogs).sort());
});

test('shouldConvertSimplifiedContent 是 zh-TW 与原始偏好的唯一有效态投影', () => {
  const previousLocale = i18n.global.locale.value;
  const previousPreference = convertSimplifiedContentToTraditional.value;
  try {
    setUiLocale('zh-CN');
    setConvertSimplifiedContentToTraditional(true);
    assert.equal(shouldConvertSimplifiedContent.value, false);

    setUiLocale('zh-TW');
    assert.equal(shouldConvertSimplifiedContent.value, true);

    setUiLocale('en');
    assert.equal(shouldConvertSimplifiedContent.value, false);

    setUiLocale('ja');
    assert.equal(shouldConvertSimplifiedContent.value, false);

    setUiLocale('zh-TW');
    setConvertSimplifiedContentToTraditional(false);
    assert.equal(shouldConvertSimplifiedContent.value, false);
  } finally {
    setConvertSimplifiedContentToTraditional(previousPreference);
    setUiLocale(previousLocale);
  }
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
  const zhTwValues = [...collectLeafMessages(zhTW).values()];
  const jaValues = [...collectLeafMessages(ja).values()];
  for (const value of [...zhValues, ...enValues, ...zhTwValues, ...jaValues]) {
    assert.equal(value.includes('やりますね'), false);
    assert.equal(value.includes('人間の三大欲求'), false);
  }
});

test('界面字体栈与语言解耦，繁体中文不会切到更细的 JhengHei 默认字体', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const renderer = path.join(here, '..', 'src', 'renderer');
  const globals = fs.readFileSync(path.join(renderer, 'styles', 'globals.css'), 'utf8');
  const design = fs.readFileSync(path.join(here, '..', '..', '..', 'DESIGN.md'), 'utf8');
  const stack = globals.match(/--ok-font-ui:\s*([\s\S]*?);/)?.[1] ?? '';

  assert.match(stack, /Segoe UI/);
  assert.match(stack, /Microsoft YaHei UI/);
  assert.match(stack, /Microsoft JhengHei UI/);
  assert.ok(stack.indexOf('Microsoft YaHei UI') < stack.indexOf('Microsoft JhengHei UI'));
  assert.match(globals, /html\s*\{[^}]*font-family:\s*var\(--ok-font-ui\)/s);
  assert.doesNotMatch(globals, /:lang\(zh-TW\)[\s\S]{0,120}font-(?:family|weight)/);
  assert.match(design, /The Locale-Stable Font Rule/);
});
