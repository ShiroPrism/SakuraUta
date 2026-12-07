/**
 * 歌词 / 分词展示开关按数据可用性显示（ADR-0082 / ADR-0087）：
 * - 纯中文（只有拼音注音，无罗马音）或纯英语（无注音无罗马音）不得出现空转的「罗马音」按钮；
 * - 滚动歌词右下角与左栏分词顶栏的「注音」显式胶囊仅在存在 `<ruby>` 或汉字读音时展示，覆盖日语假名与中文拼音。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';
import {
  hasLyricRomaji,
  hasLyricRubyHtml,
  hasLyricTranslation,
  hasParagraphRomaji,
  hasParagraphTranslation
} from '../src/renderer/utils/lyricToggleAvailability.ts';
import { buildRomajiTextWithFallback } from '../src/main/services/songLibraryService.ts';

const rendererDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer');
const readRenderer = (...segments) =>
  fs.readFileSync(path.join(rendererDir, ...segments), 'utf8').replace(/\r\n/g, '\n');

test('纯中文歌曲（有拼音注音、无罗马音、无译文）：注音可见，罗马音/译文开关隐藏', () => {
  const lines = [{ rawText: '快乐', rubyText: '<ruby>快乐<rt>kuài lè</rt></ruby>' }];
  assert.equal(hasLyricRubyHtml(lines), true);
  assert.equal(hasLyricRomaji(lines), false);
  assert.equal(hasLyricTranslation(lines), false);
  assert.equal(hasParagraphRomaji([{ hasTokenRomaji: false, romajiText: undefined }]), false);
});

test('纯英语歌曲（带译文、无注音/罗马音）：仅译文可见，注音与罗马音隐藏', () => {
  const lines = [{ rawText: 'Hello world', translationText: '你好世界' }];
  assert.equal(hasLyricRubyHtml(lines), false);
  assert.equal(hasLyricRomaji(lines), false);
  assert.equal(hasLyricTranslation(lines), true);
  assert.equal(hasParagraphTranslation(lines), true);
  assert.equal(hasParagraphRomaji([{ hasTokenRomaji: false }]), false);
});

test('韩语与日语歌曲：韩语开放罗马音但不出现注音；日语注音/罗马音/译文全开', () => {
  const koLines = [{ rawText: '사랑해', romajiText: 'saranghae', translationText: '我爱你' }];
  assert.equal(hasLyricRubyHtml(koLines), false);
  assert.equal(hasLyricRomaji(koLines), true);
  assert.equal(hasLyricTranslation(koLines), true);
  assert.equal(hasParagraphRomaji([{ hasTokenRomaji: true }]), true);

  const jaLines = [
    { rawText: '夢', rubyText: '<ruby>夢<rt>ゆめ</rt></ruby>', romajiText: 'yume', translationText: '梦' }
  ];
  assert.equal(hasLyricRubyHtml(jaLines), true);
  assert.equal(hasLyricRomaji(jaLines), true);
  assert.equal(hasLyricTranslation(jaLines), true);
});

test('空白与纯空格文本不会误判为存在译文/罗马音/注音', () => {
  const emptyLines = [{ rawText: '你好', rubyText: '你好', romajiText: '   ', translationText: '\n\t' }];
  assert.equal(hasLyricRubyHtml(emptyLines), false);
  assert.equal(hasLyricRomaji(emptyLines), false);
  assert.equal(hasLyricTranslation(emptyLines), false);
});

test('三个全局播放面板按可用性门控对应开关', () => {
  const tokenPanel = readRenderer('components', 'TokenizationPanel.vue');
  assert.match(
    tokenPanel,
    /v-if="canShowFuriganaToggle"[\s\S]*?>\s*\{\{\s*t\('lyrics\.tokenization\.furiganaToggle'\)\s*\}\}\s*<\/button>/
  );
  assert.match(
    tokenPanel,
    /v-if="canShowTranslationToggle"[\s\S]*?>\s*\{\{\s*t\('lyrics\.tokenization\.translationToggle'\)\s*\}\}\s*<\/button>/
  );
  assert.match(
    tokenPanel,
    /v-if="canShowRomajiToggle"[\s\S]*?>\s*\{\{\s*t\('lyrics\.tokenization\.romajiToggle'\)\s*\}\}\s*<\/button>/
  );
  assert.equal(zhCN.lyrics.tokenization.furiganaToggle, '注音');
  assert.equal(zhCN.lyrics.tokenization.translationToggle, '译文');
  assert.equal(zhCN.lyrics.tokenization.romajiToggle, '罗马音');
  assert.ok(
    en.lyrics.tokenization.furiganaToggle &&
      en.lyrics.tokenization.translationToggle &&
      en.lyrics.tokenization.romajiToggle
  );

  const displayPanel = readRenderer('components', 'LyricsDisplayPanel.vue');
  assert.match(displayPanel, /v-if="canShowLyricRuby \|\| canShowLyricTranslation \|\| canShowLyricRomaji"/);
  assert.match(
    displayPanel,
    /v-if="canShowLyricRuby"[\s\S]*?>\s*\{\{\s*t\('lyrics\.display\.furiganaToggle'\)\s*\}\}\s*<\/button>/
  );
  assert.match(
    displayPanel,
    /v-if="canShowLyricTranslation"[\s\S]*?>\s*\{\{\s*t\('lyrics\.display\.translationToggle'\)\s*\}\}\s*<\/button>/
  );
  assert.match(
    displayPanel,
    /v-if="canShowLyricRomaji"[\s\S]*?>\s*\{\{\s*t\('lyrics\.display\.romajiToggle'\)\s*\}\}\s*<\/button>/
  );
  assert.equal(zhCN.lyrics.display.furiganaToggle, '注音');
  assert.ok(en.lyrics.display.furiganaToggle);
  assert.doesNotMatch(displayPanel, /@contextmenu|role="menu"|显示日语注音|LYRIC TOOLS/);

  const metadataPanel = readRenderer('components', 'LyricsMetadataPanel.vue');
  assert.match(
    metadataPanel,
    /v-if="metadataHasTranslation"[\s\S]*?>\s*\{\{\s*t\('lyrics\.metadata\.translation'\)\s*\}\}\s*<\/button>/
  );
  assert.match(
    metadataPanel,
    /v-if="metadataHasRomaji"[\s\S]*?>\s*\{\{\s*t\('lyrics\.metadata\.romaji'\)\s*\}\}\s*<\/button>/
  );
  assert.equal(zhCN.lyrics.metadata.translation, '译文');
  assert.equal(zhCN.lyrics.metadata.romaji, '罗马音');
  assert.ok(en.lyrics.metadata.translation && en.lyrics.metadata.romaji);
  assert.match(metadataPanel, /v-if="entryLanguage\(entry\)"[\s\S]*?aria-hidden="true"/);
});

test('buildRomajiTextWithFallback：纯中文不回显汉字作罗马音，日语假名与汉字读音正常生成', async () => {
  assert.equal(await buildRomajiTextWithFallback('无解的眼神心像海底针', []), undefined);
  assert.equal(await buildRomajiTextWithFallback('ありがとう', []), 'arigatou');
  assert.equal(await buildRomajiTextWithFallback('閃光', [{ surface: '閃光', reading: 'せんこう' }]), 'se n ko u');
});
