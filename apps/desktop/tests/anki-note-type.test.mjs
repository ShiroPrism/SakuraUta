/**
 * 5mdld 制卡：笔记类型发现 / SentFuriganaN 注音与高亮 / 追加槽位 / 警告（离线用例）。
 *
 * 环境无关：stub 掉 `global.fetch`（AnkiConnect 的 HTTP 面），不触真实 Anki、不切片音频。
 * 真实出卡（背面目标词变色）是**手动 E2E**，本次环境里 AnkiConnect 未运行 → 未执行（见任务目录）。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  addNewNote,
  appendToExistingNote,
  discoverEggrollsModel,
  findDuplicateNote,
  submitAnkiCard
} from '../src/main/services/ankiService.ts';

/** 5mdld 卡组的笔记类型家族名（真实名字带 `.N` 版本后缀）。 */
const MODEL_FAMILY = 'eggrolls-JLPT10k-v3';

const NO_MATCH_WARNING = '未在例句中找到目标词，已出卡但未高亮';
const NO_DEFINITION_WARNING = '新词未带释义（VocabDefSC 为空）';

/** 36 字段形状（与卡组一致；`omit` 用来构造字段不全的模型）。 */
function eggrollsFields({ omit = [] } = {}) {
  const fields = [
    'NoteID',
    'VocabKanji',
    'VocabPitch',
    'VocabPoS',
    'VocabFurigana',
    'VocabDefSC',
    'VocabDefTC',
    'VocabPlus',
    'VocabAudio'
  ];
  for (const slot of [1, 2, 3, 4]) {
    fields.push(
      `SentType${slot}`,
      `SentKanji${slot}`,
      `SentFurigana${slot}`,
      `SentDefSC${slot}`,
      `SentDefTC${slot}`,
      `SentAudio${slot}`
    );
  }
  fields.push('Order', 'Alt1', 'Alt2');
  return fields.filter((field) => !omit.includes(field));
}

function makeModel(modelName) {
  return { modelName, fieldNames: eggrollsFields() };
}

function payload(overrides = {}) {
  return {
    baseForm: '茄子',
    reading: 'なす',
    songId: 'song-1',
    selectedLines: [
      {
        time: 1,
        rawText: '麻婆茄子',
        translationText: '麻婆茄子',
        tokens: [
          { surface: '麻婆', base: '麻婆', reading: 'マーボー' },
          { surface: '茄子', base: '茄子', reading: 'ナス' }
        ]
      }
    ],
    deckName: 'TestDeck',
    noteType: '',
    ankiConnectUrl: 'http://anki-test',
    audioFilePath: '',
    audioStartSec: 1,
    audioEndSec: 2,
    songVolumeGain: 1,
    wordDefinition: '茄子的词典释义',
    ...overrides
  };
}

/**
 * AnkiConnect stub：按 action 分派，记录每一次调用。
 * `models` = `{ [modelName]: { fieldNames } }`。
 */
function stubAnkiConnect({ models = {}, handlers = {} } = {}) {
  const calls = [];
  const responses = {
    deckNames: () => ['Default'],
    modelNames: () => Object.keys(models),
    modelFieldNames: ({ modelName }) => models[modelName]?.fieldNames ?? [],
    modelTemplates: () => ({}),
    findNotes: () => [],
    notesInfo: () => [],
    addNote: () => 1001,
    updateNoteFields: () => null,
    storeMediaFile: ({ filename }) => filename,
    deleteMediaFile: () => null,
    ...handlers
  };

  globalThis.fetch = async (url, init) => {
    const request = JSON.parse(init.body);
    calls.push({ url, action: request.action, params: request.params ?? {} });
    const stub = responses[request.action];
    if (!stub) {
      throw new Error(`未预期的 AnkiConnect action: ${request.action}`);
    }
    return { ok: true, json: async () => ({ result: stub(request.params ?? {}), error: null }) };
  };

  return { calls, responses };
}

const actions = (calls) => calls.map((call) => call.action);

afterEach(() => {
  delete globalThis.fetch;
});

