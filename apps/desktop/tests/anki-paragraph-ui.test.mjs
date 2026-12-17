/**
 * Suta 段落制卡：入口上下文透传、只读段落展示、源行顺序与四种界面语言键。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { useWordDetailPopup } from '../src/renderer/composables/useWordDetailPopup.ts';
import { useAnki } from '../src/renderer/composables/useAnki.ts';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import zhTW from '../src/renderer/i18n/locales/zh-TW.ts';
import en from '../src/renderer/i18n/locales/en.ts';
import ja from '../src/renderer/i18n/locales/ja.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');

function readRendererSource(...segments) {
  return fs.readFileSync(path.join(RENDERER, ...segments), 'utf8').replace(/\r\n/g, '\n');
}

afterEach(() => {
  delete globalThis.fetch;
  delete globalThis.window;
});

test('段落分词词卡把当前 Suta 块带到 Anki target', async () => {
  globalThis.window = { okashi: {} };
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        term: '門',
        surface: '門',
        base: '門',
        previewGlosses: [],
        results: []
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  const cards = [];
  const popup = useWordDetailPopup({ onCreateCard: (target) => cards.push(target) });
  const event = { currentTarget: { getBoundingClientRect: () => ({ left: 10, bottom: 20 }) } };

  await popup.openWordPopup({ surface: '門', base: '門', reading: 'もん', pos: '名詞', lang: 'ja' }, event, {
    songId: 'song-1',
    lineTime: 12.5,
    blockId: 'b_current'
  });
  await popup.createCard();

  assert.deepEqual(cards, [
    {
      baseForm: '門',
      reading: 'もん',
      pronunciationSource: { language: 'ja', surface: '門' },
      songId: 'song-1',
      hitTime: 12.5,
      paragraphBlockId: 'b_current',
      pos: '名詞'
    }
  ]);
});

test('useAnki 的 toPlain payload 原样透传所选段落快照', async () => {
  let requestBody = null;
  globalThis.fetch = async (_input, init) => {
    requestBody = JSON.parse(String(init?.body ?? '{}'));
    return new Response(JSON.stringify({ status: 'added', message: 'ok', noteId: 1 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  const anki = useAnki();

  const result = await anki.submitCard({
    baseForm: '門',
    reading: 'もん',
    songId: 'song-1',
    selectedLines: [{ time: 10, rawText: '門', tokens: [{ surface: '門', base: '門', reading: 'もん' }] }],
    paragraphDraft: {
      blockId: 'b_current',
      text: '門',
      translation: '整段意思'
    },
    deckName: 'Deck',
    noteType: 'Model',
    ankiConnectUrl: 'http://127.0.0.1:8765',
    audioFilePath: '',
    audioStartSec: 10,
    audioEndSec: 12,
    songVolumeGain: 0.5
  });

  assert.equal(result.status, 'added');
  assert.deepEqual(requestBody.paragraphDraft, {
    blockId: 'b_current',
    text: '門',
    translation: '整段意思'
  });
  assert.equal('lang' in requestBody, false);
  assert.equal('lang' in requestBody.paragraphDraft, false);
});

test('弹窗接线：按目标曲目取语法、当前来源块优先、只读展示段落并提交源行快照', () => {
  const dialog = readRendererSource('components', 'anki', 'AnkiCardDialog.vue');
  const overlay = readRendererSource('components', 'NowPlayingOverlay.vue');
  const panel = readRendererSource('components', 'TokenizationPanel.vue');
  const app = readRendererSource('App.vue');

  assert.match(dialog, /useGrammarSidecar\(\{\s*songId: songIdRef,\s*disabled: grammarDisabled\s*\}\)/);
  assert.match(dialog, /result: grammarResult/);
  assert.match(dialog, /buildAnkiParagraphCandidates\(\{[\s\S]*?hitTime: props\.hitTime/);
  assert.match(dialog, /preferredBlockId: props\.paragraphBlockId/);
  assert.match(dialog, /convertSimplifiedContent: shouldConvertSimplifiedContent\.value/);
  assert.match(dialog, /<Select[\s\S]*?paragraphCandidates\.length > 1/);
  assert.match(dialog, /data-anki-paragraph-preview/);
  assert.match(dialog, /selectedParagraphCandidate\?\.text/);
  assert.match(dialog, /selectedParagraphCandidate\?\.meaning/);
  const paragraphPreview = dialog.slice(
    dialog.indexOf('data-anki-paragraph-preview'),
    dialog.indexOf('<!-- Lyric list (line mode) -->')
  );
  assert.doesNotMatch(paragraphPreview, /<textarea/);
  assert.doesNotMatch(dialog, /v-model="paragraphText"/);
  assert.doesNotMatch(dialog, /v-model="paragraphMeaning"/);
  assert.match(dialog, /const submittedLines = paragraphCandidate \? paragraphCandidate\.lines : sorted/);
  assert.match(
    dialog,
    /blockId: paragraphCandidate\.blockId,\s*text: paragraphCandidate\.text,\s*translation: paragraphCandidate\.meaning/
  );
  assert.match(dialog, /selectedLines: submittedLines,[\s\S]*?paragraphDraft/);
  assert.match(dialog, /function handleSubmit\(\)[\s\S]*?const range = selectedAudioRange\.value/);
  assert.match(dialog, /previous\[1\] !== songId/);
  assert.match(dialog, /resetParagraphState\(\)/);
  assert.match(dialog, /generation !== lyricsRequestGeneration/);

  assert.match(overlay, /:paragraph-block-id="activeGrammarDetail\?\.block\.block\.blockId \?\? null"/);
  assert.match(
    panel,
    /props\.openWordPopup\(token, event, \{[\s\S]*?lineTime: line\.time,[\s\S]*?blockId: props\.paragraphBlockId/
  );
  assert.match(app, /:paragraph-block-id="currentAnkiTarget\.paragraphBlockId"/);
});

test('四种界面语言均补齐段落制卡文案', () => {
  const required = [
    'paragraphSelectLabel',
    'paragraphOption',
    'paragraphOverlapHint',
    'useParagraph',
    'backToLines',
    'paragraphOriginalLabel',
    'paragraphMeaningLabel'
  ];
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
  }
});
