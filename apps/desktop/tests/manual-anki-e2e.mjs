/**
 * 手动真实 Anki E2E（不匹配 tests/*.test.mjs，不会被 pnpm test 自动执行）。
 *
 * 前置：Anki 桌面版运行 + AnkiConnect；真实 5mdld 笔记类型已安装。
 * 行为：创建临时牌组 → addNewNote → notesInfo 校验 → appendToExistingNote → 校验 → 删除笔记/牌组。
 * 运行：cd apps/desktop && node ./node_modules/tsx/dist/cli.mjs tests/manual-anki-e2e.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { addNewNote, appendToExistingNote, discoverEggrollsModel } from '../src/main/services/ankiService.ts';
import { addNoteWithProfile, buildFields, getBuiltinProfiles } from '../src/main/services/ankiProfileService.ts';
import { materializeProfileTemplates } from '../src/shared/types/ankiProfile.ts';

const ANKI_URL = process.env.ANKI_URL || 'http://localhost:8765';
const EVIDENCE_PATH = process.env.ANKI_E2E_EVIDENCE
  ? path.resolve(process.env.ANKI_E2E_EVIDENCE)
  : path.join(os.tmpdir(), 'sakurauta-anki-e2e-report.json');

async function anki(action, params = {}) {
  const response = await fetch(ANKI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, version: 6, params })
  });
  if (!response.ok) {
    throw new Error(`AnkiConnect HTTP ${response.status} (${action})`);
  }
  const payload = await response.json();
  if (payload.error) {
    throw new Error(`AnkiConnect ${action}: ${payload.error}`);
  }
  return payload.result;
}

function fieldsOf(note) {
  return Object.fromEntries(Object.entries(note.fields ?? {}).map(([key, value]) => [key, value?.value ?? '']));
}

const evidence = {
  startedAt: new Date().toISOString(),
  ankiUrl: ANKI_URL,
  ok: false
};

let deckName = '';
let noteId = null;
let copyNoteId = null;
let templateNoteId = null;
let genericNoteId = null;

try {
  evidence.ankiConnectVersion = await anki('version');

  const model = await discoverEggrollsModel(ANKI_URL, '');
  evidence.model = model;

  const styling = await anki('modelStyling', { modelName: model.modelName });
  evidence.cssHasSentFuriganaBold = String(styling?.css ?? '').includes('.SentFurigana b');
  assert.equal(evidence.cssHasSentFuriganaBold, true, '模型 CSS 缺少 .SentFurigana b 染色规则');

  const templates = JSON.stringify(await anki('modelTemplates', { modelName: model.modelName }));
  evidence.templateHasFuriganaFilter = templates.includes('furigana:SentFurigana');
  assert.equal(evidence.templateHasFuriganaFilter, true, '模型模板缺少 {{furigana:SentFuriganaN}}');

  deckName = `SakuraUta-E2E-${Date.now()}`;
  await anki('createDeck', { deck: deckName });

  const basePayload = {
    baseForm: '茄子',
    reading: 'なす',
    pos: '名詞',
    wordDefinition: '茄子的词典释义',
    songId: 'e2e-song',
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
    deckName,
    noteType: '',
    ankiConnectUrl: ANKI_URL,
    audioFilePath: '',
    audioStartSec: 0,
    audioEndSec: 1,
    songVolumeGain: 1
  };

  const added = await addNewNote(ANKI_URL, basePayload, '', model);
  noteId = added.noteId;
  evidence.added = added;

  const [note1] = await anki('notesInfo', { notes: [noteId] });
  const fields1 = fieldsOf(note1);
  evidence.fieldsAfterAdd = fields1;

  assert.equal(fields1.SentKanji1, '麻婆茄子');
  assert.equal(fields1.SentFurigana1, '麻婆[まーぼー] <b>茄子[なす]</b>');
  assert.equal(fields1.SentDefSC1, '麻婆茄子');
  assert.equal(fields1.VocabPoS, '名詞');
  assert.equal(fields1.SentAudio1, '');
  assert.equal(fields1.VocabDefSC, '茄子的词典释义');
  assert.equal(added.warnings.includes('新词未带释义（VocabDefSC 为空）'), false);
  assert.equal(added.warnings.includes('未在例句中找到目标词，已出卡但未高亮'), false);

  // 自定义字段模板：复制内置 5mdld profile 后逐字段等价；模板改写必须真实写入。
  const compareData = {
    baseForm: '茄子',
    reading: 'なす',
    pos: '名詞',
    wordDefinition: '茄子的词典释义',
    selectedLines: basePayload.selectedLines,
    audioFilename: '',
    fieldNames: model.fieldNames
  };
  const builtinProfile = getBuiltinProfiles()[0];
  const copiedProfile = materializeProfileTemplates(builtinProfile);
  const builtinBuilt = buildFields(builtinProfile, compareData);
  const copiedBuilt = buildFields(copiedProfile, compareData);
  const builtinComparable = structuredClone(builtinBuilt.fields);
  const copiedComparable = structuredClone(copiedBuilt.fields);
  delete builtinComparable.NoteID;
  delete copiedComparable.NoteID;
  assert.deepEqual(copiedComparable, builtinComparable, '复制 5mdld 后字段应与内置完全一致');
  evidence.copiedProfile = { templates: copiedProfile.templates, equivalent: true };

  copyNoteId = await addNoteWithProfile({
    url: ANKI_URL,
    deckName,
    modelName: model.modelName,
    profile: copiedProfile,
    fields: copiedBuilt.fields
  });
  const [copyNote] = await anki('notesInfo', { notes: [copyNoteId] });
  evidence.copiedNoteFields = fieldsOf(copyNote);
  assert.equal(evidence.copiedNoteFields.SentFurigana1, fields1.SentFurigana1);
  assert.equal(evidence.copiedNoteFields.SentKanji1, fields1.SentKanji1);

  const templateProfile = {
    ...copiedProfile,
    templates: { ...copiedProfile.templates, SentKanji1: '[{source}] {sentence}' }
  };
  const templateBuilt = buildFields(templateProfile, { ...compareData, sourceTitle: 'COLORS' });
  templateNoteId = await addNoteWithProfile({
    url: ANKI_URL,
    deckName,
    modelName: model.modelName,
    profile: templateProfile,
    fields: templateBuilt.fields
  });
  const [templateNote] = await anki('notesInfo', { notes: [templateNoteId] });
  evidence.templateNoteFields = fieldsOf(templateNote);
  assert.equal(evidence.templateNoteFields.SentKanji1, '[COLORS] 麻婆茄子');
  assert.equal(evidence.templateNoteFields.SentFurigana1, fields1.SentFurigana1);

  const appendPayload = {
    ...basePayload,
    selectedLines: [
      {
        time: 2,
        rawText: 'お茄子を食べた',
        translationText: '吃了茄子',
        tokens: [
          { surface: 'お', base: 'お' },
          { surface: '茄子', base: '茄子', reading: 'ナス' },
          { surface: 'を', base: 'を' },
          { surface: '食べた', base: '食べる', reading: 'タベタ' }
        ]
      }
    ]
  };

  const appendWarnings = await appendToExistingNote(ANKI_URL, noteId, appendPayload, '');
  evidence.appendWarnings = appendWarnings;

  const [note2] = await anki('notesInfo', { notes: [noteId] });
  const fields2 = fieldsOf(note2);
  evidence.fieldsAfterAppend = fields2;

  assert.equal(fields2.SentKanji1, '麻婆茄子', '追加不得覆盖已有槽位');
  assert.equal(fields2.SentKanji2, 'お茄子を食べた');
  assert.equal(fields2.SentFurigana2, 'お <b>茄子[なす]</b>を 食べた[たべた]');
  assert.equal(fields2.SentDefSC2, '吃了茄子');
  assert.deepEqual(appendWarnings, []);

  // 通用单槽 profile：用本机已有的 Okashi note type（Word/Reading/Sentences/Audio），
  // 验证 bold 高亮、Word/Reading 映射、标签与真实写入；不创建/修改任何笔记类型。
  const modelNames = await anki('modelNames');
  if (modelNames.includes('Okashi')) {
    const okashiFields = await anki('modelFieldNames', { modelName: 'Okashi' });
    const genericProfile = {
      schemaVersion: 1,
      kind: 'anki-note-type-profile',
      id: 'e2e-okashi',
      displayName: 'E2E Okashi',
      match: { modelName: '^Okashi$', requiredFields: ['Word', 'Sentences'] },
      roles: {
        word: { field: 'Word' },
        wordReading: { field: 'Reading' },
        sentence: { field: 'Sentences' },
        sentenceAudio: { field: 'Audio' }
      },
      highlight: { target: 'sentence', syntax: 'bold', wrap: 'b' },
      duplicate: { policy: 'skip' },
      tags: { fixed: ['okashi'] }
    };
    const built = buildFields(genericProfile, {
      baseForm: '茄子',
      reading: 'なす',
      selectedLines: basePayload.selectedLines,
      fieldNames: okashiFields
    });
    genericNoteId = await addNoteWithProfile({
      url: ANKI_URL,
      deckName,
      modelName: 'Okashi',
      profile: genericProfile,
      fields: built.fields
    });
    const [genericNote] = await anki('notesInfo', { notes: [genericNoteId] });
    const genericFields = fieldsOf(genericNote);
    evidence.generic = {
      modelName: 'Okashi',
      fields: genericFields,
      warnings: built.warnings,
      tags: genericNote.tags
    };
    assert.equal(genericFields.Word, '茄子');
    assert.equal(genericFields.Reading, 'なす');
    assert.match(genericFields.Sentences, /<b>茄子<\/b>/);
    assert.ok((genericNote.tags ?? []).includes('okashi'));
  } else {
    evidence.generic = { skipped: 'Okashi model not installed' };
  }

  evidence.ok = true;
} catch (error) {
  evidence.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  throw error;
} finally {
  const cleanup = { deletedNotes: false, deletedDeck: false, errors: [] };
  const noteIds = [noteId, copyNoteId, templateNoteId, genericNoteId].filter((id) => id !== null);
  if (noteIds.length > 0) {
    try {
      await anki('deleteNotes', { notes: noteIds });
      cleanup.deletedNotes = true;
    } catch (error) {
      cleanup.errors.push(`deleteNotes: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (deckName) {
    try {
      await anki('deleteDecks', { decks: [deckName], cardsToo: true });
      cleanup.deletedDeck = true;
    } catch (error) {
      cleanup.errors.push(`deleteDecks: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  evidence.cleanup = cleanup;
  evidence.finishedAt = new Date().toISOString();

  await fs.mkdir(path.dirname(EVIDENCE_PATH), { recursive: true });
  await fs.writeFile(EVIDENCE_PATH, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify(evidence, null, 2));
}