test('自动发现：同族里字段完整且版本号最高的模型胜出，且不调用 createModel', async () => {
  const { calls } = stubAnkiConnect({
    models: {
      [MODEL_FAMILY]: { fieldNames: eggrollsFields() },
      [`${MODEL_FAMILY}.3`]: { fieldNames: eggrollsFields() },
      [`${MODEL_FAMILY}.5`]: { fieldNames: eggrollsFields() },
      // 版本号更高但字段不全（缺 SentFurigana2）→ 不能选。
      [`${MODEL_FAMILY}.9`]: { fieldNames: eggrollsFields({ omit: ['SentFurigana2'] }) },
      Basic: { fieldNames: ['Front', 'Back'] }
    }
  });

  const model = await discoverEggrollsModel('http://anki-discover-a', '');

  assert.equal(model.modelName, `${MODEL_FAMILY}.5`);
  assert.deepEqual(model.fieldNames, eggrollsFields());
  assert.equal(actions(calls).includes('createModel'), false, '不得自建笔记类型');
});

test('自动发现：modelFieldNames 结果按 URL 缓存（同一 URL 不重复查询）', async () => {
  const { calls } = stubAnkiConnect({
    models: { [`${MODEL_FAMILY}.5`]: { fieldNames: eggrollsFields() } }
  });

  await discoverEggrollsModel('http://anki-discover-cache', '');
  await discoverEggrollsModel('http://anki-discover-cache', '');

  assert.equal(actions(calls).filter((action) => action === 'modelFieldNames').length, 1);
});

test('override 命中：使用用户填写的笔记类型（不做版本挑选）', async () => {
  stubAnkiConnect({
    models: {
      [`${MODEL_FAMILY}.3`]: { fieldNames: eggrollsFields() },
      [`${MODEL_FAMILY}.5`]: { fieldNames: eggrollsFields() }
    }
  });

  const model = await discoverEggrollsModel('http://anki-override-hit', `${MODEL_FAMILY}.3`);
  assert.equal(model.modelName, `${MODEL_FAMILY}.3`);
});

test('override 不存在：报可行动错误并列出候选，且不 createModel', async () => {
  const { calls } = stubAnkiConnect({
    models: { [`${MODEL_FAMILY}.5`]: { fieldNames: eggrollsFields() } }
  });

  await assert.rejects(
    () => discoverEggrollsModel('http://anki-override-miss', '不存在的模型'),
    (error) => {
      assert.match(error.message, /不存在的模型/);
      assert.match(error.message, /设置中选择内置模板或配置字段映射/);
      assert.match(error.message, /留空/);
      assert.match(error.message, new RegExp(`${MODEL_FAMILY}\\.5`));
      return true;
    }
  );
  assert.equal(actions(calls).includes('createModel'), false);
});

test('没有任何可识别的内置 profile：报可行动错误（提示设置页选择 / 配置映射），且不创建笔记类型', async () => {
  const { calls } = stubAnkiConnect({ models: { Basic: { fieldNames: ['Front', 'Back'] } } });

  await assert.rejects(
    () => discoverEggrollsModel('http://anki-no-model', ''),
    (error) => {
      assert.match(error.message, /未找到可识别的内置笔记类型/);
      assert.match(error.message, /设置中选择内置模板或配置字段映射/);
      assert.match(error.message, /Basic/);
      return true;
    }
  );
  assert.equal(actions(calls).includes('createModel'), false);
});

test('按字段形状发现内置 profile：模型名不同但字段完整仍可识别', async () => {
  stubAnkiConnect({
    models: { 'Author fork v9': { fieldNames: eggrollsFields() } }
  });

  const model = await discoverEggrollsModel('http://anki-field-shape', '');

  assert.equal(model.modelName, 'Author fork v9');
  assert.equal(model.profile.id, 'eggrolls-jlpt10k-v3');
});

