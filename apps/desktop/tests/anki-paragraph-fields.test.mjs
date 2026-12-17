/**
 * Main 段落快照字段组装：源行保留注音高亮、整段意思安全转义、不一致快照清掉陈旧 token、追加槽位。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  appendToExistingNoteByProfile,
  buildFields,
  getBuiltinProfiles
} from '../src/main/services/ankiProfileService.ts';

afterEach(() => {
  delete globalThis.fetch;
});

const FIVE_MDLD = getBuiltinProfiles()[0];

function sourceLines() {
  return [
    {
      time: 39.66,
      rawText: '私は',
      tokens: [
        { surface: '私', base: '私', reading: 'ワタシ' },
        { surface: 'は', base: 'は' }
      ]
    },
    {
      time: 45.73,
      rawText: '猫が好きだ。',
      tokens: [
        { surface: '猫', base: '猫', reading: 'ネコ' },
        { surface: 'が', base: 'が' },
        { surface: '好き', base: '好き', reading: 'スキ' },
        { surface: 'だ', base: 'だ' },
        { surface: '。', base: '。' }
      ]
    }
  ];
}

function paragraphData(overrides = {}) {
  return {
    baseForm: '猫',
    reading: 'ねこ',
    selectedLines: sourceLines(),
    paragraphDraft: {
      blockId: 'b_03',
      text: '私は猫が好きだ。',
      translation: '<b>整段意思</b>'
    },
    templateCapabilities: { stripsHtmlTextWhitespace: true },
    ...overrides
  };
}

function eggrollsFields() {
  const fields = ['VocabKanji', 'VocabPoS', 'VocabFurigana', 'VocabDefSC'];
  for (const slot of [1, 2, 3, 4]) {
    fields.push(`SentKanji${slot}`, `SentFurigana${slot}`, `SentDefSC${slot}`, `SentAudio${slot}`);
  }
  fields.push('NoteID', 'Order', 'Alt1', 'Alt2');
  return fields;
}

test('选中段落：保留源 token 的注音与高亮，整段意思按纯文本转义', () => {
  const built = buildFields(FIVE_MDLD, paragraphData({ fieldNames: eggrollsFields() }));

  assert.equal(built.fields.SentKanji1, '私は猫が好きだ。');
  assert.match(built.fields.SentFurigana1, /私\[わたし\]は <b>猫\[ねこ\]<\/b>が 好き\[すき\]だ。/);
  assert.equal(built.fields.SentDefSC1, '&lt;b&gt;整段意思&lt;/b&gt;');
  assert.equal(built.warnings.includes('未在例句中找到目标词，已出卡但未高亮'), false);
});

test('不一致的段落原文快照：不按陈旧 token 推断注音或 HTML，仍然安全转义文字', () => {
  const built = buildFields(
    FIVE_MDLD,
    paragraphData({
      fieldNames: eggrollsFields(),
      paragraphDraft: {
        blockId: 'b_03',
        text: '猫 <script>alert(1)</script> 好き',
        translation: '用户 <b>整段意思</b>'
      }
    })
  );

  assert.equal(built.fields.SentKanji1, '猫&nbsp;<wbr>&lt;script&gt;alert(1)&lt;/script&gt;&nbsp;<wbr>好き');
  assert.equal(built.fields.SentFurigana1, built.fields.SentKanji1);
  assert.equal(built.fields.SentFurigana1.includes('[ねこ]'), false, '改文后不得沿用旧 token 的注音');
  assert.equal(built.fields.SentKanji1.includes('<script>'), false, '用户文字不得被当成 HTML');
  assert.equal(built.fields.SentDefSC1, '用户&nbsp;<wbr>&lt;b&gt;整段意思&lt;/b&gt;');
});

test('段落文本快照中的 CRLF / CR / LF 在 5mdld 空白清洗下保留为可见换行', () => {
  const built = buildFields(
    FIVE_MDLD,
    paragraphData({
      fieldNames: eggrollsFields(),
      paragraphDraft: {
        blockId: 'b_03',
        text: 'User line\r\nwith <b>tag</b>\rthird\n第四行',
        translation: 'First <b>meaning</b>\r\nSecond line\rThird line\nFourth line'
      }
    })
  );

  const expectedSentence = 'User&nbsp;<wbr>line<br>with&nbsp;<wbr>&lt;b&gt;tag&lt;/b&gt;<br>third<br>第四行';
  assert.equal(built.fields.SentKanji1, expectedSentence);
  assert.equal(built.fields.SentFurigana1, expectedSentence);
  assert.equal(
    built.fields.SentDefSC1,
    'First&nbsp;<wbr>&lt;b&gt;meaning&lt;/b&gt;<br>Second&nbsp;<wbr>line<br>Third&nbsp;<wbr>line<br>Fourth&nbsp;<wbr>line'
  );
  for (const value of [built.fields.SentKanji1, built.fields.SentFurigana1, built.fields.SentDefSC1]) {
    assert.doesNotMatch(value, /[\r\n]/);
    assert.match(value, /<br>/);
  }
});

test('rendered sentence 值也按行拆分后输出 <br>，并保留每行的安全高亮', () => {
  const generic = {
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'generic-multiline',
    displayName: 'Generic multiline',
    match: { modelName: '^Generic$', requiredFields: ['Word', 'Sentence'] },
    defaultDeck: 'Generic',
    roles: {
      word: { field: 'Word' },
      sentence: { field: 'Sentence' },
      sentenceTranslation: { field: 'Translation' }
    },
    highlight: { target: 'sentence', syntax: 'plain', wrap: 'b', allOccurrences: true },
    duplicate: { policy: 'allow' }
  };
  const built = buildFields(generic, {
    baseForm: '猫',
    reading: 'ねこ',
    selectedLines: sourceLines(),
    paragraphDraft: {
      blockId: 'b_03',
      text: 'First 猫\r\nSecond 猫',
      translation: 'One\r\nTwo\rThree\nFour'
    },
    templateCapabilities: { stripsHtmlTextWhitespace: true },
    fieldNames: ['Word', 'Sentence', 'Translation']
  });

  assert.equal(built.fields.Sentence, 'First&nbsp;<wbr><b>猫</b><br>Second&nbsp;<wbr><b>猫</b>');
  assert.equal(built.fields.Translation, 'One<br>Two<br>Three<br>Four');
});

test('与源行不一致的段落快照仍做安全词组高亮，但不会把标签当 HTML 解释', () => {
  const generic = {
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'generic-paragraph',
    displayName: 'Generic paragraph',
    match: { modelName: '^Generic$', requiredFields: ['Word', 'Sentence'] },
    defaultDeck: 'Generic',
    roles: {
      word: { field: 'Word' },
      sentence: { field: 'Sentence' },
      sentenceTranslation: { field: 'Translation' }
    },
    highlight: { target: 'sentence', syntax: 'plain', wrap: 'b', allOccurrences: true },
    duplicate: { policy: 'allow' }
  };
  const built = buildFields(generic, {
    baseForm: '猫',
    reading: 'ねこ',
    selectedLines: sourceLines(),
    paragraphDraft: {
      blockId: 'b_03',
      text: '<i>猫</i> と <b>犬</b>',
      translation: '<i>整段</i>'
    },
    fieldNames: ['Word', 'Sentence', 'Translation']
  });

  assert.equal(built.fields.Sentence, '&lt;i&gt;<b>猫</b>&lt;/i&gt; と &lt;b&gt;犬&lt;/b&gt;');
  assert.equal(built.fields.Translation, '&lt;i&gt;整段&lt;/i&gt;');
});

test('追加策略目标槽使用段落快照组装四字段，并保留目标词注音与高亮', async () => {
  const calls = [];
  const existingFields = {};
  for (const field of eggrollsFields()) {
    existingFields[field] = { value: '' };
  }
  existingFields.SentKanji1 = { value: '旧例句' };
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(String(init?.body ?? '{}'));
    calls.push(request);
    if (request.action === 'notesInfo') {
      return {
        ok: true,
        json: async () => ({
          result: [{ noteId: 55, modelName: 'eggrolls', fields: existingFields }],
          error: null
        })
      };
    }
    if (request.action === 'updateNoteFields') {
      return { ok: true, json: async () => ({ result: null, error: null }) };
    }
    throw new Error(`unexpected AnkiConnect action: ${request.action}`);
  };

  await appendToExistingNoteByProfile('http://anki-paragraph-test', 55, FIVE_MDLD, {
    ...paragraphData(),
    paragraphDraft: {
      blockId: 'b_03',
      text: '私は猫が好きだ。',
      translation: '最后的 <b>意思</b>'
    }
  });

  const update = calls.find((call) => call.action === 'updateNoteFields');
  assert.ok(update);
  const fields = update.params.note.fields;
  assert.equal(fields.SentKanji2, '私は猫が好きだ。');
  assert.match(fields.SentFurigana2, /私\[わたし\]は <b>猫\[ねこ\]<\/b>が 好き\[すき\]だ。/);
  assert.equal(fields.SentDefSC2, '最后的&nbsp;<wbr>&lt;b&gt;意思&lt;/b&gt;');
  assert.equal('SentKanji1' in fields, false, '追加不得改写已有槽位');
  assert.equal('SentKanji3' in fields, false, '只写目标空槽');
});
