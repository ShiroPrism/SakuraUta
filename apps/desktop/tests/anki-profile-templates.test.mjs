/**
 * 自定义字段模板：纯校验/渲染、5mdld 复制等价、槽位写入、重复策略与控制器 CRUD。
 *
 * 环境无关：只 stub `fetch` / `localStorage`，不触真实 Anki。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';

import {
  materializeProfileTemplates,
  renderAnkiTemplate,
  validateAnkiProfile,
  validateAnkiTemplate
} from '../src/shared/types/ankiProfile.ts';
import { buildFields, getBuiltinProfiles, pickSlotFields } from '../src/main/services/ankiProfileService.ts';
import { draftProfileFromModel, useAnkiProfileSettings } from '../src/renderer/composables/useAnkiProfileSettings.ts';

const EGGROLLS_FIELDS = [
  'NoteID',
  'VocabKanji',
  'VocabPitch',
  'VocabPoS',
  'VocabFurigana',
  'VocabDefSC',
  'VocabDefTC',
  'VocabPlus',
  'VocabAudio',
  ...[1, 2, 3, 4].flatMap((slot) => [
    `SentType${slot}`,
    `SentKanji${slot}`,
    `SentFurigana${slot}`,
    `SentDefSC${slot}`,
    `SentDefTC${slot}`,
    `SentAudio${slot}`
  ]),
  'Order',
  'Alt1',
  'Alt2'
];

const GENERIC_FIELDS = ['Word', 'WordReading', 'Sentence', 'SentenceReading', 'Translation', 'SentenceAudio'];

const SENTENCE_TOKENS = [
  { surface: '私', base: '私', reading: 'ワタシ' },
  { surface: 'は', base: 'は' },
  { surface: '茄子', base: '茄子', reading: 'ナス' },
  { surface: 'が', base: 'が' },
  { surface: '好き', base: '好き', reading: 'スキ' },
  { surface: 'だ', base: 'だ' },
  { surface: '。', base: '。' }
];

function genericProfile(overrides = {}) {
  return {
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'generic-single',
    displayName: 'Generic single-slot',
    match: { modelName: '^Generic$', requiredFields: ['Word', 'Sentence'] },
    defaultDeck: 'Generic',
    roles: {
      word: { field: 'Word' },
      wordReading: { field: 'WordReading' },
      sentence: { field: 'Sentence' },
      sentenceReading: { field: 'SentenceReading' },
      sentenceTranslation: { field: 'Translation' },
      sentenceAudio: { field: 'SentenceAudio' }
    },
    highlight: { target: 'sentence', syntax: 'bold', wrap: 'b', allOccurrences: true },
    append: { slots: 1, preferEmpty: true },
    duplicate: { policy: 'skip' },
    tags: { fixed: ['okashi'] },
    ...overrides
  };
}

function fieldData(overrides = {}) {
  return {
    baseForm: '茄子',
    reading: 'なす',
    selectedLines: [
      {
        time: 1,
        rawText: '私は 茄子が好きだ。',
        translationText: '我喜欢茄子',
        tokens: SENTENCE_TOKENS
      }
    ],
    audioFilename: 'okashi_x.mp3',
    ...overrides
  };
}

afterEach(() => {
  delete globalThis.fetch;
  delete globalThis.localStorage;
});

test('模板校验：合法标记 / 未知标记 / 双花括号 / 未闭合', () => {
  assert.deepEqual(validateAnkiTemplate('{word}：{sentenceFurigana} / {audio}'), []);
  assert.match(validateAnkiTemplate('{word2}')[0], /未知标记/);
  assert.match(validateAnkiTemplate('{{word}}')[0], /花括号/);
  assert.match(validateAnkiTemplate('{word')[0], /花括号/);
  assert.match(validateAnkiTemplate('{word}}')[0], /花括号/);
});

test('profile 契约：templates 必须是字段→字符串；未知标记拒绝', () => {
  assert.equal(validateAnkiProfile(genericProfile({ templates: { Word: '{word}' } })).ok, true);
  assert.equal(validateAnkiProfile(genericProfile({ templates: { Word: '{nope}' } })).ok, false);
  assert.equal(validateAnkiProfile(genericProfile({ templates: { Word: 42 } })).ok, false);
  assert.equal(validateAnkiProfile(genericProfile({ templates: [] })).ok, false);
});

test('模板渲染：多标记 / 重复标记 / 空值 / 字面文本', () => {
  assert.equal(renderAnkiTemplate('{word}（{reading}）', { word: '茄子', reading: 'なす' }), '茄子（なす）');
  assert.equal(renderAnkiTemplate('{word}-{word}', { word: 'x' }), 'x-x');
  assert.equal(renderAnkiTemplate('[{audio}][{source}]', {}), '[][]');
  assert.equal(renderAnkiTemplate('固定文本', {}), '固定文本');
});

test('物化 5mdld：角色字段得到等价模板，内置对象不被修改', () => {
  const builtin = getBuiltinProfiles()[0];
  const copy = materializeProfileTemplates(builtin);

  assert.equal(builtin.templates, undefined);
  assert.equal(copy.templates.VocabKanji, '{word}');
  assert.equal(copy.templates.VocabFurigana, '{reading}');
  assert.equal(copy.templates.SentKanji1, '{sentence}');
  assert.equal(copy.templates.SentFurigana1, '{sentenceFurigana}');
  assert.equal(copy.templates.SentDefSC1, '{translation}');
  assert.equal(copy.templates.SentAudio1, '{audio}');
});

test('复制 5mdld 后逐字段等价（NoteID 时间戳除外）', () => {
  const builtin = getBuiltinProfiles()[0];
  const copy = materializeProfileTemplates(builtin);
  const data = fieldData({ fieldNames: EGGROLLS_FIELDS });

  const before = buildFields(builtin, data);
  const after = buildFields(copy, data);
  delete before.fields.NoteID;
  delete after.fields.NoteID;

  assert.deepEqual(after.fields, before.fields);
  assert.deepEqual(after.warnings, before.warnings);
});

test('自定义 5mdld：英文译文与复制后改写模板都走同一空格保护，标签属性不变', () => {
  const builtin = getBuiltinProfiles()[0];
  const copy = materializeProfileTemplates(builtin);
  const translationText = 'Strum it loud with a fuzz of light';
  const encoded =
    'Strum&nbsp;<wbr>it&nbsp;<wbr>loud&nbsp;<wbr>with&nbsp;<wbr>a&nbsp;<wbr>fuzz&nbsp;<wbr>of&nbsp;<wbr>light';
  const data = fieldData({
    fieldNames: EGGROLLS_FIELDS,
    templateCapabilities: { stripsHtmlTextWhitespace: true },
    selectedLines: [
      {
        time: 39.66,
        rawText: 'かき鳴らせ 光のファズで',
        translationText,
        tokens: [
          { surface: 'かき鳴らせ', base: 'かき鳴らせ', reading: 'カキナラセ' },
          { surface: '光', base: '光', reading: 'ヒカリ' },
          { surface: 'の', base: 'の' },
          { surface: 'ファズ', base: 'ファズ' },
          { surface: 'で', base: 'で' }
        ]
      }
    ]
  });

  const builtinFields = buildFields(builtin, data);
  const copiedFields = buildFields(copy, data);
  delete builtinFields.fields.NoteID;
  delete copiedFields.fields.NoteID;

  assert.deepEqual(copiedFields.fields, builtinFields.fields);
  assert.equal(copiedFields.fields.SentDefSC1, encoded);

  copy.templates.SentDefSC1 = '<span class="meaning note" title="keep this gap">Meaning: {translation}</span>';
  const customized = buildFields(copy, data);
  assert.equal(
    customized.fields.SentDefSC1,
    `<span class="meaning note" title="keep this gap">Meaning: ${encoded}</span>`
  );
});

test('通用 bold profile 复制等价：读法字段不会被额外加高亮', () => {
  const profile = genericProfile();
  const copy = materializeProfileTemplates(profile);
  const data = fieldData({ fieldNames: GENERIC_FIELDS });

  assert.equal(copy.templates.Sentence, '{sentenceFurigana}');
  assert.equal(copy.templates.SentenceReading, '{sentence}');
  assert.deepEqual(buildFields(copy, data).fields, buildFields(profile, data).fields);
});

test('模板优先：组合字段、译文前缀、来源与标签', () => {
  const profile = genericProfile({
    highlight: { target: 'sentenceReading', syntax: 'anki-furigana', wrap: 'b' },
    templates: {
      Word: '{word}（{reading}）',
      Sentence: '{sentence}',
      SentenceReading: '{sentenceFurigana}',
      Translation: '译：{translation}',
      SentenceAudio: '{audio}',
      Source: '{source} / {tags}'
    }
  });

  const built = buildFields(profile, fieldData({ sourceTitle: 'COLORS', fieldNames: [...GENERIC_FIELDS, 'Source'] }));

  assert.equal(built.fields.Word, '茄子（なす）');
  assert.equal(built.fields.Sentence, '私は 茄子が好きだ。');
  assert.match(built.fields.SentenceReading, /<b>茄子\[なす\]<\/b>/);
  assert.equal(built.fields.Translation, '译：我喜欢茄子');
  assert.equal(built.fields.SentenceAudio, '[sound:okashi_x.mp3]');
  assert.equal(built.fields.Source, 'COLORS / okashi');
  assert.deepEqual(built.warnings, []);
});

test('槽位：只写目标槽；非槽模板字段只在新建写，追加不碰', () => {
  const profile = materializeProfileTemplates(getBuiltinProfiles()[0]);
  profile.templates.VocabPlus = '{pos}';
  const data = fieldData({
    pos: '名詞',
    fieldNames: EGGROLLS_FIELDS,
    slotIndex: 2
  });

  const built = buildFields(profile, data);

  assert.equal(built.fields.SentKanji1, '');
  assert.equal(built.fields.SentKanji2, '');
  assert.equal(built.fields.SentKanji3, '私は 茄子が好きだ。');
  assert.match(built.fields.SentFurigana3, /<b>茄子\[なす\]<\/b>/);
  assert.equal(built.fields.SentDefSC3, '我喜欢茄子');
  assert.equal(built.fields.SentAudio3, '[sound:okashi_x.mp3]');
  assert.equal(built.fields.VocabPlus, '名詞');

  const slotFields = pickSlotFields(profile, built.fields, 2);
  assert.deepEqual(Object.keys(slotFields).sort(), ['SentAudio3', 'SentDefSC3', 'SentFurigana3', 'SentKanji3']);
});

test('模板为空串时写空，不回退角色默认', () => {
  const profile = genericProfile({ templates: { Word: '' } });
  const built = buildFields(profile, fieldData({ fieldNames: GENERIC_FIELDS }));
  assert.equal(built.fields.Word, '');
});

test('模板字段不在实时模型中被过滤，不写未知字段', () => {
  const profile = genericProfile({ templates: { Ghost: '{word}' } });
  const built = buildFields(profile, fieldData({ fieldNames: GENERIC_FIELDS }));
  assert.equal('Ghost' in built.fields, false);
});

test('纯文本模板不误报未命中；显式注音模板仍给警告', () => {
  const plain = genericProfile({
    roles: {
      word: { field: 'Word' },
      sentence: { field: 'Sentence' }
    },
    templates: { Sentence: '{sentence}' }
  });
  const plainBuilt = buildFields(
    plain,
    fieldData({
      baseForm: '存在しない',
      fieldNames: ['Word', 'Sentence']
    })
  );
  assert.deepEqual(plainBuilt.warnings, []);

  const reading = genericProfile({
    highlight: { target: 'sentenceReading', syntax: 'anki-furigana', wrap: 'b' },
    templates: {
      Sentence: '{sentence}',
      SentenceReading: '{sentenceFurigana}'
    }
  });
  const readingBuilt = buildFields(
    reading,
    fieldData({
      baseForm: '存在しない',
      fieldNames: GENERIC_FIELDS
    })
  );
  assert.deepEqual(readingBuilt.warnings, ['未在例句中找到目标词，已出卡但未高亮']);
});

test('通用草稿物化模板：bold 写进 sentence 时用 {sentenceFurigana}', () => {
  const profile = draftProfileFromModel('Okashi', ['Word', 'Reading', 'Sentences', 'Audio'], 'TestDeck');
  assert.equal(profile.templates.Word, '{word}');
  assert.equal(profile.templates.Reading, '{reading}');
  assert.equal(profile.templates.Sentences, '{sentenceFurigana}');
  assert.equal(profile.templates.Audio, '{audio}');
});

test('控制器：复制内置映射、真实字段表、逐字段模板与比对字段只改自定义副本', async () => {
  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {}
  };
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ ok: true, warnings: [], unresolvedRoles: [], resolvedFields: {} })
  });

  const builtin = getBuiltinProfiles()[0];
  const noteType = 'eggrolls-JLPT10k-v3.5';
  const controller = useAnkiProfileSettings({
    connectUrl: ref('http://127.0.0.1:8765'),
    deckName: ref(''),
    noteType: ref(noteType),
    persist: () => {}
  });
  controller.catalog = {
    decks: ['Deck'],
    models: [{ name: noteType, fieldNames: EGGROLLS_FIELDS }]
  };

  controller.builtinProfiles = [builtin];
  controller.activeProfileId = builtin.id;
  assert.equal(controller.activeProfile?.id, builtin.id);

  assert.equal(controller.copyActiveToCustom(), true);
  assert.equal(controller.activeProfileId, 'custom');
  assert.equal(controller.customProfile?.templates.VocabKanji, '{word}');
  assert.equal(builtin.templates, undefined);
  assert.equal(controller.copyActiveToCustom(), false);

  controller.setDuplicatePolicy('append');
  assert.equal(controller.customProfile?.duplicate?.policy, 'append');
  assert.equal(controller.customProfile?.append?.slots, 4);

  // 字段表来自实时模型的全部字段，而不是固定角色列表。
  assert.equal(controller.fieldRows.length, EGGROLLS_FIELDS.length);
  const wordRow = controller.fieldRows.find((row) => row.field === 'VocabKanji');
  assert.deepEqual(
    { role: wordRow?.role, slotCount: wordRow?.slotCount, defaultTemplate: wordRow?.defaultTemplate },
    { role: 'word', slotCount: 1, defaultTemplate: '{word}' }
  );
  const sentenceRow = controller.fieldRows.find((row) => row.field === 'SentKanji1');
  assert.deepEqual(
    {
      role: sentenceRow?.role,
      slotIndex: sentenceRow?.slotIndex,
      slotCount: sentenceRow?.slotCount,
      defaultTemplate: sentenceRow?.defaultTemplate
    },
    { role: 'sentence', slotIndex: 0, slotCount: 4, defaultTemplate: '{sentence}' }
  );
  assert.equal(controller.fieldRows.find((row) => row.field === 'NoteID')?.isExtra, true);
  assert.equal(controller.fieldRows.find((row) => row.field === 'NoteID')?.extraKind, 'timestamp');
  assert.equal(controller.fieldRows.find((row) => row.field === 'VocabPoS')?.extraKind, 'pos');
  assert.equal(controller.fieldRows.find((row) => row.field === 'VocabDefSC')?.extraKind, 'definition');
  assert.equal(controller.fieldRows.find((row) => row.field === 'Alt1')?.role, null);

  // 逐字段模板：只改目标槽，其他槽保持原模板。
  controller.updateFieldTemplate('SentKanji1', '[{source}] {sentence}');
  assert.equal(controller.customProfile?.templates['SentKanji1'], '[{source}] {sentence}');
  assert.equal(controller.customProfile?.templates['SentKanji4'], '{sentence}');
  assert.equal(controller.customProfile?.templates['SentFurigana1'], '{sentenceFurigana}');

  // 非角色字段可直接填写模板；清空后不写入。
  controller.updateFieldTemplate('Alt1', '{source}');
  assert.equal(controller.fieldRows.find((row) => row.field === 'Alt1')?.template, '{source}');
  controller.updateFieldTemplate('Alt1', '');
  assert.equal(controller.fieldRows.find((row) => row.field === 'Alt1')?.template, '');

  // 同词比对字段可单独选择；清空后回退到 word 角色。
  controller.setDuplicateMatchField('SentDefSC1');
  assert.equal(controller.customProfile?.duplicate?.matchField, 'SentDefSC1');
  assert.equal(controller.duplicateMatchField, 'SentDefSC1');
  controller.setDuplicateMatchField('');
  assert.equal(controller.customProfile?.duplicate?.matchField, undefined);
  assert.equal(controller.duplicateMatchField, 'VocabKanji');
});