test('新建笔记：SentKanji1 纯文本、SentFurigana1 带注音与目标词 <b>、VocabPoS 来自 token pos', async () => {
  let addedNote = null;
  stubAnkiConnect({ handlers: { addNote: ({ note }) => ((addedNote = note), 1001) } });

  const { warnings } = await addNewNote(
    'http://anki-add',
    payload({ pos: '名詞' }),
    'okashi_x.mp3',
    makeModel(`${MODEL_FAMILY}.5`)
  );

  assert.equal(addedNote.modelName, `${MODEL_FAMILY}.5`);
  assert.equal(addedNote.fields.VocabKanji, '茄子');
  assert.equal(addedNote.fields.VocabFurigana, 'なす');
  assert.equal(addedNote.fields.VocabPoS, '名詞');
  assert.equal(addedNote.fields.VocabDefSC, '茄子的词典释义');
  assert.equal(addedNote.fields.SentKanji1, '麻婆茄子');
  assert.equal(addedNote.fields.SentFurigana1, '麻婆[まーぼー] <b>茄子[なす]</b>');
  assert.equal(addedNote.fields.SentDefSC1, '麻婆茄子');
  assert.equal(addedNote.fields.SentAudio1, '[sound:okashi_x.mp3]');
  assert.deepEqual(addedNote.options, { allowDuplicate: true, duplicateScope: 'deck' });
  assert.deepEqual(warnings, []);
});

test('新建笔记 helper：释义为空时保留空字段并给出明确警告', async () => {
  let addedNote = null;
  stubAnkiConnect({ handlers: { addNote: ({ note }) => ((addedNote = note), 1001) } });

  const { warnings } = await addNewNote(
    'http://anki-add-no-definition',
    payload({ wordDefinition: '' }),
    'okashi_x.mp3',
    makeModel(`${MODEL_FAMILY}.5`)
  );

  assert.equal(addedNote.fields.VocabDefSC, '');
  assert.deepEqual(warnings, [NO_DEFINITION_WARNING]);
});

test('新建笔记：目标词不在例句里 → 仍然出卡，带「未高亮」警告', async () => {
  let addedNote = null;
  stubAnkiConnect({ handlers: { addNote: ({ note }) => ((addedNote = note), 1001) } });

  const { warnings } = await addNewNote(
    'http://anki-add-miss',
    payload({
      baseForm: 'トマト',
      wordDefinition: '番茄的词典释义',
      selectedLines: [
        { time: 1, rawText: '麻婆茄子', tokens: [{ surface: '麻婆茄子', base: '麻婆茄子', reading: 'マーボーナス' }] }
      ]
    }),
    'okashi_y.mp3',
    makeModel(`${MODEL_FAMILY}.5`)
  );

  assert.equal(addedNote.fields.SentFurigana1, '麻婆茄子[まーぼーなす]');
  assert.equal(addedNote.fields.SentKanji1, '麻婆茄子');
  assert.deepEqual(warnings, [NO_MATCH_WARNING]);
});

test('新建笔记：只发送模型真实存在的字段（不塞未知字段，避免 addNote 因字段名失败）', async () => {
  let addedNote = null;
  stubAnkiConnect({ handlers: { addNote: ({ note }) => ((addedNote = note), 1001) } });

  const fieldNames = eggrollsFields({ omit: ['NoteID', 'Alt1', 'Alt2'] });
  await addNewNote('http://anki-add-fields', payload(), 'okashi_z.mp3', { modelName: `${MODEL_FAMILY}.5`, fieldNames });

  for (const field of Object.keys(addedNote.fields)) {
    assert.equal(fieldNames.includes(field), true, `${field} 不在模型的字段里`);
  }
  assert.equal('NoteID' in addedNote.fields, false);
  assert.equal(addedNote.fields.SentFurigana1.includes(' <b>茄子[なす]</b>'), true);
});

test('追加：写第一个空槽的 SentKanjiN / SentFuriganaN / SentDefSCN / SentAudioN，已填槽位不变', async () => {
  let updated = null;
  stubAnkiConnect({
    handlers: {
      notesInfo: () => [
        {
          noteId: 42,
          fields: {
            SentKanji1: { value: '既存の例文' },
            SentFurigana1: { value: '既存[きそん]の例文' },
            SentKanji2: { value: '' }
          }
        }
      ],
      updateNoteFields: ({ note }) => ((updated = note), null)
    }
  });

  const warnings = await appendToExistingNote('http://anki-append', 42, payload(), 'okashi_a.mp3');

  assert.deepEqual(updated, {
    id: 42,
    fields: {
      SentKanji2: '麻婆茄子',
      SentFurigana2: '麻婆[まーぼー] <b>茄子[なす]</b>',
      SentDefSC2: '麻婆茄子',
      SentAudio2: '[sound:okashi_a.mp3]'
    }
  });
  assert.deepEqual(warnings, []);
});

