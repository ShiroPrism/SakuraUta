/**
 * Anki 弹窗选行约束与试听接线：命中行锁定、连续选择、行/段落试听、四语文案。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import zhTW from '../src/renderer/i18n/locales/zh-TW.ts';
import en from '../src/renderer/i18n/locales/en.ts';
import ja from '../src/renderer/i18n/locales/ja.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');

function readRendererSource(...segments) {
  return fs.readFileSync(path.join(RENDERER, ...segments), 'utf8').replace(/\r\n/g, '\n');
}

test('弹窗选行：命中行锁定、选择保持连续，移除按 N 行快速选区', () => {
  const dialog = readRendererSource('components', 'anki', 'AnkiCardDialog.vue');

  assert.match(dialog, /:disabled="isSubmitting \|\| isHitLine\(line\.time\)"/);
  assert.match(dialog, /@click="resetToHitLine"/);
  assert.doesNotMatch(dialog, /clearSelection/);
  assert.doesNotMatch(dialog, /quickSelectPrefix|rangeChip|selectRangeTimes|selectRange\(/);
  assert.match(
    dialog,
    /import\s*\{[\s\S]*?selectHitLineOnly,[\s\S]*?toggleContiguousSelection[\s\S]*?\}\s*from '\.\.\/\.\.\/utils\/ankiLyricSelection\.js'/
  );
  assert.match(
    dialog,
    /function toggleLine\(time: number\) \{\s*if \(isHitLine\(time\)\) return;[\s\S]*?toggleContiguousSelection\(allLines\.value, selectedTimes\.value, props\.hitTime, time\)/
  );
  assert.match(dialog, /function resetToHitLine\(\) \{[\s\S]*?selectHitLineOnly\(allLines\.value, props\.hitTime\)/);
  assert.match(dialog, /selectedTimes\.value = selectHitLineOnly\(allLines\.value, props\.hitTime\)/);
});

test('弹窗试听：行选择与段落模式都有入口，复用导出区间并在切换/关闭时停止', () => {
  const dialog = readRendererSource('components', 'anki', 'AnkiCardDialog.vue');

  assert.match(dialog, /:data-anki-selection-preview="paragraphMode \? 'paragraph' : 'lines'"/);
  assert.match(
    dialog,
    /const selectedAudioRange = computed\(\(\) => getAnkiAudioRange\(selectedLines\.value, timingDisplayLines\.value\)\)/
  );
  assert.match(dialog, /props\.previewSelection\(range\.startSec, range\.endSec, key, props\.songId\)/);
  assert.match(dialog, /watch\(selectionPreviewKey,[\s\S]*?stopActiveSelectionPreview\(\)/);
  assert.match(dialog, /function previewWordAudio\(\) \{[\s\S]*?stopActiveSelectionPreview\(\)/);
  assert.match(
    dialog,
    /function handleClose\(\) \{[\s\S]*?stopWordAudioPreview\(\);[\s\S]*?stopActiveSelectionPreview\(\)/
  );
  assert.match(dialog, /onBeforeUnmount\(\(\) => \{[\s\S]*?stopActiveSelectionPreview\(\)/);
});

test('弹窗布局：单行工具栏与紧凑行距把主要高度留给歌词列表', () => {
  const dialog = readRendererSource('components', 'anki', 'AnkiCardDialog.vue');

  assert.match(dialog, /class="my-0 flex max-h-\[92vh\][^"]*sm:max-w-\[620px\]"/);
  assert.match(dialog, /<DialogDescription class="sr-only">/);
  assert.match(dialog, /data-anki-toolbar/);
  assert.equal((dialog.match(/data-anki-toolbar/g) ?? []).length, 1);
  assert.match(dialog, /<\/DialogHeader>[\s\S]*?data-anki-word-definition-editor[\s\S]*?data-anki-toolbar/);
  assert.match(dialog, /field-sizing-content[^\n]*max-h-\[min\(6rem,18vh\)\][^\n]*resize-none overflow-y-auto/);
  assert.match(dialog, /<div v-else class="space-y-1">/);
  assert.match(dialog, /rounded-\[8px\] border px-3 py-2 transition-colors/);
  assert.match(dialog, /id="anki-card-deck-name"/);
  assert.doesNotMatch(dialog, /quickSelectPrefix|rangeChip/);
});

test('App 接线：试听复用 shadow/video 现有通道并按 key 隔离', () => {
  const app = readRendererSource('App.vue');

  assert.match(app, /:preview-selection="previewAnkiSelection"/);
  assert.match(app, /:stop-selection-preview="stopAnkiSelectionPreview"/);
  assert.match(app, /:selection-preview-active-key="ankiSelectionPreviewActiveKey"/);
  assert.match(app, /:selection-preview-pending-key="ankiSelectionPreviewPendingKey"/);
  assert.match(app, /if \(isVideoSongId\(songId\)\)[\s\S]*?video\.previewVideoLine/);
  assert.match(app, /shadow\.playSingleLine\(startSec, endSec, key, songId\)/);
  assert.match(app, /video\.previewActiveKey\.value === key/);
  assert.match(app, /shadow\.shadowActiveKey\.value === key \|\| shadow\.shadowPendingKey\.value === key/);
});

test('useVideoPlayer 暴露试听 key 供弹窗状态同步', () => {
  const source = readRendererSource('composables', 'useVideoPlayer.ts');

  assert.match(source, /previewActiveKey: Readonly<Ref<string>>/);
  assert.match(source, /const previewActiveKey = ref\(''\)/);
  assert.match(source, /previewActiveKey\.value = boundary \? boundary\.key : ''/);
  assert.match(source, /if \(key !== '' && previewActiveKey\.value === key && previewIsPlaying\.value\)/);
  assert.match(source, /previewActiveKey,/);
});

test('四种界面语言均补齐选行锁定、仅命中行与试听文案', () => {
  const required = ['hitLineOnly', 'hitLineLockedHint', 'previewSelection', 'previewParagraph', 'stopSelectionPreview'];
  const removed = ['quickSelectPrefix', 'rangeChip', 'paragraphAvailable', 'paragraphOptionCurrent'];
  for (const [locale, messages] of [
    ['zh-CN', zhCN],
    ['zh-TW', zhTW],
    ['en', en],
    ['ja', ja]
  ]) {
    for (const key of required) {
      assert.equal(typeof messages.anki.card[key], 'string', `${locale} 缺少 anki.card.${key}`);
      assert.ok(messages.anki.card[key].trim(), `${locale} 的 anki.card.${key} 不得为空`);
    }
    for (const key of removed) {
      assert.equal(key in messages.anki.card, false, `${locale} 不应继续保留已移除的 anki.card.${key}`);
    }
  }
});
