/**
 * Anki「笔记类型」设置的默认值与过期值处理（渲染层持久化）。
 *
 * 口径：**空字符串 = 自动发现**（主进程按字段形状 + 版本号挑已装模型）。
 * 旧版本把 `eggrolls-JLPT10k-v3`（以及更早的 `Okashi`）写进 localStorage，这两个值现在等于「过期」，
 * 读到就清空，让自动发现接管 —— 只做这一条，不建通用兼容层。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';

import { LEGACY_ANKI_NOTE_TYPE } from '../src/shared/types/anki.ts';
import { UI_SETTINGS_STORAGE_KEY, useUiPreferences } from '../src/renderer/composables/useUiPreferences.ts';

function installLocalStorage(entries) {
  const store = new Map(Object.entries(entries));
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  };
  return store;
}

/** `useUiPreferences` 的完整依赖箱：只关心 Anki 三项，其余用默认值占位。 */
function makePreferences() {
  const options = {
    searchHistoryLimit: ref(10),
    recordNoResultSearchHistory: ref(true),
    clampSearchHistoryLimit: (value) => value,
    themeMode: ref('dark'),
    furiganaEnabled: ref(true),
    showLyricTranslation: ref(false),
    showLyricRomaji: ref(false),
    showSubtitleTranslation: ref(true),
    showTokenSentenceBox: ref(true),
    lyricPanelMode: ref('timeline'),
    showMetadataTranslation: ref(true),
    showMetadataRomaji: ref(false),
    showMetadataTimeline: ref(true),
    lyricFontSize: ref(28),
    lyricClickOffset: ref(0),
    normalizeLyricFontSize: (value) => value,
    normalizeLyricClickOffset: (value) => value,
    songVolumeTrimDb: ref(0),
    videoVolumeTrimDb: ref(0),
    ttsVolumeTrimDb: ref(0),
    normalizeVolumeTrimDb: (value) => value,
    settingsAudioDirs: ref([]),
    settingsLyricsDirs: ref([]),
    ankiConnectUrl: ref('http://localhost:8765'),
    ankiDeckName: ref('TestDeck'),
    // 与 useSettings 的默认一致：空 = 自动发现。
    ankiNoteType: ref('')
  };
  return { options, prefs: useUiPreferences(options) };
}

function restoreFrom(settings) {
  installLocalStorage({ [UI_SETTINGS_STORAGE_KEY]: JSON.stringify(settings) });
  const { options, prefs } = makePreferences();
  prefs.restoreUiPreferences();
  return options;
}

test('默认值不再是硬编码的旧笔记类型：空 = 自动发现', () => {
  const { options } = makePreferences();
  assert.equal(options.ankiNoteType.value, '');
});

test('localStorage 里存着旧默认值（eggrolls-JLPT10k-v3）→ 清空，交给自动发现', () => {
  const options = restoreFrom({ ankiNoteType: LEGACY_ANKI_NOTE_TYPE });
  assert.equal(options.ankiNoteType.value, '');
});

test('更早的 `Okashi` 也会被清空（同样不再对应任何真实笔记类型）', () => {
  const options = restoreFrom({ ankiNoteType: 'Okashi' });
  assert.equal(options.ankiNoteType.value, '');
});

test('用户显式填写的笔记类型原样保留（自动发现不该覆盖它）', () => {
  const options = restoreFrom({ ankiNoteType: 'eggrolls-JLPT10k-v3.5' });
  assert.equal(options.ankiNoteType.value, 'eggrolls-JLPT10k-v3.5');
});

test('全局牌组 / 笔记类型从同一个 localStorage 键恢复', () => {
  const options = restoreFrom({
    ankiDeckName: 'GlobalDeck',
    ankiNoteType: 'GlobalModel'
  });
  assert.equal(options.ankiDeckName.value, 'GlobalDeck');
  assert.equal(options.ankiNoteType.value, 'GlobalModel');
});

test('旧的 per-language 键被忽略，不覆盖全局目标', () => {
  const options = restoreFrom({
    ankiDeckName: 'GlobalDeck',
    ankiNoteType: 'GlobalModel',
    ankiDeckNameJa: 'JapaneseDeck',
    ankiDeckNameEn: 'EnglishDeck',
    ankiNoteTypeJa: 'JaModel',
    ankiNoteTypeEn: 'EnModel'
  });
  assert.equal(options.ankiDeckName.value, 'GlobalDeck');
  assert.equal(options.ankiNoteType.value, 'GlobalModel');
});
