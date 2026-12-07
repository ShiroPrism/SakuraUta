/**
 * 显式歌词控件（移除右键菜单/字号、注音跨栏同步）与临时时间偏移全链路回归（ADR-0087）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { effectScope, nextTick, ref } from 'vue';

import {
  applyTemporaryOffsetToDisplayLines,
  applyTemporaryOffsetToSegment,
  applyTemporaryOffsetToSegmentMarkers,
  applyTemporaryOffsetToTime,
  formatTemporaryLyricOffsetSeconds,
  normalizeTemporaryLyricOffset,
  parseTemporaryLyricOffsetInput,
  validateTemporaryOffsetSave
} from '../src/renderer/utils/temporaryLyricOffset.ts';
import { useLyricsDisplay } from '../src/renderer/composables/useLyricsDisplay.ts';
import { UI_SETTINGS_STORAGE_KEY, useUiPreferences } from '../src/renderer/composables/useUiPreferences.ts';
import { useTimelineEditGuard } from '../src/renderer/composables/useTimelineEditGuard.ts';
import { useSongLyrics } from '../src/renderer/composables/useSongLyrics.ts';
import { useTokenizationSync } from '../src/renderer/composables/useTokenizationSync.ts';
import { getCorpusRevision } from '../src/renderer/composables/useLibraryRevision.ts';
import { apiClient } from '../src/renderer/utils/apiClient.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');
const readRenderer = (...segments) => fs.readFileSync(path.join(RENDERER, ...segments), 'utf8').replace(/\r\n/g, '\n');

function installLocalStorage(entries = {}) {
  const store = new Map(Object.entries(entries));
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  };
  return store;
}

test('temporaryLyricOffset 纯函数：0.1s 精度归一、输入解析与格式化', () => {
  assert.equal(normalizeTemporaryLyricOffset(Number.NaN), 0);
  assert.equal(normalizeTemporaryLyricOffset(-0.04), 0);
  assert.equal(normalizeTemporaryLyricOffset(8.46), 8.5);
  assert.equal(normalizeTemporaryLyricOffset(-12.34), -12.3);
  assert.equal(parseTemporaryLyricOffsetInput(' +12.56 '), 12.6);
  assert.equal(parseTemporaryLyricOffsetInput('-0.5'), -0.5);
  assert.equal(parseTemporaryLyricOffsetInput('abc'), null);
  assert.equal(parseTemporaryLyricOffsetInput(''), null);
  assert.equal(formatTemporaryLyricOffsetSeconds(0), '0.0');
  assert.equal(formatTemporaryLyricOffsetSeconds(8.5), '+8.5');
  assert.equal(formatTemporaryLyricOffsetSeconds(-1.2), '-1.2');
});

test('temporaryLyricOffset 纯函数：试听区间、预览行与段落分点同步平移', () => {
  assert.equal(applyTemporaryOffsetToTime(2, -5), 0);
  assert.equal(applyTemporaryOffsetToTime(10, 8.5), 18.5);

  assert.deepEqual(applyTemporaryOffsetToSegment(10, 14, 5), { start: 15, end: 19 });
  assert.deepEqual(applyTemporaryOffsetToSegment(10, null, -3), { start: 7, end: null });
  // 整句被推到 0s 前时保留有效正时长，避免影子播放判定无效
  assert.deepEqual(applyTemporaryOffsetToSegment(1, 3, -5), { start: 0, end: 2 });

  const shiftedLines = applyTemporaryOffsetToDisplayLines(
    [
      { time: 2, rawText: 'A', endTime: null },
      { time: 10, rawText: 'B', endTime: 13 }
    ],
    -5
  );
  assert.deepEqual(
    shiftedLines.map((line) => ({ time: line.time, endTime: line.endTime })),
    [
      { time: 0, endTime: null },
      { time: 5, endTime: 8 }
    ]
  );

  const shiftedMarkers = applyTemporaryOffsetToSegmentMarkers(
    [{ blockId: 'b1', ordinal: 1, startSec: 12, endSec: 25 }],
    -4
  );
  assert.deepEqual(shiftedMarkers, [{ blockId: 'b1', ordinal: 1, startSec: 8, endSec: 21 }]);
});

test('validateTemporaryOffsetSave：严格遵守 ADR-0069 非负时间与可编辑校验', () => {
  const editableMetadata = {
    songId: 's1',
    sourcePath: 'F:/Music/a.lrc',
    sourceKind: 'local-file',
    tags: [],
    editable: true,
    sourceFingerprint: 'sha256:' + 'a'.repeat(64),
    entries: [
      {
        time: 2,
        rawText: 'line 1',
        editGroup: [{ lineIndex: 0, tokenIndex: 0 }]
      },
      {
        time: 10,
        rawText: 'line 2',
        editGroup: [{ lineIndex: 1, tokenIndex: 0 }]
      }
    ]
  };

  assert.deepEqual(validateTemporaryOffsetSave(null, 2), { ok: false, reason: 'not-editable' });
  assert.deepEqual(validateTemporaryOffsetSave({ ...editableMetadata, editable: false }, 2), {
    ok: false,
    reason: 'not-editable'
  });
  assert.deepEqual(validateTemporaryOffsetSave(editableMetadata, 0), { ok: false, reason: 'zero' });
  assert.deepEqual(validateTemporaryOffsetSave(editableMetadata, -2.5), {
    ok: false,
    reason: 'min-limit',
    minLimitSeconds: '2.000'
  });
  assert.deepEqual(validateTemporaryOffsetSave(editableMetadata, -2), { ok: true, globalDeltaMs: -2000 });
  assert.deepEqual(validateTemporaryOffsetSave(editableMetadata, 8.5), { ok: true, globalDeltaMs: 8500 });
  assert.deepEqual(validateTemporaryOffsetSave(editableMetadata, 6000), { ok: false, reason: 'max-limit' });
});

test('useLyricsDisplay：无右键菜单、固定 28px/32px、临时偏移与注音开关', () => {
  const display = useLyricsDisplay();
  assert.equal('isLyricsContextMenuVisible' in display, false);
  assert.equal('lyricFontSize' in display, false);
  assert.equal('lyricClickOffset' in display, false);

  assert.equal(display.getLyricLineStyle(false).fontSize, '28px');
  assert.equal(display.getLyricLineStyle(true).fontSize, '32px');

  display.adjustTemporaryLyricOffset(5);
  display.adjustTemporaryLyricOffset(-0.5);
  assert.equal(display.temporaryLyricOffset.value, 4.5);
  display.setTemporaryLyricOffset(-12.34);
  assert.equal(display.temporaryLyricOffset.value, -12.3);
  display.resetTemporaryLyricOffset();
  assert.equal(display.temporaryLyricOffset.value, 0);

  assert.equal(display.furiganaEnabled.value, true);
  display.toggleFurigana();
  assert.equal(display.furiganaEnabled.value, false);
});

test('useUiPreferences：不再持久化或恢复 lyricFontSize 与 lyricClickOffset', () => {
  const store = installLocalStorage({
    [UI_SETTINGS_STORAGE_KEY]: JSON.stringify({
      furiganaEnabled: false,
      lyricFontSize: 40,
      lyricClickOffset: 3.5
    })
  });
  const options = {
    searchHistoryLimit: ref(10),
    recordNoResultSearchHistory: ref(true),
    clampSearchHistoryLimit: (v) => v,
    themeMode: ref('dark'),
    furiganaEnabled: ref(true),
    showLyricTranslation: ref(false),
    showLyricRomaji: ref(false),
    showSubtitleTranslation: ref(true),
    lyricPanelMode: ref('timeline'),
    showMetadataTranslation: ref(true),
    showMetadataRomaji: ref(false),
    showMetadataTimeline: ref(true),
    songVolumeTrimDb: ref(0),
    videoVolumeTrimDb: ref(0),
    ttsVolumeTrimDb: ref(0),
    normalizeVolumeTrimDb: (v) => v,
    settingsAudioDirs: ref([]),
    settingsLyricsDirs: ref([]),
    settingsSubtitleDirs: ref([]),
    ankiConnectUrl: ref('http://localhost:8765'),
    ankiDeckName: ref(''),
    ankiNoteType: ref('')
  };
  const prefs = useUiPreferences(options);
  prefs.restoreUiPreferences();
  assert.equal(options.furiganaEnabled.value, false);

  prefs.persistUiSettings();
  const persisted = JSON.parse(store.get(UI_SETTINGS_STORAGE_KEY));
  assert.equal(Object.hasOwn(persisted, 'lyricFontSize'), false);
  assert.equal(Object.hasOwn(persisted, 'lyricClickOffset'), false);
  assert.equal(Object.hasOwn(persisted, 'temporaryLyricOffset'), false);
  assert.equal(persisted.furiganaEnabled, false);
});

test('useTimelineEditGuard：临时偏移只在手动切歌与关窗时拦截，自动连播静默放弃，切页签/关面板放行', async () => {
  const guard = useTimelineEditGuard();
  guard.setDraft(null);
  guard.setTemporaryOffsetGuard(null);

  let discardCount = 0;
  let saveCount = 0;
  guard.setTemporaryOffsetGuard({
    save: async () => {
      saveCount += 1;
      return true;
    },
    discard: () => {
      discardCount += 1;
    }
  });
  assert.equal(guard.isDirty.value, true);

  // 切页签与收起面板直接放行且不清空临时偏移
  assert.equal(await guard.confirmLeave('tab-switch'), true);
  assert.equal(await guard.confirmLeave('panel-close'), true);
  assert.equal(discardCount, 0);
  assert.equal(guard.promptOpen.value, false);

  // 自动播完切下一首静默放弃并放行
  assert.equal(await guard.confirmLeave('auto-song-switch'), true);
  assert.equal(discardCount, 1);
  assert.equal(guard.isDirty.value, false);

  // 手动切歌弹窗：点「保存并继续」
  guard.setTemporaryOffsetGuard({
    save: async () => {
      saveCount += 1;
      return true;
    },
    discard: () => {
      discardCount += 1;
    }
  });
  const manualPromise = guard.confirmLeave('manual-song-switch');
  assert.equal(guard.promptOpen.value, true);
  assert.equal(guard.promptKind.value, 'temporary-offset');
  await guard.saveAndContinue();
  assert.equal(await manualPromise, true);
  assert.equal(saveCount, 1);
  assert.equal(guard.promptOpen.value, false);

  // 关闭窗口弹窗：点「取消」阻止离开
  guard.setTemporaryOffsetGuard({
    save: async () => true,
    discard: () => {
      discardCount += 1;
    }
  });
  const closePromise = guard.confirmLeave('window-close');
  assert.equal(guard.promptOpen.value, true);
  guard.cancel();
  assert.equal(await closePromise, false);
  assert.equal(guard.isDirty.value, true);

  // 元数据草稿优先级高于临时偏移，且切页签也拦截
  guard.setDraft({
    save: async () => true,
    discard: () => {}
  });
  const draftPromise = guard.confirmLeave('tab-switch');
  assert.equal(guard.promptOpen.value, true);
  assert.equal(guard.promptKind.value, 'timeline-draft');
  guard.discard();
  assert.equal(await draftPromise, true);

  guard.setTemporaryOffsetGuard(null);
  guard.setDraft(null);
});

test('useSongLyrics.shiftCachedSongLines 与 useTokenizationSync 临时偏移映射', async () => {
  const originalSongLines = apiClient.songLines;
  apiClient.songLines = async () => [
    { time: 10, rawText: '第一句', endTime: 14 },
    { time: 20, rawText: '第二句', endTime: null }
  ];
  const scope = effectScope();
  try {
    const primarySongId = ref('song-offset');
    const store = scope.run(() => useSongLyrics({ primarySongId }));
    assert.ok(store);
    await store.ensureSongLines('song-offset');
    store.shiftCachedSongLines('song-offset', 5);
    assert.deepEqual(
      store.getSongLines('song-offset').map((l) => ({ time: l.time, endTime: l.endTime })),
      [
        { time: 15, endTime: 19 },
        { time: 25, endTime: null }
      ]
    );
    assert.equal(getCorpusRevision() >= 0, true);

    const displayedSongLines = ref([{ time: 10 }, { time: 20 }, { time: 30 }]);
    const shadowPlaybackTime = ref(null);
    const temporaryLyricOffset = ref(5);
    const sync = scope.run(() =>
      useTokenizationSync({
        playingSongId: primarySongId,
        isPlaying: ref(false),
        isNowPlayingOpen: ref(true),
        nowPlayingLeftTab: ref('tokenization'),
        lyricPanelMode: ref('timeline'),
        displayedSongLines,
        shadowPlaybackTime,
        shadowRequestedSegmentStart: ref(null),
        shadowCurrentSegmentStart: ref(null),
        temporaryLyricOffset
      })
    );
    assert.ok(sync);
    // 源时间 20s 加上 +5s 偏移在音频 25.5s 处试听，反解回源行时间 20s
    shadowPlaybackTime.value = 25.5;
    await nextTick();
    assert.equal(sync.forcedLineTime.value, 20);
  } finally {
    scope.stop();
    apiClient.songLines = originalSongLines;
  }
});

test('UI 与编排契约：无右键菜单、显式注音同步、左下角偏移胶囊、元信息接力与自动连播标记', () => {
  const displayPanel = readRenderer('components', 'LyricsDisplayPanel.vue');
  const offsetControl = readRenderer('components', 'lyrics', 'TemporaryOffsetControl.vue');
  const tokenPanel = readRenderer('components', 'TokenizationPanel.vue');
  const metadataPanel = readRenderer('components', 'LyricsMetadataPanel.vue');
  const orchestrator = readRenderer('composables', 'usePlaybackOrchestrator.ts');

  assert.doesNotMatch(displayPanel, /@contextmenu|role="menu"|lyricFontSize|lyricClickOffset/);
  assert.match(
    displayPanel,
    /<TemporaryOffsetControl[\s\S]*class="absolute bottom-3 left-3 z-20"|<div v-if="displayedSongLines\.length > 0" class="absolute bottom-3 left-3 z-20">[\s\S]*<TemporaryOffsetControl/
  );
  assert.match(offsetControl, /\[-5, -1, -0\.5, 0\.5, 1, 5\]/);
  assert.match(offsetControl, /temporaryOffsetSave/);
  assert.match(offsetControl, /temporaryOffsetReadonlyHint/);

  const furiganaIdxDisplay = displayPanel.indexOf("t('lyrics.display.furiganaToggle')");
  const transIdxDisplay = displayPanel.indexOf("t('lyrics.display.translationToggle')");
  const romajiIdxDisplay = displayPanel.indexOf("t('lyrics.display.romajiToggle')");
  assert.ok(furiganaIdxDisplay > 0 && furiganaIdxDisplay < transIdxDisplay && transIdxDisplay < romajiIdxDisplay);

  const furiganaIdxToken = tokenPanel.indexOf("t('lyrics.tokenization.furiganaToggle')");
  const transIdxToken = tokenPanel.indexOf("t('lyrics.tokenization.translationToggle')");
  const romajiIdxToken = tokenPanel.indexOf("t('lyrics.tokenization.romajiToggle')");
  assert.ok(furiganaIdxToken > 0 && furiganaIdxToken < transIdxToken && transIdxToken < romajiIdxToken);

  assert.match(metadataPanel, /temporaryOffsetBanner/);
  assert.match(
    metadataPanel,
    /consumeInitialGlobalOffsetMs:\s*\(\)\s*=>\s*props\.consumeTemporaryLyricOffsetForEdit\?\.\(\)\s*\?\?\s*0/
  );
  assert.match(orchestrator, /await playNext\(\{ isAutoAdvance: true \}\)/);

  const appSource = readRenderer('App.vue');
  const currentMediaIsVideoPos = appSource.indexOf('const currentMediaIsVideo =');
  const canSavePos = appSource.indexOf('const canSaveTemporaryOffset =');
  const watchOffsetGuardPos = appSource.indexOf('watch([canSaveTemporaryOffset');
  assert.ok(currentMediaIsVideoPos > 0 && canSavePos > currentMediaIsVideoPos && watchOffsetGuardPos > canSavePos);

  // 1. 离场弹窗必须 Teleport 到 body 并高于 NowPlayingOverlay(z-40) 与 BottomPlayerBar(z-50)
  assert.match(
    appSource,
    /<Teleport to="body">\s*<div\s*v-if="timelineEditPromptOpen"\s*:data-theme="themeMode"\s*class="fixed inset-0 z-\[80\]/
  );

  // 2. 分词面板单行模式右上角译文/罗马音按整首歌常驻，不在等待当前句时消失
  assert.match(
    tokenPanel,
    /canShowLineTranslation = computed\(\s*\(\)\s*=>\s*hasLyricTranslation\(props\.displayedSongLines\)/
  );
  assert.match(tokenPanel, /canShowLineRomaji = computed\(\s*\(\)\s*=>\s*hasLyricRomaji\(props\.displayedSongLines\)/);

  // 3. 调整临时偏移时滚动歌词立即解除手动锁定、跟随滚动并显示右侧滚动时间提示
  const timelineSource = readRenderer('composables', 'useLyricsTimeline.ts');
  assert.match(
    timelineSource,
    /isLyricTimelineVisible = computed\(\(\) => isLyricScrolling\.value \|\| isOffsetPreviewTimelineVisible\.value\)/
  );
  assert.match(
    timelineSource,
    /watch\(options\.temporaryLyricOffset, \(\) => \{[\s\S]*?isLyricScrolling\.value = false;[\s\S]*?isOffsetPreviewTimelineVisible\.value = true;[\s\S]*?requestActiveLyricCenter\('smooth'\);[\s\S]*?scrollLyricLineToCenter\(0, 'smooth'\);/
  );

  // 4. 分词与滚动歌词注音显隐均具备平滑过渡动画
  const tokenFlowSource = readRenderer('components', 'PlaybackTokenFlow.vue');
  assert.match(tokenFlowSource, /data-playback-token-furigana/);
  assert.match(tokenFlowSource, /animateFuriganaVisibility/);
  assert.match(tokenFlowSource, /renderedShowFurigana/);
  assert.doesNotMatch(displayPanel, /v-if="furiganaEnabled"/);
  assert.match(displayPanel, /:class="\{ 'is-furigana-hidden': !furiganaEnabled \}"/);
  assert.match(appSource, /\.furigana-line\.is-furigana-hidden rt/);
});
