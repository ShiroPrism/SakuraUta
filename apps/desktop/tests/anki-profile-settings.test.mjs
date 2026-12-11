/**
 * 通用 profile 草稿 + 设置控制器：钉住字段别名推断、内置选项与选择行为。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';

import { getBuiltinProfiles } from '../src/main/services/ankiProfileService.ts';
import { draftProfileFromModel, useAnkiProfileSettings } from '../src/renderer/composables/useAnkiProfileSettings.ts';
import { setUiLocale } from '../src/renderer/i18n/index.ts';

setUiLocale('zh-CN');

afterEach(() => {
  delete globalThis.localStorage;
  delete globalThis.fetch;
});

function installLocalStorage() {
  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {}
  };
}

test('通用草稿：Okashi 单槽模型映射 Word/Reading/Sentences/Audio', () => {
  const profile = draftProfileFromModel('Okashi', ['Word', 'Reading', 'Sentences', 'Source', 'Audio'], 'TestDeck');

  assert.equal(profile.id, 'custom');
  assert.equal(profile.displayName, '自定义映射');
  assert.deepEqual(profile.roles.word, { field: 'Word' });
  assert.deepEqual(profile.roles.wordReading, { field: 'Reading' });
  assert.deepEqual(profile.roles.sentence, { field: 'Sentences' });
  assert.deepEqual(profile.roles.sentenceAudio, { field: 'Audio' });
  assert.equal(profile.roles.sentenceReading, undefined);
  assert.deepEqual(profile.highlight, { target: 'sentence', syntax: 'bold', wrap: 'b' });
  assert.deepEqual(profile.duplicate, { policy: 'skip' });
  assert.equal(profile.defaultDeck, 'TestDeck');
  assert.equal(profile.templates.Word, '{word}');
  assert.equal(profile.templates.Reading, '{reading}');
  assert.equal(profile.templates.Sentences, '{sentenceFurigana}');
  assert.equal(profile.templates.Audio, '{audio}');
});

test('通用草稿：Sent* 家族优先选 SentKanji 而不是 SentType', () => {
  const profile = draftProfileFromModel(
    'SentModel',
    [
      'NoteID',
      'VocabKanji',
      'VocabPitch',
      'VocabPoS',
      'VocabFurigana',
      'VocabDefSC',
      'SentType1',
      'SentKanji1',
      'SentFurigana1',
      'SentDefSC1',
      'SentAudio1'
    ],
    ''
  );

  assert.deepEqual(profile.roles.word, { field: 'VocabKanji' });
  assert.deepEqual(profile.roles.wordReading, { field: 'VocabFurigana' });
  assert.deepEqual(profile.roles.sentence, { field: 'SentKanji1' });
  assert.deepEqual(profile.roles.sentenceTranslation, { field: 'SentDefSC1' });
  assert.deepEqual(profile.roles.sentenceAudio, { field: 'SentAudio1' });
  assert.equal(profile.defaultDeck, undefined);
  assert.equal(profile.templates.VocabKanji, '{word}');
  assert.equal(profile.templates.VocabFurigana, '{reading}');
  assert.equal(profile.templates.SentKanji1, '{sentenceFurigana}');
});

test('通用草稿：没有可识别例句字段时仍给出合法 requiredFields', () => {
  const profile = draftProfileFromModel('BasicClone', ['Front', 'Back'], '');

  assert.deepEqual(profile.roles.word, { field: 'Front' });
  assert.deepEqual(profile.roles.sentence, { field: 'Back' });
  assert.deepEqual(profile.match?.requiredFields, ['Front', 'Back']);
  assert.equal(profile.templates.Front, '{word}');
  assert.equal(profile.templates.Back, '{sentenceFurigana}');
});

test('通用草稿不写 language：英语字段仍用 bold 高亮且不要求日语注音字段', () => {
  const profile = draftProfileFromModel(
    'English Sentence',
    ['Word', 'Sentence', 'Translation', 'SentenceAudio'],
    'English'
  );

  assert.equal(profile.language, undefined);
  assert.deepEqual(profile.roles.word, { field: 'Word' });
  assert.deepEqual(profile.roles.sentence, { field: 'Sentence' });
  assert.deepEqual(profile.roles.sentenceTranslation, { field: 'Translation' });
  assert.deepEqual(profile.roles.sentenceAudio, { field: 'SentenceAudio' });
  assert.equal(profile.roles.sentenceReading, undefined);
  assert.deepEqual(profile.highlight, { target: 'sentence', syntax: 'bold', wrap: 'b' });
});

test('控制器：profileOptions 列出全部内置 + 自定义，选择内置应用 defaultDeck / noteType', () => {
  installLocalStorage();
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ ok: true, warnings: [], unresolvedRoles: [], resolvedFields: {} })
  });

  const builtin = getBuiltinProfiles()[0];
  const secondBuiltin = {
    ...builtin,
    id: 'second-builtin',
    displayName: 'Second builtin',
    defaultDeck: 'SecondDeck'
  };
  const modelName = 'eggrolls-JLPT10k-v3.5';
  const deckName = ref('');
  const noteType = ref('');
  const controller = useAnkiProfileSettings({
    connectUrl: ref('http://127.0.0.1:8765'),
    deckName,
    noteType,
    persist: () => {}
  });

  controller.builtinProfiles = [builtin, secondBuiltin];
  controller.catalog = {
    decks: [builtin.defaultDeck, secondBuiltin.defaultDeck],
    models: [{ name: modelName, fieldNames: builtin.match.requiredFields }]
  };

  assert.deepEqual(
    controller.profileOptions.map((option) => option.label),
    [builtin.displayName, secondBuiltin.displayName, '自定义映射']
  );

  controller.selectProfile(builtin.id);
  assert.equal(controller.activeProfileId, builtin.id);
  assert.equal(controller.deckName, builtin.defaultDeck);
  assert.equal(controller.noteType, modelName);
});

test('控制器：切换模型命中内置则选中，不命中则生成无 language 的自定义草稿', async () => {
  installLocalStorage();
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ ok: true, warnings: [], unresolvedRoles: [], resolvedFields: {} })
  });

  const builtin = getBuiltinProfiles()[0];
  const builtinModel = 'eggrolls-JLPT10k-v3.5';
  const controller = useAnkiProfileSettings({
    connectUrl: ref('http://127.0.0.1:8765'),
    deckName: ref(''),
    noteType: ref(''),
    persist: () => {}
  });
  controller.builtinProfiles = [builtin];
  controller.catalog = {
    decks: [],
    models: [
      { name: builtinModel, fieldNames: builtin.match.requiredFields },
      { name: 'Basic English', fieldNames: ['Word', 'Sentence'] }
    ]
  };

  await controller.handleModelChange(builtinModel);
  assert.equal(controller.activeProfileId, builtin.id);

  await controller.handleModelChange('Basic English');
  assert.equal(controller.activeProfileId, 'custom');
  assert.equal(controller.customProfile?.language, undefined);
  assert.deepEqual(controller.customProfile?.highlight, {
    target: 'sentence',
    syntax: 'bold',
    wrap: 'b'
  });
});

test('控制器：连接状态区分未设置 / 未连接 / 已连接 / 连接中', () => {
  installLocalStorage();
  const connectUrl = ref('');
  const controller = useAnkiProfileSettings({
    connectUrl,
    deckName: ref(''),
    noteType: ref(''),
    persist: () => {}
  });

  assert.equal(controller.connectionState, 'unconfigured');

  connectUrl.value = 'http://127.0.0.1:8765';
  assert.equal(controller.connectionState, 'disconnected');

  controller.catalog = { decks: [], models: [] };
  assert.equal(controller.connectionState, 'connected');

  controller.isLoading = true;
  assert.equal(controller.connectionState, 'checking');
});

test('控制器：清空地址后刷新会丢掉旧目录，不把旧连接当成可用', async () => {
  installLocalStorage();
  globalThis.fetch = async () => ({ ok: true, json: async () => [] });

  const connectUrl = ref('');
  const controller = useAnkiProfileSettings({
    connectUrl,
    deckName: ref(''),
    noteType: ref(''),
    persist: () => {}
  });
  controller.catalog = { decks: ['Default'], models: [] };
  assert.equal(controller.connectionState, 'unconfigured');

  await controller.refresh();
  assert.equal(controller.catalog, null);
  assert.equal(controller.connectionState, 'unconfigured');
});
