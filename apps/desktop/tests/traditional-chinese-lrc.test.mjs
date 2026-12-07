import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { computed } from 'vue';
import { isConvertibleLyricSource, isExternalLrcPath } from '../src/shared/types/lyrics.ts';
import {
  setConvertSimplifiedContentToTraditional,
  setUiLocale,
  shouldConvertSimplifiedContent
} from '../src/renderer/i18n/index.ts';
import { buildDisplayLyricLines, findDisplayLineTextAtOrBefore } from '../src/renderer/utils/lyricLines.ts';
import { buildParagraphTokenLines } from '../src/renderer/utils/paragraphTokenization.ts';
import {
  convertSimplifiedChinese,
  displayLrcTranslation,
  displayLrcTranslations
} from '../src/renderer/utils/traditionalChinese.ts';

test('offline conversion uses Taiwanese vocabulary', () => {
  assert.equal(convertSimplifiedChinese('计算机软件与网络'), '計算機軟體與網路');
});

test('external LRC and positive Simplified Chinese evidence are both required', () => {
  assert.equal(isExternalLrcPath('C:\\test\\song.LRC'), true);
  for (const path of ['song.suta', 'song.ass', 'song.srt', null]) {
    assert.equal(isExternalLrcPath(path), false);
  }
  for (const text of [
    '這是原有的繁體譯文',
    '視頻中出現「简」',
    'An English translation',
    '国会で会う',
    '国会図書館',
    '世界',
    '将来有望',
    '与党',
    '歴史資料',
    '我记住了君の声',
    '우리는 기억해',
    undefined
  ]) {
    assert.equal(displayLrcTranslation(text, true, true), text);
  }
  assert.equal(displayLrcTranslation('这句是「国会図書館」', true, true), '這句是「国会図書館」');
  assert.equal(displayLrcTranslation('这句说明「君の声」', true, true), '這句說明「君の声」');
  assert.equal(displayLrcTranslation('那个小小的约定', true, true), '那個小小的約定');
  assert.equal(displayLrcTranslation('请相信明天会更好', true, true), '請相信明天會更好');
  assert.equal(displayLrcTranslation('樱花飘落', true, true), '櫻花飄落');
  assert.equal(displayLrcTranslation('蓝天白云', true, true), '藍天白雲');
  assert.equal(displayLrcTranslation('拥抱你', true, true), '擁抱你');
  assert.equal(displayLrcTranslation('这是我们的记忆', undefined, true), '这是我们的记忆');
  assert.equal(displayLrcTranslation('这是我们的记忆', true, false), '这是我们的记忆');
});

test('isConvertibleLyricSource covers .lrc, .suta, and online songs while excluding subtitles', () => {
  assert.equal(isConvertibleLyricSource('local-file', 'C:\\test\\song.LRC'), true);
  assert.equal(isConvertibleLyricSource('local-file', 'C:\\test\\song.suta'), true);
  assert.equal(isConvertibleLyricSource('online', 'remote:netease:12345'), true);
  assert.equal(isConvertibleLyricSource('local-file', 'C:\\test\\video.ass'), false);
  assert.equal(isConvertibleLyricSource('local-file', 'C:\\test\\video.srt'), false);
  assert.equal(isConvertibleLyricSource('local-file', null), false);
});

test('displayLrcTranslations uses song-level context without converting Japanese or Traditional lines', () => {
  const input = [
    '请相信明天会更好',
    '樱花飘落',
    '会更好',
    '国会図書館',
    '这是「国会図書館」',
    '這是原有的繁體譯文',
    undefined
  ];
  assert.deepEqual(displayLrcTranslations(input, true, true), [
    '請相信明天會更好',
    '櫻花飄落',
    '會更好',
    '国会図書館',
    '這是「国会図書館」',
    '這是原有的繁體譯文',
    undefined
  ]);
  assert.deepEqual(displayLrcTranslations(input, [true, true, false, true, true, true, true], true), [
    '請相信明天會更好',
    '櫻花飄落',
    '会更好',
    '国会図書館',
    '這是「国会図書館」',
    '這是原有的繁體譯文',
    undefined
  ]);
});

test('only the selected second LRC line is projected, without changing anchors or raw data', () => {
  const raw = Object.freeze([
    Object.freeze({ time: 1, rawText: '这一句是原文', romajiText: 'source', endTime: null, isExternalLrc: true }),
    Object.freeze({ time: 1, rawText: '这是我们的记忆', endTime: null, isExternalLrc: true }),
    Object.freeze({ time: 1, rawText: 'This is the third line', endTime: null, isExternalLrc: true }),
    Object.freeze({ time: 3, rawText: '次の行', endTime: null, isExternalLrc: true }),
    Object.freeze({ time: 3, rawText: '世界', endTime: null, isExternalLrc: true }),
    Object.freeze({ time: 3, rawText: '这是第三行，不是所选译文', endTime: null, isExternalLrc: true })
  ]);
  const snapshot = structuredClone(raw);
  const display = buildDisplayLyricLines(raw);
  const translations = computed(() =>
    display.map((line) =>
      displayLrcTranslation(line.translationText, line.isExternalLrc, shouldConvertSimplifiedContent.value)
    )
  );

  try {
    setUiLocale('zh-TW');
    assert.deepEqual(translations.value, ['这是我们的记忆', '世界']);
    setConvertSimplifiedContentToTraditional(true);
    assert.deepEqual(translations.value, ['這是我們的記憶', '世界']);
    setUiLocale('en');
    assert.deepEqual(translations.value, ['这是我们的记忆', '世界']);
    setUiLocale('zh-TW');
    assert.deepEqual(translations.value, ['這是我們的記憶', '世界']);
    assert.equal(findDisplayLineTextAtOrBefore(display, 2), '这一句是原文');
    assert.equal(display[0].romajiText, 'source');
    assert.equal(display[0].translationText, '这是我们的记忆');
    assert.deepEqual(raw, snapshot);
  } finally {
    setConvertSimplifiedContentToTraditional(false);
    setUiLocale('zh-CN');
  }
});

test('paragraph tokenization uses the same display-only LRC conversion', () => {
  const block = {
    blockId: 'b_001',
    lineIds: ['l_001'],
    sourceLines: [
      { lineId: 'l_001', sourceOrder: 1, time: 1, text: '君がくれた', segmentText: '君がくれた', active: true }
    ],
    phrases: [],
    notes: [],
    uncertainties: [],
    relations: [],
    labels: [],
    repetition: { sharedLineIds: [], otherBlockIds: [] },
    active: true
  };
  const entries = [
    {
      time: 1,
      timestampLabel: '00:01.00',
      rawText: '君がくれた',
      translationText: '那个小小的约定',
      tokens: []
    }
  ];

  assert.equal(
    buildParagraphTokenLines(block, entries, 'l_001', {
      isExternalLrc: true,
      convertSimplifiedContent: true
    })[0].translationText,
    '那個小小的約定'
  );
  assert.equal(buildParagraphTokenLines(block, entries, 'l_001')[0].translationText, '那个小小的约定');
  assert.equal(entries[0].translationText, '那个小小的约定');
  const paragraphView = readFileSync(
    new URL('../src/renderer/components/NowPlayingOverlay.vue', import.meta.url),
    'utf8'
  );
  assert.match(
    paragraphView,
    /buildParagraphTokenLines\([\s\S]*isExternalLrc:[\s\S]*shouldConvertSimplifiedContent\.value/
  );
});
