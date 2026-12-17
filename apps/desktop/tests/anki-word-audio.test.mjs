/**
 * 单词音频（wordAudio）回归：专用标记 / 旧映射兼容 / 范围校验 / 新建合成 / 追加保护 / 失败降级与回滚。
 *
 * 环境无关：stub AnkiConnect 与 TTS 注入回调，不触真实 Anki、不调用真实 VOICEVOX / edge。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  ANKI_TEMPLATE_MARKERS,
  defaultTemplateForRole,
  getConfiguredWordAudioFields,
  materializeProfileTemplates,
  withBuiltinWordAudioMapping
} from '../src/shared/types/ankiProfile.ts';
import {
  ANKI_ERROR_WORD_AUDIO_FIELD_CONFLICT,
  ANKI_ERROR_WORD_VOICEVOX_OFFLINE,
  ANKI_WARNING_WORD_AUDIO_UNAVAILABLE
} from '../src/shared/types/anki.ts';
import { TTS_MAX_SPEAK_TEXT_LENGTH } from '../src/shared/types/tts.ts';
import {
  appendToExistingNoteByProfile,
  buildFields,
  getBuiltinProfiles,
  getMissingProfileFields,
  pickSlotFields
} from '../src/main/services/ankiProfileService.ts';
import { discoverEggrollsModel, submitAnkiCard } from '../src/main/services/ankiService.ts';
import { AnkiVoicevoxOfflineError } from '../src/main/services/ttsService.ts';
import { handleAnkiCardsRequest } from '../src/main/handlers/ankiHandlers.ts';

const STILL_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
const WAV_BYTES = Buffer.from('RIFF\x00\x00\x00\x00WAVEfmt ');
const MP3_BYTES = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]);
const MODEL_NAME = '5mdld.5';
const NO_DEFINITION_WARNING = '新词未带释义（VocabDefSC 为空）';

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

let urlSeq = 0;
function nextUrl() {
  urlSeq += 1;
  return `http://anki-word-audio-${urlSeq}`;
}

function legacyCustomEggrollsProfile() {
  const builtin = getBuiltinProfiles()[0];
  const clone = JSON.parse(JSON.stringify(builtin));
  delete clone.roles.wordAudio;
  return clone;
}

function eggrollsWithImageProfile() {
  const profile = getBuiltinProfiles()[0];
  profile.roles.image = { field: 'Alt1' };
  profile.templates = { Alt1: '{image}' };
  return profile;
}

function simpleProfile(overrides = {}) {
  return {
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'word-audio-simple',
    displayName: 'Word audio simple',
    roles: {
      word: { field: 'Word' },
      sentence: { fields: ['Sentence1', 'Sentence2'] },
      sentenceTranslation: { fields: ['Translation1', 'Translation2'] },
      sentenceAudio: { fields: ['SentenceAudio1', 'SentenceAudio2'] },
      wordAudio: { field: 'WordAudio' }
    },
    highlight: { target: 'sentence', syntax: 'bold', wrap: 'b', allOccurrences: true },
    append: { slots: 2, preferEmpty: true },
    duplicate: { policy: 'allow' },
    tags: { fixed: ['okashi'] },
    ...overrides
  };
}

const localVideoContext = {
  videoSource: { kind: 'local', path: 'F:/videos/clip.mkv' },
  sliceSentenceAudio: async (_inputPath, _start, _end, outputDir, filename) => {
    const outputPath = path.join(outputDir, filename);
    await writeFile(outputPath, MP3_BYTES);
    return outputPath;
  }
};

function videoPayload(overrides = {}) {
  return {
    baseForm: '茄子',
    reading: 'なす',
    wordDefinition: '茄子的词典释义',
    songId: 'video:Example/clip',
    selectedLines: [
      {
        time: 1.5,
        rawText: '麻婆茄子',
        translationText: '麻婆茄子',
        tokens: [
          { surface: '麻婆', base: '麻婆', reading: 'マーボー' },
          { surface: '茄子', base: '茄子', reading: 'ナス' }
        ]
      }
    ],
    deckName: 'Deck',
    noteType: '',
    ankiConnectUrl: nextUrl(),
    audioFilePath: '',
    audioStartSec: 1.5,
    audioEndSec: 3,
    songVolumeGain: 0.5,
    ...overrides
  };
}

function stubAnkiConnect({ models = {}, handlers = {} } = {}) {
  const calls = [];
  const fieldNamesOf = (modelName) => models[modelName]?.fieldNames ?? [];
  const responses = {
    deckNames: () => ['Deck'],
    modelNames: () => Object.keys(models),
    modelFieldNames: ({ modelName }) => fieldNamesOf(modelName),
    modelFieldsOnTemplates: ({ modelName }) => ({ 'Card 1': [fieldNamesOf(modelName), fieldNamesOf(modelName)] }),
    modelTemplates: ({ modelName }) => {
      const fields = fieldNamesOf(modelName);
      return { 'Card 1': { Front: fields.map((field) => `{{${field}}}`).join(' '), Back: '' } };
    },
    modelStyling: () => ({ css: '' }),
    findNotes: () => [],
    notesInfo: () => [],
    addNote: () => 1001,
    updateNoteFields: () => null,
    storeMediaFile: ({ filename }) => filename,
    deleteMediaFile: () => null,
    sync: () => null,
    ...handlers
  };

  globalThis.fetch = async (url, init) => {
    const request = JSON.parse(init.body);
    calls.push({ url, action: request.action, params: request.params ?? {} });
    const stub = responses[request.action];
    if (!stub) {
      return {
        ok: true,
        json: async () => ({ result: null, error: `未预期的 AnkiConnect action: ${request.action}` })
      };
    }
    try {
      const result = stub(request.params ?? {});
      return { ok: true, json: async () => ({ result, error: null }) };
    } catch (error) {
      return {
        ok: true,
        json: async () => ({ result: null, error: error instanceof Error ? error.message : String(error) })
      };
    }
  };

  return { calls, responses };
}

function callsOf(calls, action) {
  return calls.filter((call) => call.action === action);
}

function actions(calls) {
  return calls.map((call) => call.action);
}

function makeCapture(record = []) {
  return async (input) => {
    record.push(input);
    const outputPath = path.join(input.outputDir, input.filename);
    await writeFile(outputPath, STILL_BYTES);
    return outputPath;
  };
}

function makeSynth({ mimeType = 'audio/wav', bytes = WAV_BYTES, error = null } = {}) {
  const calls = [];
  const synthesize = async (language, text) => {
    calls.push({ language, text });
    if (error) {
      throw error;
    }
    return { data: bytes, mimeType };
  };
  synthesize.calls = calls;
  return synthesize;
}

afterEach(() => {
  delete globalThis.fetch;
});

// ── 契约 / profile 辅助 ────────────────────────────────────────────────

test('专用 {wordAudio} 标记与 5mdld 可选映射：VocabAudio 非必填，物化模板使用 {wordAudio}', () => {
  const [builtin] = getBuiltinProfiles();

  assert.equal(ANKI_TEMPLATE_MARKERS.includes('wordAudio'), true);
  assert.deepEqual(builtin.roles.wordAudio, { field: 'VocabAudio' });
  assert.equal(builtin.match.requiredFields.includes('VocabAudio'), false);
  assert.equal(defaultTemplateForRole(builtin, 'wordAudio'), '{wordAudio}');
  assert.equal(defaultTemplateForRole(builtin, 'sentenceAudio'), '{audio}');
  assert.deepEqual(getConfiguredWordAudioFields(builtin), ['VocabAudio']);

  const builtinWithoutAudio = getBuiltinProfiles()[0];
  const fieldNames = eggrollsFields({ omit: ['VocabAudio'] });
  assert.equal(getMissingProfileFields(builtinWithoutAudio, fieldNames).includes('VocabAudio'), false);

  const copy = materializeProfileTemplates(builtin);
  assert.equal(copy.templates.VocabAudio, '{wordAudio}');
  assert.deepEqual(getConfiguredWordAudioFields(copy), ['VocabAudio']);
});

test('句子 {audio} 不被当成词音频；独立字面 {wordAudio}、wordAudio 旧物化 {audio} 才计入', () => {
  const profile = simpleProfile({
    roles: {
      word: { field: 'Word' },
      sentence: { fields: ['Sentence1', 'Sentence2'] },
      sentenceAudio: { fields: ['SentenceAudio1', 'SentenceAudio2'] },
      wordAudio: { field: 'WordAudio' }
    },
    templates: {
      Sentence1: '{sentence}<br>{wordAudio}',
      SentenceAudio1: '{audio}',
      WordAudio: '{audio}',
      Notes: '{word} {wordAudio}'
    }
  });

  assert.deepEqual(getConfiguredWordAudioFields(profile), ['WordAudio', 'Notes']);

  // 句子槽上的 {wordAudio} 标记不作为词音频目标。
  const sentenceOnly = simpleProfile({
    roles: {
      word: { field: 'Word' },
      sentence: { fields: ['Sentence1', 'Sentence2'] }
    },
    templates: { Sentence1: '{sentence}<br>{wordAudio}' }
  });
  assert.deepEqual(getConfiguredWordAudioFields(sentenceOnly), []);

  // wordAudio 角色误映射到句子槽字段时也不作为词音频目标。
  const overlapped = simpleProfile({
    roles: {
      word: { field: 'Word' },
      sentence: { fields: ['Sentence1', 'Sentence2'] },
      wordAudio: { field: 'Sentence1' }
    }
  });
  assert.deepEqual(getConfiguredWordAudioFields(overlapped), []);
});

test('withBuiltinWordAudioMapping：只对未配置且无冲突的旧 5mdld 副本补充 VocabAudio', () => {
  const builtin = getBuiltinProfiles()[0];
  const legacy = legacyCustomEggrollsProfile();
  const fields = eggrollsFields();

  const supplemented = withBuiltinWordAudioMapping(legacy, builtin, fields);
  assert.deepEqual(supplemented.roles.wordAudio, { field: 'VocabAudio' });
  assert.equal(legacy.roles.wordAudio, undefined, '不修改入参');
  assert.equal(supplemented.templates, undefined, '不生成或改写模板');

  const preconfigured = { ...legacy, roles: { ...legacy.roles, wordAudio: { field: 'OtherAudio' } } };
  assert.equal(withBuiltinWordAudioMapping(preconfigured, builtin, fields), preconfigured);

  const wrongWord = { ...legacy, roles: { ...legacy.roles, word: { field: 'OtherWord' } } };
  assert.equal(withBuiltinWordAudioMapping(wrongWord, builtin, fields).roles.wordAudio, undefined);

  const wrongSentence = {
    ...legacy,
    roles: { ...legacy.roles, sentence: { fields: ['Other1', 'Other2', 'Other3', 'Other4'] } }
  };
  assert.equal(withBuiltinWordAudioMapping(wrongSentence, builtin, fields).roles.wordAudio, undefined);

  // 目标字段已有显式模板（包括旧自定义 {audio}）→ 不补，避免覆盖既有媒体意图。
  const withDestTemplate = { ...legacy, templates: { VocabAudio: '{audio}' } };
  assert.equal(withBuiltinWordAudioMapping(withDestTemplate, builtin, fields).roles.wordAudio, undefined);
  assert.deepEqual(withDestTemplate.templates, { VocabAudio: '{audio}' });

  // 其它字段已经使用 {wordAudio} → 不额外增加第二个词音频目标。
  const markerElsewhere = { ...legacy, templates: { Notes: '{wordAudio}' } };
  assert.equal(withBuiltinWordAudioMapping(markerElsewhere, builtin, fields).roles.wordAudio, undefined);

  // 目标字段已被其它角色占用 → 不补。
  const occupied = { ...legacy, roles: { ...legacy.roles, image: { field: 'VocabAudio' } } };
  assert.equal(withBuiltinWordAudioMapping(occupied, builtin, fields).roles.wordAudio, undefined);

  // 实时模型不含目标字段或内置必填字段 → 不补。
  assert.equal(
    withBuiltinWordAudioMapping(legacy, builtin, eggrollsFields({ omit: ['VocabAudio'] })).roles.wordAudio,
    undefined
  );
  assert.equal(
    withBuiltinWordAudioMapping(legacy, builtin, ['VocabKanji', 'SentKanji1', 'VocabAudio']).roles.wordAudio,
    undefined
  );
});

test('fieldNames 可传空数组 / 未传时按形状补充，且不改变已有模板引用', () => {
  const builtin = getBuiltinProfiles()[0];
  const legacy = legacyCustomEggrollsProfile();
  const templates = { SentDefSC1: '{translation}' };
  const withTemplate = { ...legacy, templates };

  assert.equal(withBuiltinWordAudioMapping(legacy, builtin, []).roles.wordAudio, undefined);
  const supplemented = withBuiltinWordAudioMapping(withTemplate, builtin);
  assert.deepEqual(supplemented.roles.wordAudio, { field: 'VocabAudio' });
  assert.equal(supplemented.templates, templates);
});

// ── handler 校验 ─────────────────────────────────────────────────────

function makeRequest(body, { method = 'POST', url = '/api/anki/cards' } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    method,
    url,
    headers: {},
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(raw, 'utf-8');
    }
  };
}

function makeResponse() {
  const res = {
    statusCode: null,
    bodyText: null,
    json() {
      return JSON.parse(res.bodyText);
    },
    writeHead(code) {
      res.statusCode = code;
    },
    end(data) {
      res.bodyText = data ?? null;
    }
  };
  return res;
}

function validHandleBody(overrides = {}) {
  return {
    baseForm: '茄子',
    reading: 'なす',
    songId: 'song-1',
    selectedLines: [{ time: 1, rawText: '麻婆茄子', translationText: '麻婆茄子' }],
    deckName: 'Deck',
    noteType: '5mdld.5',
    ankiConnectUrl: 'http://localhost:8765',
    audioFilePath: '',
    audioStartSec: 1,
    audioEndSec: 2,
    songVolumeGain: 0.5,
    ...overrides
  };
}

function handleContext(capturedRef) {
  return {
    getDbPath: () => 'F:/tmp/index.sqlite',
    resolveAudioPath: async () => '',
    submitAnkiCard: async (payload) => {
      capturedRef.payload = payload;
      return { status: 'added', message: 'created', noteId: 1 };
    }
  };
}

test('handler：wordAudio 校验语言、非空与 TTS_MAX_SPEAK_TEXT_LENGTH 上限并 trim 后透传', async () => {
  const captured = {};
  const res = makeResponse();
  await handleAnkiCardsRequest(
    makeRequest(validHandleBody({ wordAudio: { language: 'ja', text: '  なす  ' } })),
    res,
    handleContext(captured)
  );
  assert.equal(res.statusCode, 200);
  assert.deepEqual(captured.payload.wordAudio, { language: 'ja', text: 'なす' });

  const maxRes = makeResponse();
  const maxCaptured = {};
  await handleAnkiCardsRequest(
    makeRequest(validHandleBody({ wordAudio: { language: 'en', text: 'a'.repeat(TTS_MAX_SPEAK_TEXT_LENGTH) } })),
    maxRes,
    handleContext(maxCaptured)
  );
  assert.equal(maxRes.statusCode, 200);
  assert.equal(maxCaptured.payload.wordAudio.text.length, TTS_MAX_SPEAK_TEXT_LENGTH);

  const invalidWordAudios = [
    null,
    [],
    {},
    { language: 'ja' },
    { language: 'ja', text: '   ' },
    { language: 'ja', text: 42 },
    { language: 'fr', text: 'bonjour' },
    { language: 'ja', text: 'a'.repeat(TTS_MAX_SPEAK_TEXT_LENGTH + 1) }
  ];
  for (const wordAudio of invalidWordAudios) {
    let submitted = 0;
    const ctx = {
      getDbPath: () => 'F:/tmp/index.sqlite',
      resolveAudioPath: async () => '',
      submitAnkiCard: async () => {
        submitted += 1;
        return { status: 'added', message: 'x', noteId: 1 };
      }
    };
    const res = makeResponse();
    await handleAnkiCardsRequest(makeRequest(validHandleBody({ wordAudio })), res, ctx);
    assert.equal(res.statusCode, 400, JSON.stringify(wordAudio));
    assert.equal(submitted, 0, JSON.stringify(wordAudio));
  }
});

// ── service：新建 / 兼容映射 / MIME 扩展名 ─────────────────────────────

test('新建 5mdld：TTS 音频按 MIME 取扩展名、引用 Anki 返回名写入 VocabAudio，并保留截图', async () => {
  const { calls } = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } },
    handlers: { storeMediaFile: ({ filename }) => `actual_${filename}` }
  });
  const synthesize = makeSynth({ mimeType: 'audio/wav' });
  const captureCalls = [];

  const result = await submitAnkiCard(
    videoPayload({
      noteType: MODEL_NAME,
      profile: eggrollsWithImageProfile(),
      videoStillTimeSec: 1.5,
      wordAudio: { language: 'ja', text: 'なす' }
    }),
    {
      ...localVideoContext,
      captureVideoStill: makeCapture(captureCalls),
      synthesizeWordAudio: synthesize
    }
  );

  assert.equal(result.status, 'added');
  assert.deepEqual(synthesize.calls, [{ language: 'ja', text: 'なす' }]);
  assert.equal(result.warnings.includes(ANKI_WARNING_WORD_AUDIO_UNAVAILABLE), false);
  assert.equal(result.warnings.includes(NO_DEFINITION_WARNING), false);

  const stores = callsOf(calls, 'storeMediaFile');
  assert.equal(stores.length, 3);
  const sentenceStore = stores.find((call) => call.params.filename.startsWith('su_aud_'));
  const imageStore = stores.find((call) => call.params.filename.startsWith('su_img_'));
  const wordStore = stores.find((call) => call.params.filename.startsWith('su_word_'));
  assert.match(wordStore.params.filename, /^su_word_[0-9a-f-]{36}\.wav$/);
  assert.equal(wordStore.params.data, WAV_BYTES.toString('base64'));
  assert.equal(imageStore.params.data, STILL_BYTES.toString('base64'));

  const addedFields = callsOf(calls, 'addNote')[0].params.note.fields;
  assert.equal(addedFields.VocabDefSC, '茄子的词典释义');
  assert.equal(addedFields.VocabAudio, `[sound:actual_${wordStore.params.filename}]`);
  assert.equal(addedFields.SentAudio1, `[sound:actual_${sentenceStore.params.filename}]`);
  assert.equal(addedFields.Alt1, `<img src="actual_${imageStore.params.filename}">`);
  assert.equal(callsOf(calls, 'deleteMediaFile').length, 0);
});

test('新建单词缺少词典释义：拒绝制卡，不登记媒体也不写笔记', async () => {
  const { calls } = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } }
  });
  const synthesize = makeSynth();

  const result = await submitAnkiCard(
    videoPayload({
      wordDefinition: '',
      wordAudio: { language: 'ja', text: 'なす' }
    }),
    { ...localVideoContext, synthesizeWordAudio: synthesize }
  );

  assert.equal(result.status, 'error');
  assert.equal(result.code, 'anki_word_definition_unavailable');
  assert.equal(callsOf(calls, 'addNote').length, 0);
  assert.equal(callsOf(calls, 'updateNoteFields').length, 0);
  assert.equal(callsOf(calls, 'storeMediaFile').length, 0);
  assert.equal(synthesize.calls.length, 0);
});

test('外链音频未缓存：skipSentenceAudio 允许创建纯文本卡，不切片也不登记音频', async () => {
  const { calls } = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } }
  });

  const result = await submitAnkiCard(
    videoPayload({
      songId: 'Artist - YT Uncached',
      noteType: MODEL_NAME,
      audioFilePath: ''
    }),
    { skipSentenceAudio: true }
  );

  assert.equal(result.status, 'added');
  assert.equal(callsOf(calls, 'addNote').length, 1);
  assert.equal(callsOf(calls, 'storeMediaFile').length, 0);
  assert.equal(callsOf(calls, 'addNote')[0].params.note.fields.SentAudio1, '');
});

test('去重查询失败：不把错误当“无重复”，拒绝写入且不产生媒体', async () => {
  const { calls } = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } },
    handlers: {
      findNotes: () => {
        throw new Error('timeout');
      }
    }
  });

  const result = await submitAnkiCard(videoPayload({ noteType: MODEL_NAME }), localVideoContext);

  assert.equal(result.status, 'error');
  assert.equal(result.code, 'anki_duplicate_lookup_failed');
  assert.match(result.message, /timeout/);
  assert.equal(callsOf(calls, 'addNote').length, 0);
  assert.equal(callsOf(calls, 'storeMediaFile').length, 0);
});

test('新建单词音频：audio/mpeg 使用 .mp3 扩展名；无截图的视频卡也可写入', async () => {
  const { calls } = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } }
  });
  const synthesize = makeSynth({ mimeType: 'audio/mpeg', bytes: MP3_BYTES });

  const result = await submitAnkiCard(videoPayload({ wordAudio: { language: 'ja', text: 'なす' } }), {
    ...localVideoContext,
    synthesizeWordAudio: synthesize
  });

  assert.equal(result.status, 'added');
  const wordStore = callsOf(calls, 'storeMediaFile').find((call) => call.params.filename.startsWith('su_word_'));
  assert.match(wordStore.params.filename, /^su_word_[0-9a-f-]{36}\.mp3$/);
  const addedFields = callsOf(calls, 'addNote')[0].params.note.fields;
  assert.equal(addedFields.VocabAudio, `[sound:${wordStore.params.filename}]`);
});

test('旧自定义 5mdld 副本缺 wordAudio：实时模型匹配时自动补充 VocabAudio 并写入词音频', async () => {
  const { calls } = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } }
  });
  const synthesize = makeSynth();
  const legacyProfile = legacyCustomEggrollsProfile();

  const result = await submitAnkiCard(
    videoPayload({
      noteType: MODEL_NAME,
      profile: legacyProfile,
      wordAudio: { language: 'ja', text: 'なす' }
    }),
    {
      ...localVideoContext,
      synthesizeWordAudio: synthesize
    }
  );

  assert.equal(result.status, 'added');
  assert.equal(synthesize.calls.length, 1);
  const wordStore = callsOf(calls, 'storeMediaFile').find((call) => call.params.filename.startsWith('su_word_'));
  assert.ok(wordStore);
  const addedFields = callsOf(calls, 'addNote')[0].params.note.fields;
  assert.equal(addedFields.VocabAudio, `[sound:${wordStore.params.filename}]`);
  assert.match(addedFields.SentKanji1, /麻婆茄子/);
});

// ── service：追加 / 跳过绝不合成或覆盖词字段 ──────────────────────────

test('跳过重复词：不合成词音频、不登记任何媒体，直接 skipped', async () => {
  const { calls } = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } },
    handlers: {
      findNotes: () => [77],
      notesInfo: () => [
        {
          noteId: 77,
          modelName: MODEL_NAME,
          fields: Object.fromEntries(eggrollsFields().map((field) => [field, { value: '' }]))
        }
      ]
    }
  });
  const synthesize = makeSynth();
  const profile = getBuiltinProfiles()[0];
  profile.duplicate = { policy: 'skip', matchField: 'VocabKanji', scope: 'deck' };

  const result = await submitAnkiCard(
    videoPayload({ noteType: MODEL_NAME, profile, wordAudio: { language: 'ja', text: 'なす' } }),
    {
      ...localVideoContext,
      synthesizeWordAudio: synthesize
    }
  );

  assert.equal(result.status, 'skipped');
  assert.equal(synthesize.calls.length, 0);
  assert.deepEqual(
    actions(calls).filter((action) =>
      ['storeMediaFile', 'deleteMediaFile', 'addNote', 'updateNoteFields'].includes(action)
    ),
    []
  );
});

test('追加已有笔记：不合成词音频，只写目标例句槽，绝不写 VocabAudio', async () => {
  const existingFields = Object.fromEntries(eggrollsFields().map((field) => [field, { value: '' }]));
  existingFields.VocabKanji = { value: '茄子' };
  existingFields.SentKanji1 = { value: '既存の例文' };
  existingFields.VocabAudio = { value: '[sound:existing_word.wav]' };

  const { calls } = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } },
    handlers: {
      findNotes: () => [77],
      notesInfo: () => [{ noteId: 77, modelName: MODEL_NAME, fields: existingFields }]
    }
  });
  const synthesize = makeSynth();
  const profile = getBuiltinProfiles()[0];

  const result = await submitAnkiCard(
    videoPayload({ noteType: MODEL_NAME, profile, wordAudio: { language: 'ja', text: 'なす' } }),
    {
      ...localVideoContext,
      synthesizeWordAudio: synthesize
    }
  );

  assert.equal(result.status, 'appended');
  assert.equal(synthesize.calls.length, 0);
  const stores = callsOf(calls, 'storeMediaFile');
  assert.equal(stores.length, 1);
  const updatedFields = callsOf(calls, 'updateNoteFields')[0].params.note.fields;
  assert.equal('VocabAudio' in updatedFields, false);
  assert.equal(updatedFields.SentAudio2, `[sound:${stores[0].params.filename}]`);
  assert.match(updatedFields.SentKanji2, /麻婆茄子/);
  assert.match(updatedFields.SentFurigana2, /<b>茄子\[なす\]<\/b>/);
  assert.equal(updatedFields.SentDefSC2, '麻婆茄子');
});

test('误混映射：wordAudio 与任一目标槽字段重叠 / 目标槽模板带 {wordAudio} 时追加前拒绝，不写同级字段', async () => {
  // 场景 1：wordAudio 角色误映射到目标槽 Sentence2 → 冲突在写入前拒绝，不留下空例句槽。
  const mixedFields = {
    Word: { value: '茄子' },
    Sentence1: { value: '既存の例文' },
    Sentence2: { value: '' },
    Translation1: { value: '既有译文' },
    Translation2: { value: '' },
    SentenceAudio1: { value: '' },
    SentenceAudio2: { value: '' },
    WordAudio: { value: '' }
  };
  const mixedProfile = {
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'mixed-append',
    displayName: 'Mixed append',
    roles: {
      word: { field: 'Word' },
      sentence: { fields: ['Sentence1', 'Sentence2'] },
      sentenceTranslation: { fields: ['Translation1', 'Translation2'] },
      sentenceAudio: { fields: ['SentenceAudio1', 'SentenceAudio2'] },
      wordAudio: { field: 'Sentence2' }
    },
    templates: { Translation2: '{translation}' },
    duplicate: { policy: 'append' }
  };

  let mixedUpdated = null;
  const mixedActions = [];
  globalThis.fetch = async (url, init) => {
    const request = JSON.parse(init.body);
    mixedActions.push(request.action);
    let result = null;
    if (request.action === 'notesInfo') {
      result = [{ noteId: 77, modelName: 'Mixed', fields: mixedFields }];
    } else if (request.action === 'updateNoteFields') {
      mixedUpdated = request.params.note;
    } else if (request.action === 'modelTemplates') {
      result = {
        'Card 1': {
          Front: Object.keys(mixedFields)
            .map((f) => `{{${f}}}`)
            .join(' '),
          Back: ''
        }
      };
    }
    return { ok: true, json: async () => ({ result, error: null }) };
  };

  await assert.rejects(
    () =>
      appendToExistingNoteByProfile('http://mixed-append', 77, mixedProfile, {
        baseForm: '茄子',
        selectedLines: [{ time: 1, rawText: '麻婆茄子', translationText: '麻婆茄子' }],
        audioFilename: 'sentence.mp3',
        wordAudioFilename: 'word.wav'
      }),
    /冲突/
  );
  assert.equal(mixedUpdated, null);
  assert.equal(mixedActions.includes('updateNoteFields'), false);

  // 场景 2：目标槽模板显式带 {wordAudio} → 同样在写入前拒绝，不覆盖该字段或同级字段。
  const markerFields = {
    ...mixedFields,
    Sentence2: { value: '' }
  };
  const markerProfile = {
    ...mixedProfile,
    id: 'marker-append',
    roles: {
      word: { field: 'Word' },
      sentence: { fields: ['Sentence1', 'Sentence2'] },
      sentenceTranslation: { fields: ['Translation1', 'Translation2'] },
      sentenceAudio: { fields: ['SentenceAudio1', 'SentenceAudio2'] }
    },
    templates: {
      Sentence2: '{sentence}<br>{wordAudio}',
      Translation2: '{translation}'
    }
  };

  let markerUpdated = null;
  globalThis.fetch = async (url, init) => {
    const request = JSON.parse(init.body);
    let result = null;
    if (request.action === 'notesInfo') {
      result = [{ noteId: 88, modelName: 'Marker', fields: markerFields }];
    } else if (request.action === 'updateNoteFields') {
      markerUpdated = request.params.note;
    } else if (request.action === 'modelTemplates') {
      result = {
        'Card 1': {
          Front: Object.keys(markerFields)
            .map((f) => `{{${f}}}`)
            .join(' '),
          Back: ''
        }
      };
    }
    return { ok: true, json: async () => ({ result, error: null }) };
  };

  await assert.rejects(
    () =>
      appendToExistingNoteByProfile('http://marker-append', 88, markerProfile, {
        baseForm: '茄子',
        selectedLines: [{ time: 1, rawText: '麻婆茄子', translationText: '麻婆茄子' }],
        audioFilename: 'sentence.mp3',
        wordAudioFilename: 'word.wav'
      }),
    /冲突/
  );
  assert.equal(markerUpdated, null);

  // 场景 3：同级译文槽被误用于词音频（角色映射或显式标记）→ 同样拒绝，避免只写半套例句字段。
  const siblingProfile = {
    ...markerProfile,
    id: 'sibling-append',
    roles: {
      ...markerProfile.roles,
      wordAudio: { field: 'Translation2' }
    },
    templates: { Translation2: '{translation}' }
  };
  for (const profile of [
    siblingProfile,
    { ...siblingProfile, roles: markerProfile.roles, templates: { Translation2: '{translation} {wordAudio}' } }
  ]) {
    let siblingUpdated = null;
    globalThis.fetch = async (url, init) => {
      const request = JSON.parse(init.body);
      let result = null;
      if (request.action === 'notesInfo') {
        result = [{ noteId: 99, modelName: 'Sibling', fields: markerFields }];
      } else if (request.action === 'updateNoteFields') {
        siblingUpdated = request.params.note;
      } else if (request.action === 'modelTemplates') {
        result = {
          'Card 1': {
            Front: Object.keys(markerFields)
              .map((f) => `{{${f}}}`)
              .join(' '),
            Back: ''
          }
        };
      }
      return { ok: true, json: async () => ({ result, error: null }) };
    };
    await assert.rejects(
      () =>
        appendToExistingNoteByProfile('http://sibling-append', 99, profile, {
          baseForm: '茄子',
          selectedLines: [{ time: 1, rawText: '麻婆茄子', translationText: '麻婆茄子' }],
          audioFilename: 'sentence.mp3',
          wordAudioFilename: 'word.wav'
        }),
      /冲突/
    );
    assert.equal(siblingUpdated, null);
  }
});

test('追加冲突：submitAnkiCard 在任何媒体 / 字段写入前返回 anki_word_audio_field_conflict', async () => {
  const fieldNames = [
    'Word',
    'Sentence1',
    'Sentence2',
    'Translation1',
    'Translation2',
    'SentenceAudio1',
    'SentenceAudio2',
    'WordAudio'
  ];
  const existingFields = Object.fromEntries(fieldNames.map((field) => [field, { value: '' }]));
  existingFields.Sentence1 = { value: '既存の例文' };

  const { calls } = stubAnkiConnect({
    models: { Mixed: { fieldNames } },
    handlers: {
      findNotes: () => [77],
      notesInfo: () => [{ noteId: 77, modelName: 'Mixed', fields: existingFields }]
    }
  });
  const synthesize = makeSynth();
  const profile = {
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'mixed-submit',
    displayName: 'Mixed submit',
    roles: {
      word: { field: 'Word' },
      sentence: { fields: ['Sentence1', 'Sentence2'] },
      sentenceTranslation: { fields: ['Translation1', 'Translation2'] },
      sentenceAudio: { fields: ['SentenceAudio1', 'SentenceAudio2'] },
      wordAudio: { field: 'Sentence2' }
    },
    duplicate: { policy: 'append' }
  };

  const result = await submitAnkiCard(
    videoPayload({ noteType: 'Mixed', profile, wordAudio: { language: 'ja', text: 'なす' } }),
    {
      ...localVideoContext,
      synthesizeWordAudio: synthesize
    }
  );

  assert.equal(result.status, 'error');
  assert.equal(result.code, ANKI_ERROR_WORD_AUDIO_FIELD_CONFLICT);
  assert.equal(result.code, 'anki_word_audio_field_conflict');
  assert.equal(synthesize.calls.length, 0);
  assert.equal(callsOf(calls, 'storeMediaFile').length, 0);
  assert.equal(callsOf(calls, 'addNote').length, 0);
  assert.equal(callsOf(calls, 'updateNoteFields').length, 0);
  assert.equal(callsOf(calls, 'deleteMediaFile').length, 0);
});

// ── service：缺失映射 / 不可播放字段 ───────────────────────────────────

test('缺少 VocabAudio 字段：5mdld 仍可选发现；不合成词音频、正常出卡且无警告 token', async () => {
  const fieldNames = eggrollsFields({ omit: ['VocabAudio'] });
  const { calls } = stubAnkiConnect({ models: { [MODEL_NAME]: { fieldNames } } });
  const synthesize = makeSynth({ error: new Error('不应调用 TTS') });

  const model = await discoverEggrollsModel(nextUrl(), MODEL_NAME);
  assert.equal(model.modelName, MODEL_NAME);

  const result = await submitAnkiCard(videoPayload({ wordAudio: { language: 'ja', text: 'なす' } }), {
    ...localVideoContext,
    synthesizeWordAudio: synthesize
  });

  assert.equal(result.status, 'added');
  assert.equal(synthesize.calls.length, 0);
  assert.equal(callsOf(calls, 'storeMediaFile').filter((c) => c.params.filename.startsWith('su_word_')).length, 0);
  assert.equal(result.warnings.includes(ANKI_WARNING_WORD_AUDIO_UNAVAILABLE), false);
  const addedFields = callsOf(calls, 'addNote')[0].params.note.fields;
  assert.equal('VocabAudio' in addedFields, false);
  assert.match(addedFields.SentKanji1, /麻婆茄子/);
});

test('VocabAudio 被 {{text:}} 剥离或仅在句子模板中出现：均视为无可用词音频字段，不合成', async () => {
  const stripped = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } },
    handlers: {
      modelTemplates: () => ({
        'Card 1': {
          Front: '{{VocabKanji}} {{text:VocabAudio}} {{SentKanji1}}',
          Back: ''
        }
      })
    }
  });
  const synthA = makeSynth();
  const strippedResult = await submitAnkiCard(videoPayload({ wordAudio: { language: 'ja', text: 'なす' } }), {
    ...localVideoContext,
    synthesizeWordAudio: synthA
  });
  assert.equal(strippedResult.status, 'added');
  assert.equal(synthA.calls.length, 0);
  assert.equal(callsOf(stripped.calls, 'storeMediaFile').length, 1);
  assert.match(callsOf(stripped.calls, 'storeMediaFile')[0].params.filename, /^su_aud_/);

  const sentenceOnlyProfile = simpleProfile({
    roles: {
      word: { field: 'Word' },
      sentence: { field: 'Sentence' }
    },
    templates: { Sentence: '{sentence}<br>{wordAudio}' },
    append: { slots: 1, preferEmpty: true }
  });
  stubAnkiConnect({
    models: { Simple: { fieldNames: ['Word', 'Sentence'] } }
  });
  const synthB = makeSynth();
  const sentenceResult = await submitAnkiCard(
    {
      baseForm: '茄子',
      reading: '',
      songId: 'video:Example/clip',
      selectedLines: [{ time: 1, rawText: '茄子' }],
      deckName: 'Deck',
      noteType: 'Simple',
      ankiConnectUrl: nextUrl(),
      audioFilePath: '',
      audioStartSec: 1,
      audioEndSec: 2,
      songVolumeGain: 1,
      profile: sentenceOnlyProfile,
      wordAudio: { language: 'ja', text: 'なす' }
    },
    {
      ...localVideoContext,
      synthesizeWordAudio: synthB
    }
  );
  assert.equal(sentenceResult.status, 'added');
  assert.equal(synthB.calls.length, 0);
  assert.ok(sentenceResult.warnings.includes('anki_video_audio_mapping_missing'));
});

// ── service：VOICEVOX 离线 / 可选失败不阻断 ──────────────────────────

test('VOICEVOX 离线：在写入任何媒体前返回 anki_word_voicevox_offline；缺映射时不触发', async () => {
  const { calls } = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } }
  });
  let captureCount = 0;
  const offlineSynth = async () => {
    throw new AnkiVoicevoxOfflineError('VOICEVOX 未连接', { port: 50021 });
  };

  const result = await submitAnkiCard(
    videoPayload({
      noteType: MODEL_NAME,
      profile: eggrollsWithImageProfile(),
      videoStillTimeSec: 1.5,
      wordAudio: { language: 'ja', text: 'なす' }
    }),
    {
      ...localVideoContext,
      captureVideoStill: async () => {
        captureCount += 1;
        return '';
      },
      synthesizeWordAudio: offlineSynth
    }
  );

  assert.equal(result.status, 'error');
  assert.equal(result.code, ANKI_ERROR_WORD_VOICEVOX_OFFLINE);
  assert.equal(ANKI_ERROR_WORD_VOICEVOX_OFFLINE, 'anki_word_voicevox_offline');
  assert.equal(captureCount, 0);
  assert.deepEqual(
    actions(calls).filter((action) =>
      ['storeMediaFile', 'deleteMediaFile', 'addNote', 'updateNoteFields'].includes(action)
    ),
    []
  );

  // 模型缺 VocabAudio（无可用映射）时不应请求 TTS，因此不会触发离线错误。
  const noMappingFields = eggrollsFields({ omit: ['VocabAudio'] });
  const noMapping = stubAnkiConnect({ models: { [MODEL_NAME]: { fieldNames: noMappingFields } } });
  let offlineCount = 0;
  const skippedOffline = await submitAnkiCard(videoPayload({ wordAudio: { language: 'ja', text: 'なす' } }), {
    ...localVideoContext,
    synthesizeWordAudio: async () => {
      offlineCount += 1;
      throw new AnkiVoicevoxOfflineError('VOICEVOX 未连接');
    }
  });
  assert.equal(skippedOffline.status, 'added');
  assert.equal(offlineCount, 0);
  assert.equal(callsOf(noMapping.calls, 'storeMediaFile').length, 1);
  assert.match(callsOf(noMapping.calls, 'storeMediaFile')[0].params.filename, /^su_aud_/);
});

test('可选合成失败：继续出卡，带 anki_word_audio_unavailable，保留截图与句音频字段', async () => {
  const { calls } = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } },
    handlers: { storeMediaFile: ({ filename }) => `actual_${filename}` }
  });
  const synthesize = makeSynth({ error: new Error('edge 合成失败') });
  const captureCalls = [];

  const result = await submitAnkiCard(
    videoPayload({
      noteType: MODEL_NAME,
      profile: eggrollsWithImageProfile(),
      videoStillTimeSec: 1.5,
      wordAudio: { language: 'ja', text: 'なす' }
    }),
    {
      ...localVideoContext,
      captureVideoStill: makeCapture(captureCalls),
      synthesizeWordAudio: synthesize
    }
  );

  assert.equal(result.status, 'added');
  assert.equal(ANKI_WARNING_WORD_AUDIO_UNAVAILABLE, 'anki_word_audio_unavailable');
  assert.equal(result.warnings.includes(ANKI_WARNING_WORD_AUDIO_UNAVAILABLE), true);
  assert.equal(synthesize.calls.length, 1);
  assert.equal(callsOf(calls, 'storeMediaFile').length, 2);
  assert.equal(callsOf(calls, 'deleteMediaFile').length, 0);
  const addedFields = callsOf(calls, 'addNote')[0].params.note.fields;
  assert.match(addedFields.Alt1, /^<img src="actual_su_img_/);
  assert.match(addedFields.SentAudio1, /^\[sound:actual_su_aud_/);
  assert.equal(addedFields.VocabAudio, '');

  // 同时存在句音频时，buildFields 仍分别写入两个参数。
  const built = buildFields(getBuiltinProfiles()[0], {
    baseForm: '茄子',
    reading: 'なす',
    selectedLines: [{ time: 1, rawText: '麻婆茄子', translationText: '麻婆茄子' }],
    audioFilename: 'sentence.mp3',
    wordAudioFilename: 'word.wav'
  });
  assert.equal(built.fields.SentAudio1, '[sound:sentence.mp3]');
  assert.equal(built.fields.VocabAudio, '[sound:word.wav]');
});

test('词音频登记失败：原卡继续写入，带 anki_word_audio_unavailable，不回滚已登记图片', async () => {
  const { calls } = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } },
    handlers: {
      storeMediaFile: ({ filename }) => {
        if (filename.startsWith('su_word_')) {
          throw new Error('media disk full');
        }
        return `actual_${filename}`;
      }
    }
  });
  const synthesize = makeSynth();
  const captureCalls = [];

  const result = await submitAnkiCard(
    videoPayload({
      noteType: MODEL_NAME,
      profile: eggrollsWithImageProfile(),
      videoStillTimeSec: 1.5,
      wordAudio: { language: 'ja', text: 'なす' }
    }),
    {
      ...localVideoContext,
      captureVideoStill: makeCapture(captureCalls),
      synthesizeWordAudio: synthesize
    }
  );

  assert.equal(result.status, 'added');
  assert.equal(result.warnings.includes(ANKI_WARNING_WORD_AUDIO_UNAVAILABLE), true);
  assert.equal(synthesize.calls.length, 1);
  assert.equal(callsOf(calls, 'storeMediaFile').length, 3);
  assert.equal(callsOf(calls, 'deleteMediaFile').length, 0);
  const addedFields = callsOf(calls, 'addNote')[0].params.note.fields;
  assert.match(addedFields.Alt1, /^<img src="actual_su_img_/);
  assert.equal(addedFields.VocabAudio, '');
});

// ── 兼容旧 {audio} 写入与写卡失败回滚 ────────────────────────────────

test('旧物化 {audio}：仅 wordAudio 角色字段写词音频，句子音频字段保持句音频', () => {
  const legacyProfile = {
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'legacy-audio-template',
    displayName: 'Legacy audio template',
    roles: {
      word: { field: 'Word' },
      sentence: { field: 'Sentence' },
      sentenceAudio: { field: 'SentenceAudio' },
      wordAudio: { field: 'WordAudio' }
    },
    templates: {
      SentenceAudio: '{audio}',
      WordAudio: '{audio}'
    }
  };
  assert.deepEqual(getConfiguredWordAudioFields(legacyProfile), ['WordAudio']);

  const built = buildFields(legacyProfile, {
    baseForm: '茄子',
    reading: 'なす',
    selectedLines: [{ time: 1, rawText: '麻婆茄子', translationText: '麻婆茄子' }],
    audioFilename: 'sentence.mp3',
    wordAudioFilename: 'word.wav'
  });
  assert.equal(built.fields.SentenceAudio, '[sound:sentence.mp3]');
  assert.equal(built.fields.WordAudio, '[sound:word.wav]');

  // 追加过滤只写目标槽句音频，不写词音频字段。
  const slotFields = pickSlotFields(
    {
      ...legacyProfile,
      roles: {
        word: { field: 'Word' },
        sentence: { field: 'Sentence' },
        sentenceReading: { field: 'SentenceReading' },
        sentenceAudio: { field: 'SentenceAudio' },
        wordAudio: { field: 'WordAudio' }
      }
    },
    built.fields,
    0
  );
  assert.equal('WordAudio' in slotFields, false);
  assert.equal(slotFields.SentenceAudio, '[sound:sentence.mp3]');
});

test('写卡失败：回滚本次登记的实际词音频与截图名', async () => {
  const { calls } = stubAnkiConnect({
    models: { [MODEL_NAME]: { fieldNames: eggrollsFields() } },
    handlers: {
      storeMediaFile: ({ filename }) => `actual_${filename}`,
      addNote: () => {
        throw new Error('add boom');
      }
    }
  });
  const synthesize = makeSynth();
  const captureCalls = [];

  await assert.rejects(
    () =>
      submitAnkiCard(
        videoPayload({
          noteType: MODEL_NAME,
          profile: eggrollsWithImageProfile(),
          videoStillTimeSec: 1.5,
          wordAudio: { language: 'ja', text: 'なす' }
        }),
        {
          ...localVideoContext,
          captureVideoStill: makeCapture(captureCalls),
          synthesizeWordAudio: synthesize
        }
      ),
    /add boom/
  );

  const stores = callsOf(calls, 'storeMediaFile').map((call) => `actual_${call.params.filename}`);
  const deletes = callsOf(calls, 'deleteMediaFile').map((call) => call.params.filename);
  assert.equal(stores.length, 3);
  assert.deepEqual(deletes.sort(), stores.sort());
  assert.equal(fs.existsSync(captureCalls[0].outputDir), false, '临时目录必须清理');
});
