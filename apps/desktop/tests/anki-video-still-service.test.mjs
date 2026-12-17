/**
 * 本地视频截图制卡服务/传输回归（环境无关）：stub AnkiConnect HTTP 面，注入取帧回调，
 * 不调用真实 FFmpeg、不触真实 Anki。
 *
 * 覆盖：本地来源解析与远程拒绝、命中秒数透传、实际返回媒体名引用、追加按槽写图片字段、
 * 取消附图保留独立图片字段、跳过发生在取帧/登记前、失败时不写卡且回滚已登记媒体。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { submitAnkiCard } from '../src/main/services/ankiService.ts';
import { handleAnkiCardsRequest } from '../src/main/handlers/ankiHandlers.ts';

const STILL_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
const AUDIO_BYTES = Buffer.from('test mp3');

const TWO_SLOT_FIELDS = [
  'Word',
  'Sentence1',
  'Sentence2',
  'Translation1',
  'Translation2',
  'Picture1',
  'Picture2',
  'SentenceAudio1',
  'SentenceAudio2'
];

let urlSeq = 0;
function nextUrl() {
  urlSeq += 1;
  return `http://anki-video-still-${urlSeq}`;
}

function imageProfile(overrides = {}) {
  return {
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'image-two-slot',
    displayName: 'Image two-slot',
    match: { modelName: '^ImageModel$', requiredFields: ['Word', 'Sentence1', 'Sentence2'] },
    defaultDeck: 'Deck',
    roles: {
      word: { field: 'Word' },
      sentence: { fields: ['Sentence1', 'Sentence2'] },
      sentenceTranslation: { fields: ['Translation1', 'Translation2'] },
      sentenceAudio: { fields: ['SentenceAudio1', 'SentenceAudio2'] },
      image: { fields: ['Picture1', 'Picture2'] }
    },
    highlight: { target: 'sentence', syntax: 'bold', wrap: 'b', allOccurrences: true },
    append: { slots: 2, preferEmpty: true },
    duplicate: { policy: 'append' },
    tags: { fixed: ['okashi'] },
    ...overrides
  };
}

function profileWithoutImage(overrides = {}) {
  return imageProfile({
    roles: {
      word: { field: 'Word' },
      sentence: { fields: ['Sentence1', 'Sentence2'] },
      sentenceTranslation: { fields: ['Translation1', 'Translation2'] },
      sentenceAudio: { fields: ['SentenceAudio1', 'SentenceAudio2'] }
    },
    ...overrides
  });
}

function videoPayload(overrides = {}) {
  return {
    baseForm: 'echo',
    reading: '',
    songId: 'video:Example/clip',
    selectedLines: [
      {
        time: 1.5,
        rawText: 'echo echo',
        translationText: '回声回声',
        tokens: [
          { surface: 'echo', base: 'echo' },
          { surface: 'echo', base: 'echo' }
        ]
      }
    ],
    deckName: 'Deck',
    noteType: 'ImageModel',
    ankiConnectUrl: nextUrl(),
    audioFilePath: '',
    audioStartSec: 1.5,
    audioEndSec: 3,
    songVolumeGain: 0.5,
    profile: imageProfile(),
    ...overrides
  };
}

function existingNote() {
  return {
    noteId: 77,
    modelName: 'ImageModel',
    fields: {
      Word: { value: 'echo' },
      Sentence1: { value: 'first line' },
      Sentence2: { value: '' },
      Translation1: { value: '第一句' },
      Translation2: { value: '' },
      Picture1: { value: '<img src="old.jpg">' },
      Picture2: { value: '' },
      SentenceAudio1: { value: '' },
      SentenceAudio2: { value: '' }
    }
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

function actions(calls) {
  return calls.map((call) => call.action);
}

function callsOf(calls, action) {
  return calls.filter((call) => call.action === action);
}

function makeCapture(record) {
  return async (input) => {
    record.push(input);
    const outputPath = path.join(input.outputDir, input.filename);
    await writeFile(outputPath, STILL_BYTES);
    return outputPath;
  };
}

function localContext(record = [], audioCuts = []) {
  return {
    videoSource: { kind: 'local', path: 'F:/videos/clip.mkv' },
    captureVideoStill: makeCapture(record),
    sliceSentenceAudio: async (inputPath, startSec, endSec, outputDir, filename, volumeGain) => {
      audioCuts.push({ inputPath, startSec, endSec, outputDir, filename, volumeGain });
      const outputPath = path.join(outputDir, filename);
      await writeFile(outputPath, AUDIO_BYTES);
      return outputPath;
    }
  };
}

afterEach(() => {
  delete globalThis.fetch;
});

// ── service: 新建 / 追加 / 取消附图 ─────────────────────────────────────

test('新建本地视频卡：分别截取例句区间音轨和画面，使用 Anki 返回的媒体名称', async () => {
  const { calls } = stubAnkiConnect({
    models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } },
    handlers: {
      storeMediaFile: ({ filename }) => `stored_${filename}`
    }
  });
  const captureCalls = [];
  const audioCuts = [];

  const result = await submitAnkiCard(
    videoPayload({ videoStillTimeSec: 1.75, audioFilePath: 'ignored.mp3' }),
    localContext(captureCalls, audioCuts)
  );

  assert.equal(result.status, 'added');
  assert.equal(result.noteId, 1001);
  assert.equal(captureCalls.length, 1);
  assert.equal(captureCalls[0].videoFilePath, 'F:/videos/clip.mkv');
  assert.equal(captureCalls[0].timeSec, 1.75);
  assert.match(captureCalls[0].filename, /^su_img_[0-9a-f-]{36}\.jpg$/);
  assert.equal(fs.existsSync(captureCalls[0].outputDir), false, '临时截图目录必须在提交后清理');

  const stores = callsOf(calls, 'storeMediaFile');
  assert.equal(stores.length, 2);
  assert.equal(audioCuts.length, 1);
  const [audioCut] = audioCuts;
  assert.equal(audioCut.inputPath, 'F:/videos/clip.mkv');
  assert.deepEqual([audioCut.startSec, audioCut.endSec, audioCut.volumeGain], [1.5, 3, 0.5]);
  assert.match(audioCut.filename, /^su_aud_[0-9a-f-]{36}\.mp3$/);
  assert.equal(stores[0].params.filename, audioCut.filename);
  assert.equal(stores[0].params.data, AUDIO_BYTES.toString('base64'));
  assert.equal(stores[1].params.filename, captureCalls[0].filename);
  assert.equal(stores[1].params.data, STILL_BYTES.toString('base64'));

  const addedFields = callsOf(calls, 'addNote')[0].params.note.fields;
  const expectedTag = `<img src="stored_${captureCalls[0].filename}">`;
  assert.equal(addedFields.Picture1, expectedTag);
  assert.equal(addedFields.Picture2, '');
  assert.equal(addedFields.Picture1.includes(captureCalls[0].filename), true);
  assert.equal(addedFields.SentenceAudio1, `[sound:stored_${audioCut.filename}]`);
  assert.equal(addedFields.SentenceAudio2, '');
  assert.equal(callsOf(calls, 'deleteMediaFile').length, 0);
});

test('追加本地视频截图：只更新目标空槽及其对应图片字段，已填槽保持不变', async () => {
  const { calls } = stubAnkiConnect({
    models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } },
    handlers: {
      findNotes: () => [77],
      notesInfo: () => [existingNote()],
      storeMediaFile: ({ filename }) => (filename.endsWith('.mp3') ? 'actual_append.mp3' : 'actual_append.jpg')
    }
  });
  const captureCalls = [];

  const result = await submitAnkiCard(videoPayload({ videoStillTimeSec: 2.5 }), localContext(captureCalls));

  assert.equal(result.status, 'appended');
  assert.equal(result.noteId, 77);
  assert.equal(captureCalls[0].timeSec, 2.5);
  assert.equal(callsOf(calls, 'storeMediaFile').length, 2);
  assert.equal(callsOf(calls, 'addNote').length, 0);

  const updates = callsOf(calls, 'updateNoteFields');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].params.note.id, 77);
  const updatedFields = updates[0].params.note.fields;
  assert.deepEqual(Object.keys(updatedFields).sort(), ['Picture2', 'Sentence2', 'SentenceAudio2', 'Translation2']);
  assert.equal(updatedFields.Picture2, '<img src="actual_append.jpg">');
  assert.equal(updatedFields.SentenceAudio2, '[sound:actual_append.mp3]');
  assert.equal(updatedFields.SentenceAudio1, undefined);
  assert.match(updatedFields.Sentence2, /<b>echo echo<\/b>/);
  assert.equal(updatedFields.Sentence1, undefined);
  assert.equal(updatedFields.Translation1, undefined);
  assert.equal(updatedFields.Picture1, undefined);
  assert.equal(callsOf(calls, 'deleteMediaFile').length, 0);
});

test('取消附图的段落追加：保留图片，仅登记段落区间音轨到对应例句槽', async () => {
  const { calls } = stubAnkiConnect({
    models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } },
    handlers: {
      findNotes: () => [77],
      notesInfo: () => [existingNote()]
    }
  });
  const captureCalls = [];
  const audioCuts = [];
  const result = await submitAnkiCard(
    videoPayload({
      paragraphDraft: { blockId: 'p1', text: 'echo echo', translation: '回声' },
      audioStartSec: 1.5,
      audioEndSec: 5.25
    }),
    localContext(captureCalls, audioCuts)
  );

  assert.equal(result.status, 'appended');
  assert.equal(captureCalls.length, 0);
  assert.deepEqual([audioCuts[0].startSec, audioCuts[0].endSec], [1.5, 5.25]);
  assert.equal(callsOf(calls, 'storeMediaFile').length, 1);
  const updatedFields = callsOf(calls, 'updateNoteFields')[0].params.note.fields;
  assert.deepEqual(Object.keys(updatedFields).sort(), ['Sentence2', 'SentenceAudio2', 'Translation2']);
  assert.equal('Picture1' in updatedFields, false);
  assert.equal('Picture2' in updatedFields, false);
  assert.equal(updatedFields.SentenceAudio2, `[sound:${audioCuts[0].filename}]`);
});

test('5mdld 式组合模板：仅目标槽配置 {image} 时追加写入该槽，未配置的槽拒绝且不生成媒体', async () => {
  const combinedRoles = {
    word: { field: 'Word' },
    sentence: { fields: ['Sentence1', 'Sentence2'] },
    sentenceTranslation: { fields: ['Translation1', 'Translation2'] },
    sentenceAudio: { fields: ['SentenceAudio1', 'SentenceAudio2'] }
  };

  // 槽 2（追加目标）没有图片模板 → 领域错误，不取帧 / 不登记 / 不写卡。
  const { calls: blockedCalls } = stubAnkiConnect({
    models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } },
    handlers: {
      findNotes: () => [77],
      notesInfo: () => [existingNote()]
    }
  });
  const blockedCapture = [];
  const blocked = await submitAnkiCard(
    videoPayload({
      profile: imageProfile({
        roles: combinedRoles,
        templates: { Translation1: '{translation}<br>{image}' }
      }),
      videoStillTimeSec: 1.5
    }),
    localContext(blockedCapture)
  );

  assert.equal(blocked.status, 'error');
  assert.equal(blocked.code, 'anki_video_still_not_appendable');
  assert.equal(blockedCapture.length, 0);
  assert.deepEqual(
    actions(blockedCalls).filter((action) => ['storeMediaFile', 'updateNoteFields'].includes(action)),
    []
  );

  // 两个槽都配置图片模板 → 追加只写槽 2 的组合内容，槽 1 保持不动。
  const { calls: combinedCalls } = stubAnkiConnect({
    models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } },
    handlers: {
      findNotes: () => [77],
      notesInfo: () => [existingNote()],
      storeMediaFile: ({ filename }) => (filename.endsWith('.mp3') ? filename : 'combined_actual.jpg')
    }
  });
  const combinedCapture = [];
  const combined = await submitAnkiCard(
    videoPayload({
      profile: imageProfile({
        roles: combinedRoles,
        templates: {
          Translation1: '{translation}<br>{image}',
          Translation2: '{translation}<br>{image}'
        }
      }),
      videoStillTimeSec: 1.5
    }),
    localContext(combinedCapture)
  );

  assert.equal(combined.status, 'appended');
  assert.equal(combinedCapture.length, 1);
  const updatedFields = callsOf(combinedCalls, 'updateNoteFields')[0].params.note.fields;
  assert.deepEqual(Object.keys(updatedFields).sort(), ['Sentence2', 'SentenceAudio2', 'Translation2']);
  assert.equal(updatedFields.Translation2, '回声回声<br><img src="combined_actual.jpg">');
});

test('重复跳过（skip）发生在取帧与媒体登记之前', async () => {
  const { calls } = stubAnkiConnect({
    models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } },
    handlers: {
      findNotes: () => [77],
      notesInfo: () => [existingNote()]
    }
  });
  let captureCount = 0;

  const result = await submitAnkiCard(
    videoPayload({ profile: imageProfile({ duplicate: { policy: 'skip' } }), videoStillTimeSec: 1.5 }),
    {
      videoSource: { kind: 'local', path: 'F:/videos/clip.mkv' },
      captureVideoStill: async () => {
        captureCount += 1;
        throw new Error('skip 后不应取帧');
      }
    }
  );

  assert.equal(result.status, 'skipped');
  assert.equal(result.noteId, 77);
  assert.equal(captureCount, 0);
  assert.deepEqual(
    actions(calls).filter((action) =>
      ['storeMediaFile', 'deleteMediaFile', 'addNote', 'updateNoteFields'].includes(action)
    ),
    []
  );
});

test('本地视频无图片映射时仍可新建带例句音频的卡', async () => {
  const { calls } = stubAnkiConnect({ models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } } });
  const captureCalls = [];
  const audioCuts = [];
  const result = await submitAnkiCard(
    videoPayload({ profile: profileWithoutImage() }),
    localContext(captureCalls, audioCuts)
  );

  assert.equal(result.status, 'added');
  assert.equal(captureCalls.length, 0);
  assert.equal(callsOf(calls, 'storeMediaFile').length, 1);
  const addedFields = callsOf(calls, 'addNote')[0].params.note.fields;
  assert.match(addedFields.Sentence1, /echo/);
  assert.equal('Picture1' in addedFields, false);
  assert.equal(addedFields.SentenceAudio1, `[sound:${audioCuts[0].filename}]`);
});

// ── service: 领域校验与来源 ──────────────────────────────────────────

test('视频笔记没有例句音频字段时，保留截图并提示配置音频字段', async () => {
  const { calls } = stubAnkiConnect({ models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } } });
  const profile = imageProfile();
  delete profile.roles.sentenceAudio;
  const audioCuts = [];
  const result = await submitAnkiCard(videoPayload({ profile, videoStillTimeSec: 1.5 }), localContext([], audioCuts));

  assert.equal(result.status, 'added');
  assert.ok(result.warnings.includes('anki_video_audio_mapping_missing'));
  assert.equal(audioCuts.length, 0);
  assert.deepEqual(
    callsOf(calls, 'storeMediaFile').map((call) => path.extname(call.params.filename)),
    ['.jpg']
  );
});

test('截图能力校验：缺映射 / 被 {{text:}} 剥离 / 未对齐多槽追加均拒绝且不生成媒体', async () => {
  // 无 image 映射
  const { calls: missingCalls } = stubAnkiConnect({ models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } } });
  const missingCapture = [];
  const missing = await submitAnkiCard(
    videoPayload({ profile: profileWithoutImage(), videoStillTimeSec: 1.5 }),
    localContext(missingCapture)
  );
  assert.equal(missing.status, 'error');
  assert.equal(missing.code, 'anki_video_still_mapping_missing');
  assert.equal(missingCapture.length, 0);
  assert.equal(actions(missingCalls).includes('storeMediaFile'), false);
  assert.equal(actions(missingCalls).includes('addNote'), false);

  // 字段被 {{text:}} 剥 HTML
  const { calls: strippedCalls } = stubAnkiConnect({
    models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } },
    handlers: {
      modelTemplates: () => ({
        'Card 1': {
          Front: '{{Word}} {{Sentence1}} {{text:Picture1}} {{text:Picture2}}',
          Back: ''
        }
      })
    }
  });
  const strippedCapture = [];
  const stripped = await submitAnkiCard(videoPayload({ videoStillTimeSec: 1.5 }), localContext(strippedCapture));
  assert.equal(stripped.status, 'error');
  assert.equal(stripped.code, 'anki_video_still_unrenderable');
  assert.equal(strippedCapture.length, 0);
  assert.equal(actions(strippedCalls).includes('storeMediaFile'), false);

  // 多槽模型上单字段 image 角色不能用于追加
  const { calls: misalignedCalls } = stubAnkiConnect({
    models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } },
    handlers: {
      findNotes: () => [77],
      notesInfo: () => [existingNote()]
    }
  });
  const misalignedCapture = [];
  const misaligned = await submitAnkiCard(
    videoPayload({
      profile: imageProfile({
        roles: {
          word: { field: 'Word' },
          sentence: { fields: ['Sentence1', 'Sentence2'] },
          sentenceTranslation: { fields: ['Translation1', 'Translation2'] },
          sentenceAudio: { fields: ['SentenceAudio1', 'SentenceAudio2'] },
          image: { field: 'Picture1' }
        }
      }),
      videoStillTimeSec: 1.5
    }),
    localContext(misalignedCapture)
  );
  assert.equal(misaligned.status, 'error');
  assert.equal(misaligned.code, 'anki_video_still_not_appendable');
  assert.equal(misalignedCapture.length, 0);
  assert.equal(actions(misalignedCalls).includes('storeMediaFile'), false);
  assert.equal(actions(misalignedCalls).includes('updateNoteFields'), false);
});

test('来源与条目校验：远程视频 / 缺失来源 / 非视频 / 非法时间均返回领域错误', async () => {
  stubAnkiConnect({ models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } } });
  const captureCalls = [];

  const webdavBySongId = await submitAnkiCard(
    videoPayload({ songId: 'video:webdav:connection01:clip.mkv', videoStillTimeSec: 1.5 }),
    localContext(captureCalls)
  );
  assert.equal(webdavBySongId.status, 'error');
  assert.equal(webdavBySongId.code, 'anki_video_remote_unsupported');

  const webdavByContext = await submitAnkiCard(videoPayload({ videoStillTimeSec: 1.5 }), {
    videoSource: { kind: 'webdav' },
    captureVideoStill: makeCapture(captureCalls)
  });
  assert.equal(webdavByContext.code, 'anki_video_remote_unsupported');

  const missingSource = await submitAnkiCard(videoPayload({ videoStillTimeSec: 1.5 }), {
    videoSource: null,
    captureVideoStill: makeCapture(captureCalls)
  });
  assert.equal(missingSource.status, 'error');
  assert.equal(missingSource.code, 'anki_video_source_unavailable');
  const missingAudioSource = await submitAnkiCard(videoPayload(), { videoSource: null });
  assert.equal(missingAudioSource.code, 'anki_video_source_unavailable');

  const audioWithStill = await submitAnkiCard(
    videoPayload({ songId: 'song-1', videoStillTimeSec: 1.5 }),
    localContext(captureCalls)
  );
  assert.equal(audioWithStill.status, 'error');
  assert.equal(audioWithStill.code, 'anki_video_still_requires_video');

  const invalidTime = await submitAnkiCard(videoPayload({ videoStillTimeSec: -1 }), localContext(captureCalls));
  assert.equal(invalidTime.status, 'error');
  assert.equal(invalidTime.code, 'anki_video_still_time_invalid');

  assert.equal(captureCalls.length, 0);
});

// ── service: 失败不留孤儿媒体 ─────────────────────────────────────────

test('例句音轨切片失败时保留制卡内容，且不登记截图或音频', async () => {
  const { calls } = stubAnkiConnect({ models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } } });
  const captureCalls = [];
  let tempDir;
  const result = await submitAnkiCard(videoPayload({ videoStillTimeSec: 1.5 }), {
    ...localContext(captureCalls),
    sliceSentenceAudio: async (_inputPath, _start, _end, outputDir) => {
      tempDir = outputDir;
      throw new Error('video has no audio stream');
    }
  });

  assert.equal(result.status, 'error');
  assert.equal(result.code, 'anki_video_audio_failed');
  assert.equal(result.params.detail, 'video has no audio stream');
  assert.equal(captureCalls.length, 0);
  assert.equal(callsOf(calls, 'storeMediaFile').length, 0);
  assert.equal(callsOf(calls, 'addNote').length, 0);
  assert.equal(fs.existsSync(tempDir), false);
});

test('取帧失败与图片登记失败：返回领域错误、不写卡、清理临时目录', async () => {
  // 取帧失败
  const { calls: captureFailCalls } = stubAnkiConnect({ models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } } });
  let captureOutputDir = null;
  const captureFailed = await submitAnkiCard(videoPayload({ videoStillTimeSec: 1.5 }), {
    ...localContext(),
    captureVideoStill: async (input) => {
      captureOutputDir = input.outputDir;
      throw new Error('取帧炸了');
    }
  });
  assert.equal(captureFailed.status, 'error');
  assert.equal(captureFailed.code, 'anki_video_still_failed');
  assert.equal(captureFailed.params.detail, '取帧炸了');
  assert.equal(fs.existsSync(captureOutputDir), false);
  assert.deepEqual(
    actions(captureFailCalls).filter((action) => ['storeMediaFile', 'addNote', 'updateNoteFields'].includes(action)),
    []
  );

  // 图片登记失败
  const { calls: storeFailCalls } = stubAnkiConnect({
    models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } },
    handlers: {
      storeMediaFile: ({ filename }) => {
        if (filename.endsWith('.jpg')) throw new Error('disk full');
        return 'actual_audio.mp3';
      }
    }
  });
  const storeCapture = [];
  const storeFailed = await submitAnkiCard(videoPayload({ videoStillTimeSec: 1.5 }), localContext(storeCapture));
  assert.equal(storeFailed.status, 'error');
  assert.equal(storeFailed.code, 'anki_image_store_failed');
  assert.match(storeFailed.params.detail, /disk full/);
  assert.equal(fs.existsSync(storeCapture[0].outputDir), false);
  assert.deepEqual(
    actions(storeFailCalls).filter((action) => ['addNote', 'updateNoteFields'].includes(action)),
    []
  );
  assert.deepEqual(
    callsOf(storeFailCalls, 'deleteMediaFile').map((call) => call.params.filename),
    ['actual_audio.mp3']
  );
});

test('写卡失败回滚本次登记的实际媒体名：新建 addNote 与追加 updateNoteFields 都清理', async () => {
  // addNote 失败
  const { calls: addFailCalls } = stubAnkiConnect({
    models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } },
    handlers: {
      storeMediaFile: ({ filename }) => `actual_${filename}`,
      addNote: () => {
        throw new Error('add boom');
      }
    }
  });
  const addCapture = [];
  await assert.rejects(
    () => submitAnkiCard(videoPayload({ videoStillTimeSec: 1.5 }), localContext(addCapture)),
    /add boom/
  );
  assert.equal(fs.existsSync(addCapture[0].outputDir), false);
  const addDeletes = callsOf(addFailCalls, 'deleteMediaFile');
  assert.deepEqual(
    addDeletes.map((call) => call.params.filename),
    callsOf(addFailCalls, 'storeMediaFile')
      .map((call) => `actual_${call.params.filename}`)
      .reverse()
  );

  // updateNoteFields 失败
  const { calls: updateFailCalls } = stubAnkiConnect({
    models: { ImageModel: { fieldNames: TWO_SLOT_FIELDS } },
    handlers: {
      findNotes: () => [77],
      notesInfo: () => [existingNote()],
      storeMediaFile: ({ filename }) => `actual_${filename}`,
      updateNoteFields: () => {
        throw new Error('update boom');
      }
    }
  });
  const updateCapture = [];
  await assert.rejects(
    () => submitAnkiCard(videoPayload({ videoStillTimeSec: 1.5 }), localContext(updateCapture)),
    /update boom/
  );
  assert.equal(fs.existsSync(updateCapture[0].outputDir), false);
  const updateDeletes = callsOf(updateFailCalls, 'deleteMediaFile');
  assert.deepEqual(
    updateDeletes.map((call) => call.params.filename),
    callsOf(updateFailCalls, 'storeMediaFile')
      .map((call) => `actual_${call.params.filename}`)
      .reverse()
  );
});

// ── handler: 本地 vs 远程传输 ─────────────────────────────────────────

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
    writeHead(code) {
      res.statusCode = code;
    },
    end(data) {
      res.bodyText = data ?? null;
    }
  };
  return res;
}

function validCardBody(overrides = {}) {
  return {
    baseForm: 'echo',
    reading: '',
    songId: 'video:Example/clip',
    selectedLines: [{ time: 1.5, rawText: 'echo echo', translationText: '回声回声' }],
    deckName: 'Deck',
    noteType: 'ImageModel',
    ankiConnectUrl: 'http://localhost:8765',
    audioFilePath: '',
    audioStartSec: 1.5,
    audioEndSec: 3,
    songVolumeGain: 0.5,
    profile: imageProfile(),
    videoStillTimeSec: 1.5,
    ...overrides
  };
}

test('handler：本地视频只透传意图与秒数，媒体路径由 Main 解析注入且客户端路径被忽略', async () => {
  let resolvedSongId = null;
  let captured = null;
  let audioResolverCalled = false;
  const res = makeResponse();
  const ctx = {
    getDbPath: () => 'F:/tmp/index.sqlite',
    resolveAudioPath: async () => {
      audioResolverCalled = true;
      return 'F:/music/should-not-resolve.flac';
    },
    resolveVideoSource: async (songId) => {
      resolvedSongId = songId;
      return { kind: 'local', path: 'F:/videos/clip.mkv', sizeBytes: 123 };
    },
    submitAnkiCard: async (payload, context) => {
      captured = { payload, context };
      return { status: 'added', message: 'created', noteId: 1 };
    }
  };

  await handleAnkiCardsRequest(
    makeRequest(validCardBody({ audioFilePath: 'F:/client/injected.mp3', videoFilePath: 'F:/client/evil.mkv' })),
    res,
    ctx
  );

  assert.equal(res.statusCode, 200);
  assert.equal(resolvedSongId, 'video:Example/clip');
  assert.equal(audioResolverCalled, false);
  assert.equal(captured.payload.audioFilePath, '');
  assert.equal(captured.payload.videoStillTimeSec, 1.5);
  assert.equal('videoFilePath' in captured.payload, false);
  assert.deepEqual(captured.context, { videoSource: { kind: 'local', path: 'F:/videos/clip.mkv' } });
});

test('handler：WebDAV / 缺失视频来源映射为对应上下文，音频条目仍解析音频路径', async () => {
  let captured = null;
  let videoResolveCalls = 0;
  const makeCtx = (videoSource) => ({
    getDbPath: () => 'F:/tmp/index.sqlite',
    resolveAudioPath: async (songId) => `F:/music/${songId}.flac`,
    resolveVideoSource: async () => {
      videoResolveCalls += 1;
      return videoSource;
    },
    submitAnkiCard: async (payload, context) => {
      captured = { payload, context };
      return { status: 'added', message: 'created', noteId: 1 };
    }
  });

  await handleAnkiCardsRequest(
    makeRequest(validCardBody()),
    makeResponse(),
    makeCtx({ kind: 'webdav', connectionId: 'c', remotePath: '/clip.mkv', sizeBytes: 1 })
  );
  assert.deepEqual(captured.context, { videoSource: { kind: 'webdav' } });
  assert.equal(captured.payload.videoStillTimeSec, 1.5);

  await handleAnkiCardsRequest(makeRequest(validCardBody()), makeResponse(), makeCtx(null));
  assert.deepEqual(captured.context, { videoSource: null });

  videoResolveCalls = 0;
  await handleAnkiCardsRequest(makeRequest(validCardBody({ songId: 'song-1' })), makeResponse(), makeCtx(null));
  assert.equal(videoResolveCalls, 0);
  assert.equal(captured.context, undefined);
  assert.equal(captured.payload.audioFilePath, 'F:/music/song-1.flac');
  assert.equal(captured.payload.videoStillTimeSec, 1.5);
});

test('handler：videoStillTimeSec 形状非法（负数 / 非数字 / null / 溢出）返回 400 且不进 service；0 合法', async () => {
  for (const [label, body] of [
    ['负数', validCardBody({ videoStillTimeSec: -0.1 })],
    ['字符串', validCardBody({ videoStillTimeSec: '1.5' })],
    ['布尔', validCardBody({ videoStillTimeSec: true })],
    ['null', validCardBody({ videoStillTimeSec: null })],
    ['溢出为 Infinity', JSON.stringify(validCardBody()).replace('"videoStillTimeSec":1.5', '"videoStillTimeSec":1e999')]
  ]) {
    let submitted = 0;
    const res = makeResponse();
    await handleAnkiCardsRequest(makeRequest(body), res, {
      getDbPath: () => 'F:/tmp/index.sqlite',
      resolveAudioPath: async () => '',
      submitAnkiCard: async () => {
        submitted += 1;
        return { status: 'added', message: 'created', noteId: 1 };
      }
    });
    assert.equal(res.statusCode, 400, label);
    assert.equal(submitted, 0, label);
  }

  let captured = null;
  const zeroRes = makeResponse();
  await handleAnkiCardsRequest(makeRequest(validCardBody({ videoStillTimeSec: 0 })), zeroRes, {
    getDbPath: () => 'F:/tmp/index.sqlite',
    resolveAudioPath: async () => '',
    resolveVideoSource: async () => ({ kind: 'local', path: 'F:/videos/clip.mkv', sizeBytes: 1 }),
    submitAnkiCard: async (payload) => {
      captured = payload;
      return { status: 'added', message: 'created', noteId: 1 };
    }
  });
  assert.equal(zeroRes.statusCode, 200);
  assert.equal(captured.videoStillTimeSec, 0);
});
