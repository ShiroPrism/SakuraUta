/**
 * 全局播放面板开启动画（方案 B 底栏展开 / 方案 C 分镜展开）及设置持久化契约回归。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { nextTick, ref } from 'vue';
import { UI_SETTINGS_STORAGE_KEY, useUiPreferences } from '../src/renderer/composables/useUiPreferences.ts';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';
import zhTW from '../src/renderer/i18n/locales/zh-TW.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');

function readRenderer(...segments) {
  return readFileSync(path.join(RENDERER, ...segments), 'utf8').replace(/\r\n/g, '\n');
}

function installLocalStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  };
  return store;
}

function makePreferences() {
  const options = {
    searchHistoryLimit: ref(10),
    recordNoResultSearchHistory: ref(true),
    clampSearchHistoryLimit: (value) => value,
    themeMode: ref('dark'),
    nowPlayingOpenAnimation: ref('dock-morph'),
    furiganaEnabled: ref(true),
    showLyricTranslation: ref(false),
    showLyricRomaji: ref(false),
    showSubtitleTranslation: ref(true),
    showParagraphTokenTranslation: ref(true),
    showParagraphTokenRomaji: ref(false),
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
    settingsSubtitleDirs: ref([]),
    ankiConnectUrl: ref('http://localhost:8765'),
    ankiDeckName: ref(''),
    ankiNoteType: ref('')
  };
  return { options, prefs: useUiPreferences(options) };
}

test('useUiPreferences 默认使用 dock-morph，持久化并恢复 editorial-split，损坏值回落 dock-morph', async () => {
  const store = installLocalStorage();
  const first = makePreferences();
  assert.equal(first.options.nowPlayingOpenAnimation.value, 'dock-morph');

  first.options.nowPlayingOpenAnimation.value = 'editorial-split';
  await nextTick();
  assert.equal(JSON.parse(store.get(UI_SETTINGS_STORAGE_KEY)).nowPlayingOpenAnimation, 'editorial-split');

  const restored = makePreferences();
  restored.prefs.restoreUiPreferences();
  assert.equal(restored.options.nowPlayingOpenAnimation.value, 'editorial-split');

  store.set(UI_SETTINGS_STORAGE_KEY, JSON.stringify({ nowPlayingOpenAnimation: 'unknown-mode' }));
  const fallback = makePreferences();
  fallback.prefs.restoreUiPreferences();
  assert.equal(fallback.options.nowPlayingOpenAnimation.value, 'dock-morph');
});

test('NowPlayingOverlay 使用 GSAP 编排方案 B/C，完成后清理 transform 与 clipPath 并支持减弱动效', () => {
  const overlaySource = readRenderer('components', 'NowPlayingOverlay.vue');

  assert.match(overlaySource, /import gsap from 'gsap';/);
  assert.match(overlaySource, /openAnimation\?:\s*NowPlayingOpenAnimation;/);
  assert.match(overlaySource, /openAnimation:\s*'dock-morph'/);
  assert.match(overlaySource, /data-np-col="left"/);
  assert.match(overlaySource, /data-np-col="right"/);
  assert.match(overlaySource, /mode === 'editorial-split'/);
  assert.match(overlaySource, /clipPath:\s*'inset\(0px 0px 0px 0px round 0px 0px 0px 0px\)'/);
  assert.match(overlaySource, /el\.style\.removeProperty\('transform'\)/);
  assert.match(overlaySource, /el\.style\.removeProperty\('opacity'\)/);
  assert.match(overlaySource, /el\.style\.removeProperty\('clip-path'\)/);
  assert.match(overlaySource, /el\.style\.removeProperty\('will-change'\)/);
  assert.doesNotMatch(overlaySource, /autoAlpha/);
  assert.match(overlaySource, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(overlaySource, /ok-np-enter|ok-np-leave|ok-np-slide-in/);
});

test('设置页通用界面分区与三语 i18n 包含 dock-morph 与 editorial-split 选项', () => {
  const generalSource = readRenderer('components', 'settings', 'SettingsGeneralSection.vue');
  assert.match(generalSource, /onUpdateNowPlayingOpenAnimation\('dock-morph'\)/);
  assert.match(generalSource, /onUpdateNowPlayingOpenAnimation\('editorial-split'\)/);
  assert.match(generalSource, /t\('settings\.general\.nowPlayingOpenAnimation'\)/);

  for (const locale of [zhCN, en, zhTW]) {
    assert.ok(locale.settings.general.nowPlayingOpenAnimation);
    assert.ok(locale.settings.general.nowPlayingOpenAnimationHint);
    assert.ok(locale.settings.general.nowPlayingOpenAnimationDockMorph);
    assert.ok(locale.settings.general.nowPlayingOpenAnimationEditorialSplit);
  }
});
