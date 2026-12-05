/**
 * Static contracts for the redesigned single-line token panel and legacy
 * preference cleanup. These assertions cover the race-prone selection wiring
 * that component rendering tests do not execute in this repository.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ref } from 'vue';

import { UI_SETTINGS_STORAGE_KEY, useUiPreferences } from '../src/renderer/composables/useUiPreferences.ts';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';
import { TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS } from '../src/renderer/utils/tokenizationFooterControls.ts';
import {
  PARAGRAPH_TOKEN_LINE_PREVIEW_PREFIX,
  buildParagraphTokenLinePreviewKey,
  readParagraphTokenLinePreviewLineId
} from '../src/renderer/utils/paragraphTokenization.ts';

const rendererDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer');
const readRenderer = (...segments) =>
  fs.readFileSync(path.join(rendererDir, ...segments), 'utf8').replace(/\r\n/g, '\n');

const buttonAt = (source, marker) => {
  const markerIndex = source.indexOf(marker);
  assert.notEqual(markerIndex, -1, `missing button marker: ${marker}`);
  const start = source.lastIndexOf('<button', markerIndex);
  const end = source.indexOf('</button>', markerIndex) + '</button>'.length;
  return source.slice(start, end);
};

const actionFooterAt = (source, marker) => {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `missing action footer marker: ${marker}`);
  const end = source.indexOf('</div>', start);
  assert.notEqual(end, -1, `missing action footer end after: ${marker}`);
  return source.slice(start, end + '</div>'.length);
};

const installLocalStorage = (entries) => {
  const store = new Map(Object.entries(entries));
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  };
  return store;
};

const makePreferences = () => {
  const options = {
    searchHistoryLimit: ref(10),
    recordNoResultSearchHistory: ref(true),
    clampSearchHistoryLimit: (value) => value,
    themeMode: ref('dark'),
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
};

test('single-line popup opens only from token activation and tracks its trigger while open', () => {
  const source = readRenderer('components', 'TokenizationPanel.vue');
  assert.match(source, /PlaybackTokenFlow/);
  assert.match(source, /size="line"/);
  assert.match(source, /activeSingleTokenKey/);
  assert.match(source, /@select-token="openSingleTokenPopup"/);
  assert.match(source, /:fallback-html="displayedLineTokens\.rubyText \|\| displayedLineTokens\.rawText"/);
  assert.match(source, /:fallback-romaji="displayedLineTokens\.romajiText"/);
  const singleHandlerStart = source.indexOf('const openSingleTokenPopup');
  const singleHandlerEnd = source.indexOf('\n};', singleHandlerStart);
  const singleHandler = source.slice(singleHandlerStart, singleHandlerEnd + 3);
  const paragraphHandlerStart = source.indexOf('const openParagraphTokenPopup');
  const paragraphHandlerEnd = source.indexOf('\n};', paragraphHandlerStart);
  const paragraphHandler = source.slice(paragraphHandlerStart, paragraphHandlerEnd + 3);
  assert.equal(singleHandler.match(/props\.openWordPopup\(/g)?.length, 1);
  assert.equal(paragraphHandler.match(/props\.openWordPopup\(/g)?.length, 1);
  assert.match(source, /@select-token="openParagraphTokenPopup"/);
  assert.match(source, /@select-token="openSingleTokenPopup"/);
  assert.match(
    source,
    /props\.openWordPopup\(token, event, \{ songId: line\.songId, lineTime: line\.time \}\)/,
    '查词必须把本次点击时捕获的歌词出处交给既有弹窗'
  );
  assert.match(source, /:active-token-key="isWordPopupVisible \? activeSingleTokenKey : null"/);
  assert.match(source, /if \(!visible\)[\s\S]*activeSingleTokenKey\.value = null/);
  const lineViewStart = source.indexOf('data-token-line-view');
  const lineViewEnd = source.indexOf('<WordDetailPopup', lineViewStart);
  const lineView = source.slice(lineViewStart, lineViewEnd);
  assert.match(lineView, /@select-token="openSingleTokenPopup"/, '歌词词元是单行查词的唯一入口');
  assert.match(lineView, /@click="replaySingleLine"/, '重播控件属于歌词容器');
  assert.match(lineView, /@click="onSpeakLine"/, '整句朗读控件属于歌词容器');
  assert.match(source, /findDisplayLineIndex\(props\.displayedSongLines, line\.time\)/, '单行重播必须按展示行身份定位');
  assert.match(source, /line\.songId !== props\.songId/, '单行重播不得跨歌复用旧行范围');
  assert.match(source, /getDisplayLineEndTime\(props\.displayedSongLines, index\)/, '单行终点必须复用唯一句尾口径');
  assert.match(source, /buildLinePlaybackKey\(props\.songId, displayLine\.time\)/);
  assert.match(
    source,
    /tts\.abandon\(\);\s+props\.previewLine\(range\.startSec, range\.endSec, range\.key\)/,
    '重播前结束朗读，避免两路同时出声或恢复被朗读暂停的播放'
  );
  assert.match(source, /canReplaySingleLine/);
  assert.match(source, /watch\(lineSpeakKey/);
  assert.match(source, /watch\(isSingleViewActive/);
  assert.doesNotMatch(source, /showSentenceBox|hideSentence|showSentence/);
});

test('single-line replay stays on the supported audio shadow path and keeps its boundaries', () => {
  const overlay = readRenderer('components', 'NowPlayingOverlay.vue');
  const app = readRenderer('App.vue');
  const panel = readRenderer('components', 'TokenizationPanel.vue');
  const rangeStart = panel.indexOf('const currentSinglePlaybackRange');
  const rangeEnd = panel.indexOf('\nconst canReplaySingleLine', rangeStart);
  const replayRange = panel.slice(rangeStart, rangeEnd);
  assert.doesNotMatch(
    replayRange,
    /isSingleViewActive/,
    '跨栏退场期间单行重播范围必须继续有效，不能依赖活动页签中间态'
  );
  assert.match(overlay, /:preview-line="playSingleLine"/);
  assert.match(overlay, /:line-replay-supported="!currentMediaIsVideo"/, '视频当前没有可安全恢复的全文重播插曲合同');
  assert.match(overlay, /:stop-line-preview="stopShadowReading"/);
  assert.match(overlay, /:displayed-song-lines="displayedSongLines"/);
  assert.match(app, /:displayed-song-lines="displayedSongLines"/, '既有滚动歌词消费者保持音频展示行');

  assert.match(
    overlay,
    /const displayedTokenViewMode = computed\(\(\) => pendingTokenViewMode\.value \?\? effectiveTokenViewMode\.value\)/,
    '切换动画期间页签状态与真实视图树必须分开'
  );
  assert.match(
    overlay,
    /:view-mode="effectiveTokenViewMode"[\s\S]*?:active-tab-mode="displayedTokenViewMode"/,
    '真实视图树必须等飞行动画 commit 后再切换'
  );
  assert.match(panel, /v-if="viewMode === 'paragraph' && canSwitchToParagraph"/);
  assert.doesNotMatch(
    panel,
    /v-if="activeToggleMode === 'paragraph'/,
    '退场动画期间不得因活动页签提前变化而卸载单行重播按钮'
  );
});

test('left paragraph replay owns a song-scoped line key without changing grammar block preview', () => {
  const overlay = readRenderer('components', 'NowPlayingOverlay.vue');
  const playStart = overlay.indexOf('const playParagraphLine');
  const playEnd = overlay.indexOf('\nwatch(', playStart);
  const playParagraphLine = overlay.slice(playStart, playEnd);
  const previewStart = overlay.indexOf('const paragraphPreviewingLineId');
  const previewEnd = overlay.indexOf('\nconst {', previewStart);
  const previewingLineId = overlay.slice(previewStart, previewEnd);
  const activeKey = buildParagraphTokenLinePreviewKey('song-1', 'line-2');
  const pendingKey = buildParagraphTokenLinePreviewKey('song-1', 'line-3');

  assert.equal(PARAGRAPH_TOKEN_LINE_PREVIEW_PREFIX, 'paragraph-token-line:');
  assert.equal(activeKey, 'paragraph-token-line:song-1:line-2');
  assert.equal(pendingKey, 'paragraph-token-line:song-1:line-3');
  assert.equal(readParagraphTokenLinePreviewLineId(activeKey, 'song-1'), 'line-2');
  assert.equal(readParagraphTokenLinePreviewLineId(pendingKey, 'song-1'), 'line-3');
  assert.equal(readParagraphTokenLinePreviewLineId('grammar-block:block-1', 'song-1'), null);
  assert.equal(readParagraphTokenLinePreviewLineId('paragraph-token-line:song-2:line-2', 'song-1'), null);
  assert.equal(readParagraphTokenLinePreviewLineId('paragraph-token-line:song-1:', 'song-1'), null);
  assert.equal(readParagraphTokenLinePreviewLineId('', 'song-1'), null);
  assert.equal(readParagraphTokenLinePreviewLineId(undefined, 'song-1'), null);
  assert.equal(readParagraphTokenLinePreviewLineId(activeKey, ''), null);

  assert.match(
    overlay,
    /:paragraph-previewing-line-id="paragraphPreviewingLineId"/,
    '左栏停止态必须由左栏自己的活动或在途 key 派生'
  );
  assert.match(previewingLineId, /props\.shadowActiveKey/);
  assert.match(previewingLineId, /props\.shadowPendingKey/);
  assert.doesNotMatch(
    previewingLineId,
    /activeGrammarDetail|previewingLineId/,
    '右栏 grammar-block 预览状态不得驱动左栏行重播状态'
  );
  assert.match(playParagraphLine, /buildParagraphTokenLinePreviewKey\(props\.playingSongId, line\.lineId\)/);
  assert.match(
    playParagraphLine,
    /props\.playSingleLine\(\s*displayLine\.time,\s*getDisplayLineEndTime\(props\.displayedSongLines, displayLineIndex\),\s*buildParagraphTokenLinePreviewKey/
  );
  assert.doesNotMatch(playParagraphLine, /grammarPanelRef|grammar-block:|\.playLine\(/);
  assert.doesNotMatch(
    playParagraphLine,
    /stopShadowReading|stopLinePreview/,
    '同一自有 key 的再次点击必须继续委托给 playSingleLine 的既有停止语义'
  );
});

test('both tokenization footers share Lucide icon states, action geometry, and paragraph current cue', () => {
  const singleLine = readRenderer('components', 'TokenizationPanel.vue');
  const paragraph = readRenderer('components', 'ParagraphTokenizationView.vue');

  assert.equal(
    TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS,
    'box-border inline-flex h-6 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 text-[11px] font-medium'
  );
  assert.match(TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS, /\bitems-center\b/, '图标与文字必须垂直居中');
  assert.match(TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS, /\bgap-1\b/, '图标与文字使用紧凑间距');
  assert.doesNotMatch(
    TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS,
    /\bw-|width/,
    '句尾控件必须按图标与文字自然宽度排列，不得用固定宽度制造左右空白'
  );

  assert.equal(zhCN.lyrics.tokenization.actionReplay, '重播');
  assert.equal(zhCN.lyrics.tokenization.actionRead, '朗读');
  assert.equal(zhCN.lyrics.tokenization.actionStop, '停止');
  assert.equal(Object.hasOwn(zhCN.lyrics.tokenization, 'ttsWorking'), false);
  assert.equal(en.lyrics.tokenization.actionReplay, 'Replay');
  assert.equal(en.lyrics.tokenization.actionRead, 'Read');
  assert.equal(en.lyrics.tokenization.actionStop, 'Stop');
  assert.equal(Object.hasOwn(en.lyrics.tokenization, 'ttsWorking'), false);

  assert.match(singleLine, /import \{ LoaderCircle, RotateCcw, Square, TriangleAlert, Volume2 \} from '@lucide\/vue';/);
  assert.match(paragraph, /import \{ LoaderCircle, RotateCcw, Square, Volume2 \} from '@lucide\/vue';/);
  const singleReplay = buttonAt(singleLine, '@click="replaySingleLine"');
  const singleRead = buttonAt(singleLine, '@click="onSpeakLine"');
  assert.match(
    singleReplay,
    /<RotateCcw v-if="!isSingleLinePreviewActive"[\s\S]*?<Square v-else[\s\S]*?<span>[\s\S]*?isSingleLinePreviewActive[\s\S]*?actionStop[\s\S]*?actionReplay/
  );
  assert.match(
    singleRead,
    /<LoaderCircle[\s\S]*?v-if="isLineSynthesizing"[\s\S]*?animate-spin[\s\S]*?<Square v-else-if="isLineSpeaking"[\s\S]*?<Volume2 v-else[\s\S]*?<span>[\s\S]*?isLineSpeaking[\s\S]*?actionStop[\s\S]*?actionRead/
  );
  assert.doesNotMatch(singleReplay + singleRead, /ttsWorking|朗读中…|Reading…/);
  assert.doesNotMatch(singleReplay + singleRead, /ttsReadThisLine/);
  assert.match(singleReplay, /:title="singleLinePreviewTitle"[\s\S]*:aria-label="singleLinePreviewTitle"/);
  assert.match(singleReplay, /:aria-pressed="isSingleLinePreviewActive"/);
  assert.match(singleRead, /:title="lineSpeakTitle"[\s\S]*:aria-label="lineSpeakTitle"/);
  assert.match(singleRead, /:aria-pressed="isLineReadActive"/);
  assert.ok(singleLine.indexOf('@click="replaySingleLine"') < singleLine.indexOf('@click="onSpeakLine"'));

  const paragraphFooter = actionFooterAt(paragraph, 'class="ml-auto flex shrink-0 items-center gap-1.5"');
  const paragraphButtons = [...paragraphFooter.matchAll(/<button\b[\s\S]*?<\/button>/g)].map((match) => match[0]);
  assert.equal(paragraphButtons.length, 2);
  assert.match(
    paragraph,
    /:aria-current="line\.active \? 'true' : undefined"/,
    '当前行必须在歌词行容器上保留 aria-current'
  );
  assert.match(
    paragraphFooter,
    /v-if="line\.active"[\s\S]*currentLineBadge/,
    '段落当前行必须在底栏恢复可见的当前句指示'
  );
  const currentBadgeIndex = paragraphFooter.indexOf("t('lyrics.tokenization.currentLineBadge')");
  const currentBadgeStart = paragraphFooter.lastIndexOf('<span', currentBadgeIndex);
  const currentBadgeEnd = paragraphFooter.indexOf('</span>', currentBadgeIndex) + '</span>'.length;
  const currentBadge = paragraphFooter.slice(currentBadgeStart, currentBadgeEnd);
  assert.match(
    currentBadge,
    /class="border border-\[var\(--ok-brand-muted\)\] bg-transparent text-\[var\(--ok-brand-text\)\]"/,
    '当前句必须使用透明底、品牌弱色边框和品牌文字色'
  );
  assert.match(currentBadge, /:class="TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS"/);
  assert.doesNotMatch(currentBadge, /bg-\[var\(--ok-(?:surface|brand)/);
  assert.doesNotMatch(currentBadge, /<(?:svg|img|[A-Z][A-Za-z0-9]*)\b/, '当前句指示保持无图标');
  assert.doesNotMatch(paragraphFooter, /ttsWorking|朗读中…|Reading…/);
  assert.doesNotMatch(paragraphFooter, /ttsReadThisLine/);
  assert.ok(
    paragraphFooter.indexOf("t('lyrics.tokenization.currentLineBadge')") <
      paragraphFooter.indexOf('@click="emit(\'play-line\', line.lineId)"'),
    '当前句指示必须位于重播与朗读之前'
  );
  assert.match(paragraphButtons[0], /@click="emit\('play-line', line\.lineId\)"/);
  assert.match(
    paragraphButtons[0],
    /<RotateCcw v-if="previewingLineId !== line\.lineId"[\s\S]*?<Square v-else[\s\S]*?<span>[\s\S]*?previewingLineId === line\.lineId[\s\S]*?actionStop[\s\S]*?actionReplay/
  );
  assert.doesNotMatch(paragraphButtons[0], /lyrics\.tokenization\.actionRead/);
  assert.match(paragraphButtons[0], /:title="[\s\S]*previewDisabledTitle[\s\S]*stopPreviewLine[\s\S]*previewLine/);
  assert.match(paragraphButtons[0], /:aria-label="[\s\S]*stopPreviewLine[\s\S]*previewLine/);
  assert.match(paragraphButtons[0], /:aria-label="[\s\S]*previewDisabled[\s\S]*previewDisabledTitle/);
  assert.match(paragraphButtons[0], /:aria-pressed="previewingLineId === line\.lineId"/);
  assert.match(paragraphButtons[1], /@click="onSpeakLine\(line\)"/);
  assert.match(
    paragraphButtons[1],
    /<LoaderCircle[\s\S]*?v-if="isLineSynthesizing\(line\)"[\s\S]*?animate-spin[\s\S]*?<Square v-else-if="isLineSpeaking\(line\)"[\s\S]*?<Volume2 v-else[\s\S]*?<span>[\s\S]*?isLineSpeaking\(line\)[\s\S]*?actionStop[\s\S]*?actionRead/
  );
  assert.doesNotMatch(paragraphButtons[1], /lyrics\.tokenization\.actionReplay/);
  assert.match(paragraphButtons[1], /:title="lineTtsTitle\(line\)"/);
  assert.match(paragraphButtons[1], /:aria-label="lineTtsTitle\(line\)"/);
  assert.match(paragraphButtons[1], /:aria-pressed="isLineSpeaking\(line\) \|\| isLineSynthesizing\(line\)"/);
  assert.ok(
    paragraphFooter.indexOf('@click="emit(\'play-line\', line.lineId)"') <
      paragraphFooter.indexOf('@click="onSpeakLine(line)"')
  );

  const sharedGeometryBinding = /:class="\[\s*TOKENIZATION_FOOTER_CONTROL_GEOMETRY_CLASS/;
  assert.match(paragraphButtons[0], sharedGeometryBinding);
  assert.match(paragraphButtons[1], sharedGeometryBinding);
  assert.match(singleReplay, sharedGeometryBinding);
  assert.match(singleRead, sharedGeometryBinding);
  assert.doesNotMatch(singleLine, /currentLineBadge/, '单行分词没有当前句徽标');
});

test('the existing popup keeps the rich-text sandbox and learning actions', () => {
  const popup = readRenderer('components', 'WordDetailPopup.vue');
  assert.match(popup, /sandbox="allow-same-origin"/);
  assert.match(popup, /emit\('create-card'\)/);
  assert.match(popup, /ttsReadWord/);
  assert.match(popup, /entrySpeakTitle/);
});

test('legacy showTokenSentenceBox is ignored while current paragraph preferences still restore', () => {
  const store = installLocalStorage({
    [UI_SETTINGS_STORAGE_KEY]: JSON.stringify({
      showTokenSentenceBox: false,
      furiganaEnabled: false,
      showParagraphTokenTranslation: false,
      showParagraphTokenRomaji: true
    })
  });
  const { options, prefs } = makePreferences();
  prefs.restoreUiPreferences();

  assert.equal(options.furiganaEnabled.value, false);
  assert.equal(options.showParagraphTokenTranslation.value, false);
  assert.equal(options.showParagraphTokenRomaji.value, true);

  prefs.persistUiSettings();
  const persisted = JSON.parse(store.get(UI_SETTINGS_STORAGE_KEY));
  assert.equal(Object.hasOwn(persisted, 'showTokenSentenceBox'), false, 'removed preference must not be written back');
  assert.equal(persisted.showParagraphTokenTranslation, false);
  assert.equal(persisted.showParagraphTokenRomaji, true);
});
