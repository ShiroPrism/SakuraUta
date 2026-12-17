/**
 * 通用 profile 草稿 + 设置控制器：钉住字段别名推断、内置选项与选择行为。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';

import { getBuiltinProfiles } from '../src/main/services/ankiProfileService.ts';
import { draftProfileFromModel, useAnkiProfileSettings } from '../src/renderer/composables/useAnkiProfileSettings.ts';
import { setUiLocale } from '../src/renderer/i18n/index.ts';
import {
  ANKI_TEMPLATE_MARKERS,
  defaultTemplateForRole,
  isImageSlotAligned,
  materializeProfileTemplates,
  renderAnkiTemplate,
  validateAnkiTemplate
} from '../src/shared/types/ankiProfile.ts';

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

test('图片标记：{image} 可校验可渲染；image 角色默认模板只物化到显式映射字段', () => {
  assert.equal(ANKI_TEMPLATE_MARKERS.includes('image'), true);
  assert.deepEqual(validateAnkiTemplate('{translation}<br>{image}'), []);
  assert.equal(
    renderAnkiTemplate('{translation}<br>{image}', {
      translation: '我喜欢茄子',
      image: '<img src="still.jpg">'
    }),
    '我喜欢茄子<br><img src="still.jpg">'
  );
  assert.equal(renderAnkiTemplate('{unknown}', {}), '{unknown}');

  const builtin = getBuiltinProfiles()[0];
  const copied = materializeProfileTemplates(builtin);
  assert.equal(builtin.templates, undefined);
  assert.equal(copied.roles.image, undefined);
  assert.equal(Object.values(copied.templates).includes('{image}'), false);

  const withImage = { ...copied, roles: { ...copied.roles, image: { field: 'Alt1' } } };
  assert.equal(defaultTemplateForRole(withImage, 'image'), '{image}');
  assert.equal(materializeProfileTemplates(withImage).templates.Alt1, '{image}');
});

test('图片槽位对齐：单槽单字段或等长多槽数组才参与追加', () => {
  const makeProfile = (sentenceSlots, image) => ({
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'image-slots',
    displayName: 'Image slots',
    roles: {
      word: { field: 'Word' },
      sentence:
        sentenceSlots === 1
          ? { field: 'Sentence1' }
          : {
              fields: Array.from({ length: sentenceSlots }, (_, index) => `Sentence${index + 1}`)
            },
      ...(image ? { image } : {})
    }
  });

  assert.equal(isImageSlotAligned(makeProfile(1)), false);
  assert.equal(isImageSlotAligned(makeProfile(1, { field: 'Picture' })), true);
  assert.equal(isImageSlotAligned(makeProfile(4, { field: 'Picture' })), false);
  assert.equal(isImageSlotAligned(makeProfile(4, { fields: ['Picture1', 'Picture2', 'Picture3', 'Picture4'] })), true);
  assert.equal(isImageSlotAligned(makeProfile(4, { fields: ['Picture1', 'Picture2'] })), false);
});

test('控制器：显式映射 image 角色，不抢占其它角色或自动字段，也不覆盖既有模板', async () => {
  installLocalStorage();
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ ok: true, warnings: [], unresolvedRoles: [], resolvedFields: {} })
  });
  const modelName = 'ImageModel';
  const controller = useAnkiProfileSettings({
    connectUrl: ref('http://127.0.0.1:8765'),
    deckName: ref(''),
    noteType: ref(modelName),
    persist: () => {}
  });
  controller.catalog = {
    decks: [],
    models: [
      {
        name: modelName,
        fieldNames: ['Word', 'Sentence', 'Picture', 'SecondPicture', 'Alt1', 'NoteID', 'VocabPoS']
      }
    ]
  };
  await controller.handleModelChange(modelName);
  controller.customProfile = {
    ...controller.customProfile,
    extras: { timestampField: 'NoteID', posField: 'VocabPoS' }
  };
  controller.updateFieldTemplate('Alt1', '{source}');

  assert.equal(controller.fieldRows.find((row) => row.field === 'Picture')?.canMapAsImage, true);
  assert.equal(controller.fieldRows.find((row) => row.field === 'Word')?.canMapAsImage, false);
  assert.equal(controller.fieldRows.find((row) => row.field === 'NoteID')?.canMapAsImage, false);

  controller.setImageFieldRole('Picture', true);
  assert.deepEqual(controller.customProfile?.roles.image, { field: 'Picture' });
  assert.equal(controller.customProfile?.templates.Picture, '{image}');
  assert.equal(controller.fieldRows.find((row) => row.field === 'Picture')?.role, 'image');
  assert.equal(controller.imageSlotAligned, true);

  controller.setImageFieldRole('Word', true);
  controller.setImageFieldRole('NoteID', true);
  assert.deepEqual(controller.customProfile?.roles.word, { field: 'Word' });
  assert.deepEqual(controller.customProfile?.roles.image, { field: 'Picture' });

  controller.setImageFieldRole('Alt1', true);
  assert.equal(controller.customProfile?.templates.Alt1, '{source}');
  assert.deepEqual(controller.customProfile?.roles.image, { fields: ['Picture', 'Alt1'] });
  assert.equal(controller.imageSlotAligned, false);

  controller.setImageFieldRole('Alt1', false);
  assert.equal(controller.customProfile?.templates.Alt1, '{source}');
  assert.deepEqual(controller.customProfile?.roles.image, { field: 'Picture' });
  controller.setImageFieldRole('Picture', false);
  assert.equal(controller.customProfile?.roles.image, undefined);
  assert.equal(controller.customProfile?.templates.Picture, undefined);
});

test('复制 5mdld 后可在既有例句字段模板追加 {image}，不自动改动其它字段', () => {
  installLocalStorage();
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ ok: true, warnings: [], unresolvedRoles: [], resolvedFields: {} })
  });
  const builtin = getBuiltinProfiles()[0];
  const fields = [...builtin.match.requiredFields, 'SentKanji2', 'SentDefSC2', 'SentAudio2', 'NoteID', 'Alt1'];
  const controller = useAnkiProfileSettings({
    connectUrl: ref('http://127.0.0.1:8765'),
    deckName: ref(builtin.defaultDeck),
    noteType: ref('eggrolls-JLPT10k-v3.5'),
    persist: () => {}
  });
  controller.builtinProfiles = [builtin];
  controller.catalog = {
    decks: [builtin.defaultDeck],
    models: [{ name: 'eggrolls-JLPT10k-v3.5', fieldNames: fields }]
  };
  controller.activeProfileId = builtin.id;

  assert.equal(controller.copyActiveToCustom(), true);
  controller.updateFieldTemplate('SentDefSC1', '{translation}<br>{image}');

  assert.equal(controller.customProfile?.templates.SentDefSC1, '{translation}<br>{image}');
  assert.equal(controller.customProfile?.roles.image, undefined);
  assert.equal(controller.customProfile?.roles.sentenceTranslation.fields?.[0], 'SentDefSC1');
  assert.equal(builtin.templates, undefined);
  assert.equal(controller.fieldRows.find((row) => row.field === 'SentDefSC1')?.canMapAsImage, false);
});