test('追加：目标词未命中 → 仍追加，带「未高亮」警告', async () => {
  let updated = null;
  stubAnkiConnect({
    handlers: {
      notesInfo: () => [{ noteId: 7, fields: { SentKanji1: { value: '既存' } } }],
      updateNoteFields: ({ note }) => ((updated = note), null)
    }
  });

  const warnings = await appendToExistingNote(
    'http://anki-append-miss',
    7,
    payload({
      baseForm: 'トマト',
      selectedLines: [
        { time: 1, rawText: '麻婆茄子', tokens: [{ surface: '麻婆茄子', base: '麻婆茄子', reading: 'マーボーナス' }] }
      ]
    }),
    'okashi_b.mp3'
  );

  assert.equal(updated.fields.SentFurigana2, '麻婆茄子[まーぼーなす]');
  assert.deepEqual(warnings, [NO_MATCH_WARNING]);
});

test('追加：4 个槽位都满 → 报错，不写字段', async () => {
  let updateCalls = 0;
  stubAnkiConnect({
    handlers: {
      notesInfo: () => [
        {
          fields: Object.fromEntries([1, 2, 3, 4].map((slot) => [`SentKanji${slot}`, { value: `例文${slot}` }]))
        }
      ],
      updateNoteFields: () => ((updateCalls += 1), null)
    }
  });

  await assert.rejects(
    () => appendToExistingNote('http://anki-append-full', 9, payload(), 'okashi_c.mp3'),
    /4 个例句槽已满/
  );
  assert.equal(updateCalls, 0);
});

test('去重查询使用实际发现的模型名（不是设置里的旧名字）', async () => {
  const { calls } = stubAnkiConnect({
    models: { [`${MODEL_FAMILY}.5`]: { fieldNames: eggrollsFields() } }
  });

  await findDuplicateNote('http://anki-dupe', 'TestDeck', '茄子', `${MODEL_FAMILY}.5`);

  const findNotes = calls.find((call) => call.action === 'findNotes');
  assert.equal(findNotes.params.query, `deck:"TestDeck" note:"${MODEL_FAMILY}.5" VocabKanji:"茄子"`);
});

test('submitAnkiCard：模型缺失 → status:error 可行动文案，媒体与笔记类型都没被写入', async () => {
  const { calls } = stubAnkiConnect({ models: { Basic: { fieldNames: ['Front', 'Back'] } } });

  const result = await submitAnkiCard(
    payload({ noteType: '写错的模型', audioFilePath: 'F:/music/not-there.flac', songVolumeGain: 0.5 })
  );

  assert.equal(result.status, 'error');
  assert.match(result.message, /写错的模型/);
  assert.match(result.message, /留空/);
  assert.deepEqual(
    actions(calls).filter((action) =>
      ['storeMediaFile', 'addNote', 'updateNoteFields', 'createModel'].includes(action)
    ),
    []
  );
});

test('submitAnkiCard：发现先于媒体写入，去重查询用解析出的模型名', async () => {
  const { calls } = stubAnkiConnect({
    models: { [`${MODEL_FAMILY}.5`]: { fieldNames: eggrollsFields() } }
  });

  // 音频路径不存在 → 切片阶段失败；但「发现 + 去重」必须已经用正确模型名跑完。
  const result = await submitAnkiCard(
    payload({ audioFilePath: 'F:/music/not-there.flac', songVolumeGain: 0.5, noteType: '' })
  );

  assert.equal(result.status, 'error');
  assert.match(result.message, /音频文件不可访问/);

  const order = actions(calls);
  const findNotesIndex = order.indexOf('findNotes');
  assert.notEqual(findNotesIndex, -1);
  assert.equal(order.includes('createModel'), false);
  assert.equal(order.includes('storeMediaFile'), false);

  const findNotes = calls.find((call) => call.action === 'findNotes');
  assert.match(findNotes.params.query, new RegExp(`note:"${MODEL_FAMILY}\\.5"`));
  assert.equal(order.indexOf('modelNames') < findNotesIndex, true, '发现必须在去重之前完成');
});
