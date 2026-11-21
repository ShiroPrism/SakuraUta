#!/usr/bin/env node
/**
 * Lyrics grammar sidecar v2 regression gate.
 *
 * Covers committed v2 fixtures, v1 rejection, repetition/shared occurrence
 * integrity, composed meaning coverage, overrides, scopes, projection
 * freshness, the five reader states, and cross-repository golden vectors.
 *
 * Environment independence:
 * - all filesystem mutations happen in a fresh os.tmpdir() fixture;
 * - the committed generator golden copy is the default source of truth;
 * - an optional LYRICS_GRAMMAR_GENERATOR_DIR (or --generator-dir) compares the
 *   same files from an external checkout, without embedding machine paths.
 *
 * Usage:
 *   pnpm check:lyrics-grammar
 *   pnpm check:lyrics-grammar --generator-dir <external-skill-dir>
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import Database from 'better-sqlite3';

import {
  LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION,
  LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA,
  LYRICS_GRAMMAR_FINGERPRINT_VERSION,
  LYRICS_GRAMMAR_LINE_ID_VERSION,
  LYRICS_GRAMMAR_MIN_REPETITION_CODE_POINTS,
  LYRICS_GRAMMAR_PROJECTION_VERSION,
  buildLrcTextProjection,
  codePointLength,
  grammarLineId,
  grammarSidecarInvalidMessage,
  sliceByCodePoint,
  validateGrammarAnalysisAgainstProjection,
  validateGrammarAnalysisV2
} from '../packages/core/src/lyrics-grammar.ts';
import { parseLrcWithStats } from '../packages/lyric-parser/src/lrc.ts';
import {
  deriveGrammarSidecarPath,
  readGrammarSidecar,
  retimeGrammarSidecarForTimelineEdit
} from '../apps/desktop/src/main/services/grammarSidecar.ts';
import { closeReadOnlyDbs, clearPathCaches } from '../apps/desktop/src/main/services/fileResolver.ts';
import { buildDisplayLyricLines } from '../apps/desktop/src/renderer/utils/lyricLines.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT = path.join(HERE, 'fixtures', 'lyrics-grammar');
const REPETITION_DIR = path.join(FIXTURE_ROOT, 'repetition');

const argv = process.argv.slice(2);
const generatorDirFlag = argv.indexOf('--generator-dir');
const OPTIONAL_GENERATOR_DIR =
  (generatorDirFlag >= 0 ? argv[generatorDirFlag + 1] : undefined) ?? process.env.LYRICS_GRAMMAR_GENERATOR_DIR?.trim();

const CATALOG = JSON.parse(await readFile(path.join(FIXTURE_ROOT, 'catalog.json'), 'utf8'));
const GENERATOR_GOLDEN = JSON.parse(await readFile(path.join(FIXTURE_ROOT, 'golden-vectors.json'), 'utf8'));
const GENERATOR_SCHEMA = JSON.parse(await readFile(path.join(FIXTURE_ROOT, 'schema-v2.json'), 'utf8'));

function fixturePath(relativePath) {
  return path.join(FIXTURE_ROOT, relativePath);
}

async function readFixture(relativePath) {
  return readFile(fixturePath(relativePath), 'utf8');
}

async function readFixtureJson(relativePath) {
  return JSON.parse(await readFixture(relativePath));
}

async function projectionForLrc(lrc, songId) {
  return buildLrcTextProjection({
    songId,
    lines: parseLrcWithStats(lrc, songId, { includeTitleLines: true }).lines
  });
}

function sourceRows(lrc) {
  return parseLrcWithStats(lrc, 'reference').lines;
}

function segmentsForLines(analysis, lineIndexes) {
  return lineIndexes.map((index) => {
    const line = analysis.lines[index];
    return {
      lineId: line.lineId,
      start: 0,
      end: codePointLength(line.text),
      text: line.text
    };
  });
}

function attachMeaning(analysis, block, lineIndexes, text = '整段意思') {
  const suffix = block.blockId.slice(2);
  const occurrenceId = `muo_${suffix}`;
  analysis.meaningUnits.push({
    meaningUnitId: `mu_${suffix}`,
    text,
    labels: [],
    confidence: 0.9,
    occurrences: [
      {
        occurrenceId,
        blockId: block.blockId,
        sourceSegments: segmentsForLines(analysis, lineIndexes)
      }
    ]
  });
  block.meaning = { parts: [{ meaningUnitOccurrenceId: occurrenceId }] };
}

function addBlock(analysis, blockId, lineIndexes) {
  const block = {
    blockId,
    lineIds: lineIndexes.map((index) => analysis.lines[index].lineId),
    startTimeMs: analysis.lines[Math.min(...lineIndexes)].timeMs,
    endTimeMs: analysis.lines[Math.max(...lineIndexes)].timeMs,
    meaning: { parts: [] },
    labels: [],
    confidence: 0.9
  };
  analysis.blocks.push(block);
  attachMeaning(analysis, block, lineIndexes);
  return block;
}

function attachSharedMeaning(analysis, unitId, entries, text = '共享段落的完整意思') {
  const occurrences = entries.map(({ block, lineIndexes }) => {
    const occurrenceId = `muo_${unitId}_${block.blockId.slice(2)}`;
    block.meaning = { parts: [{ meaningUnitOccurrenceId: occurrenceId }] };
    return {
      occurrenceId,
      blockId: block.blockId,
      sourceSegments: segmentsForLines(analysis, lineIndexes)
    };
  });
  analysis.meaningUnits.push({
    meaningUnitId: unitId,
    text,
    labels: [],
    confidence: 0.9,
    occurrences
  });
}

async function makeEdgeAnalysis(options = {}) {
  const lrc = options.lrc ?? '[00:01.00]abcdefghabcdefgh\n[00:02.00]middle!!\n[00:03.00]abcdefghabcdefgh\n';
  const songId = options.songId ?? 'Fixture - V2 Edge';
  const projection = await projectionForLrc(lrc, songId);
  const analysis = {
    schema: 'sakurauta.lyrics-grammar-analysis',
    schemaVersion: 2,
    source: {
      lrcFile: 'source.lrc',
      songId,
      sourceLanguages: ['ja'],
      lineCount: projection.lineCount,
      lrcProjectionHash: projection.lrcProjectionHash
    },
    lines: projection.lines.map((line) => ({
      lineId: line.lineId,
      sourceOrder: line.sourceOrder,
      timeMs: line.timeMs,
      text: line.text,
      fingerprint: line.fingerprint,
      role: 'text',
      language: 'ja'
    })),
    repetitionGroups: [],
    meaningUnits: [],
    blocks: [],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: [],
    extensions: { learnerLanguage: 'zh-CN' }
  };
  addBlock(analysis, 'b_first', [0]);
  addBlock(analysis, 'b_middle', [1]);
  addBlock(analysis, 'b_last', [2]);
  analysis.meaningUnits = [];
  attachSharedMeaning(analysis, 'mu_shared', [
    { block: analysis.blocks[0], lineIndexes: [0] },
    { block: analysis.blocks[2], lineIndexes: [2] }
  ]);
  attachMeaning(analysis, analysis.blocks[1], [1], '中间段意思');
  analysis.repetitionGroups = [
    {
      repetitionId: 'rep_shared',
      occurrences: [
        {
          occurrenceId: 'repo_first',
          blockId: 'b_first',
          sourceSegments: segmentsForLines(analysis, [0])
        },
        {
          occurrenceId: 'repo_last',
          blockId: 'b_last',
          sourceSegments: segmentsForLines(analysis, [2])
        }
      ]
    }
  ];
  analysis.phrases = [
    {
      phraseId: 'p_shared',
      kind: 'phrase',
      surface: 'abcdefgh',
      role: 'theme',
      labels: [],
      explanation: '共享短语',
      confidence: 0.9,
      occurrences: [
        {
          occurrenceId: 'po_first',
          blockId: 'b_first',
          sourceSegments: [{ lineId: analysis.lines[0].lineId, start: 0, end: 8, text: 'abcdefgh' }]
        },
        {
          occurrenceId: 'po_last',
          blockId: 'b_last',
          sourceSegments: [{ lineId: analysis.lines[2].lineId, start: 0, end: 8, text: 'abcdefgh' }]
        }
      ]
    }
  ];
  return analysis;
}

async function validateCase(caseSpec) {
  const lrc = await readFixture(caseSpec.source);
  const sidecar = JSON.parse(await readFixture(caseSpec.sidecar));
  const projection = await projectionForLrc(lrc, sidecar.source.songId);
  const schemaResult = validateGrammarAnalysisV2(sidecar);
  assert.equal(schemaResult.ok, true, `${caseSpec.id}: Schema v2 must accept`);
  const referenceResult = await validateGrammarAnalysisAgainstProjection({
    analysis: schemaResult.value,
    projection,
    lrcFile: 'source.lrc'
  });
  assert.deepEqual(referenceResult, { status: 'ready' }, `${caseSpec.id}: cross-reference must be ready`);
  assert.equal(projection.lineCount, caseSpec.expectedProjection.lineCount);
  assert.equal(projection.lrcProjectionHash, caseSpec.expectedProjection.lrcProjectionHash);
  assert.deepEqual(
    projection.lines.map((line) => line.lineId),
    caseSpec.expectedProjection.lineIds
  );
  assert.deepEqual(
    sidecar.blocks.map((block) => block.blockId),
    caseSpec.expectedBlockIds
  );
  assert.deepEqual(
    sidecar.phrases.map((phrase) => phrase.phraseId),
    caseSpec.expectedPhraseIds
  );
  return { lrc, sidecar, projection };
}

async function validateGeneratorFixture(fixtureDir) {
  const lrc = await readFile(path.join(fixtureDir, 'source.lrc'), 'utf8');
  const sidecar = JSON.parse(await readFile(path.join(fixtureDir, 'sidecar.json'), 'utf8'));
  const schemaResult = validateGrammarAnalysisV2(sidecar);
  assert.equal(schemaResult.ok, true, `${path.basename(fixtureDir)}: generator sidecar must pass Schema v2`);
  const projection = await projectionForLrc(lrc, sidecar.source.songId);
  const referenceResult = await validateGrammarAnalysisAgainstProjection({
    analysis: schemaResult.value,
    projection,
    lrcFile: 'source.lrc'
  });
  assert.deepEqual(
    referenceResult,
    { status: 'ready' },
    `${path.basename(fixtureDir)}: generator sidecar must pass the app contract`
  );
}

async function createReadServiceFixture({ lrc, sidecar = null, textName = 'source.lrc', mediaKind = 'audio' }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'okashi-grammar-validation-'));
  const musicDir = path.join(dir, 'library', 'nested');
  await mkdir(musicDir, { recursive: true });
  const textPath = path.join(musicDir, textName);
  await writeFile(textPath, lrc, 'utf8');
  if (sidecar !== null && !existsSync(deriveGrammarSidecarPath(textPath))) {
    await writeFile(
      deriveGrammarSidecarPath(textPath),
      typeof sidecar === 'string' ? sidecar : `${JSON.stringify(sidecar, null, 2)}\n`,
      'utf8'
    );
  }

  const songId = sidecar && typeof sidecar === 'object' ? sidecar.source.songId : 'fixture-song';
  const dbPath = path.join(dir, 'fixture.sqlite');
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE song_state (
      song_id TEXT PRIMARY KEY,
      text_path TEXT,
      media_kind TEXT NOT NULL DEFAULT 'audio'
    );
  `);
  db.prepare('INSERT INTO song_state (song_id, text_path, media_kind) VALUES (?, ?, ?)').run(
    songId,
    textPath,
    mediaKind
  );
  db.close();

  return {
    dir,
    dbPath,
    songId,
    textPath,
    sidecarPath: deriveGrammarSidecarPath(textPath),
    cleanup: async () => {
      closeReadOnlyDbs();
      clearPathCaches();
      await rm(dir, { recursive: true, force: true });
    }
  };
}

function formatLrcTimestamp(timeMs, precision) {
  const totalSeconds = Math.floor(timeMs / 1000);
  const milliseconds = timeMs % 1000;
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  if (precision === 0) {
    return `[${minutes}:${seconds}]`;
  }
  const fraction = String(milliseconds).padStart(3, '0').slice(0, precision);
  return `[${minutes}:${seconds}.${fraction}]`;
}

function shiftLrcTimestamps(lrc, deltaMs) {
  return lrc.replace(/\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]/g, (_token, minutes, seconds, fraction) => {
    const precision = fraction?.length ?? 0;
    const timeMs =
      (Number(minutes) * 60 + Number(seconds)) * 1000 + Number((fraction ?? '0').padEnd(3, '0').slice(0, 3));
    return formatLrcTimestamp(timeMs + deltaMs, precision);
  });
}

test('committed fixtures satisfy Schema v2 and projection references', async () => {
  for (const caseSpec of CATALOG.cases) {
    await validateCase(caseSpec);
  }
});

test('fixture coverage: four languages and every required structural case', () => {
  const ids = new Set(CATALOG.cases.map((item) => item.id));
  for (const required of [
    'ja-cross-line',
    'ko-politeness',
    'zh-conversational',
    'en-enjambment',
    'unicode-duplicate',
    'same-timestamp-third-row',
    'repetition'
  ]) {
    assert.ok(ids.has(required), `missing fixture: ${required}`);
  }
  const languages = new Set(CATALOG.cases.map((item) => item.language));
  assert.deepEqual([...languages].sort(), ['en', 'ja', 'ko', 'zh']);
});

test('overlapping blocks, one line in multiple blocks, and one canonical phrase with per-block occurrences', async () => {
  const { sidecar } = await validateCase(CATALOG.cases.find((item) => item.id === 'ja-cross-line'));
  const line = sidecar.lines[2];
  const containingBlocks = sidecar.blocks.filter((block) => block.lineIds.includes(line.lineId));
  assert.deepEqual(
    containingBlocks.map((block) => block.blockId),
    ['b_sentence', 'b_memory']
  );
  const crossLinePhrase = sidecar.phrases.find((phrase) => phrase.phraseId === 'p_promise');
  assert.equal(crossLinePhrase.occurrences[0].sourceSegments.length, 2);
  const sharedPhrase = sidecar.phrases.find((phrase) => phrase.phraseId === 'p_remember');
  assert.deepEqual(
    sharedPhrase.occurrences.map((occurrence) => occurrence.blockId),
    ['b_sentence', 'b_memory']
  );
});

test('line identity: repeated text across timestamps and same-timestamp source/translation', async () => {
  const repeated = await projectionForLrc('[00:01.00]同じ\n[00:02.00]同じ\n', 'repeat-song');
  assert.equal(repeated.lines[0].text, repeated.lines[1].text);
  assert.notEqual(repeated.lines[0].lineId, repeated.lines[1].lineId);
  const sameTimeOrdinal = await grammarLineId({
    songId: 'repeat-song',
    timeMs: 1000,
    sameTimestampOrdinal: 1,
    text: '同じ'
  });
  assert.notEqual(repeated.lines[0].lineId, sameTimeOrdinal);

  const bilingual = await projectionForLrc(
    '[00:01.00]君を想う\n[00:01.00]I miss you\n[00:02.00]夢を見る\n',
    'bilingual-song'
  );
  assert.deepEqual(
    bilingual.lines.map((line) => line.text),
    ['君を想う', '夢を見る']
  );

  const display = buildDisplayLyricLines([
    { time: 1, rawText: '君を想う', endTime: null },
    { time: 1, rawText: 'I miss you', endTime: null },
    { time: 2, rawText: '夢を見る', endTime: null }
  ]);
  assert.deepEqual(
    display.map((line) => [line.rawText, line.translationText]),
    [
      ['君を想う', 'I miss you'],
      ['夢を見る', undefined]
    ]
  );
});

test('timed title line: grammar projection keeps it while display lyrics hide it', async () => {
  const lrc = '[00:00.00]Artist - Song\n[00:01.00]君を想う\n';
  const grammar = await projectionForLrc(lrc, 'Artist - Song');
  assert.deepEqual(
    grammar.lines.map((line) => line.text),
    ['Artist - Song', '君を想う']
  );
  const display = parseLrcWithStats(lrc, 'Artist - Song').lines;
  assert.deepEqual(
    display.map((line) => line.rawText),
    ['君を想う']
  );
});

test('Unicode ranges use code points and reject lookalike UTF-16 offsets', async () => {
  const lrc = await readFixture('unicode-duplicate/source.lrc');
  const { sidecar } = await validateCase(CATALOG.cases.find((item) => item.id === 'unicode-duplicate'));
  const line = sidecar.lines[0];
  assert.ok(line.text.includes('e\u0301'), 'fixture must retain the combining sequence');
  assert.equal(codePointLength('😀'), 1);
  assert.equal(codePointLength('e\u0301'), 2);
  assert.equal(sliceByCodePoint('😀e\u0301', 0, 1), '😀');
  assert.equal(sliceByCodePoint('😀e\u0301', 1, 3), 'e\u0301');
  assert.deepEqual(
    line.languageSpans.map((span) => [span.start, span.end]),
    [
      [0, 1],
      [1, 3]
    ]
  );

  const broken = structuredClone(sidecar);
  broken.phrases[0].occurrences[0].sourceSegments[0].end = 2;
  const projection = await projectionForLrc(lrc, sidecar.source.songId);
  const result = await validateGrammarAnalysisAgainstProjection({
    analysis: broken,
    projection,
    lrcFile: 'source.lrc'
  });
  assert.equal(result.status, 'invalid');
  assert.equal(result.code, 'reference-invalid');
});

test('v2 structure failures: malformed group equality, shared occurrence drift, meaning gaps, scopes, overrides', async () => {
  const edge = await makeEdgeAnalysis();
  assert.equal(validateGrammarAnalysisV2(edge).ok, true);

  const missing = structuredClone(edge);
  missing.phrases[0].occurrences.pop();
  const missingResult = validateGrammarAnalysisV2(missing);
  assert.equal(missingResult.ok, false);
  assert.equal(missingResult.issue.keyword, 'shared-occurrence-incomplete');

  const mismatch = structuredClone(edge);
  mismatch.phrases[0].occurrences[1].sourceSegments[0] = {
    lineId: mismatch.lines[2].lineId,
    start: 8,
    end: 16,
    text: 'abcdefgh'
  };
  const mismatchResult = validateGrammarAnalysisV2(mismatch);
  assert.equal(mismatchResult.ok, false);
  assert.equal(mismatchResult.issue.keyword, 'shared-occurrence-mismatch');

  const repetition = await readFixtureJson('repetition/sidecar.json');
  const unequalGroup = structuredClone(repetition);
  const group = unequalGroup.repetitionGroups[0];
  const lastSegmentIndex = group.occurrences[1].sourceSegments.length - 1;
  group.occurrences[1].sourceSegments[lastSegmentIndex] = {
    ...group.occurrences[1].sourceSegments[lastSegmentIndex],
    end: 3,
    text: '同じ約'
  };
  const groupResult = validateGrammarAnalysisV2(unequalGroup);
  assert.equal(groupResult.ok, false);
  assert.equal(groupResult.issue.keyword, 'repetition-text-mismatch');

  const coverage = structuredClone(repetition);
  coverage.blocks[0].meaning.parts.pop();
  const coverageResult = validateGrammarAnalysisV2(coverage);
  assert.equal(coverageResult.ok, false);
  assert.equal(coverageResult.issue.keyword, 'meaning-coverage-gap');

  const scope = structuredClone(repetition);
  scope.grammarNotes[0].scope.blockIds.push('b_missing');
  const scopeResult = validateGrammarAnalysisV2(scope);
  assert.equal(scopeResult.ok, false);
  assert.equal(scopeResult.issue.keyword, 'unresolved-block');

  const override = structuredClone(repetition);
  override.phrases[0].occurrences[2].semanticOverride.reason = '   ';
  const overrideResult = validateGrammarAnalysisV2(override);
  assert.equal(overrideResult.ok, false);
  assert.equal(overrideResult.issue.keyword, 'empty-override-reason');

  const duplicateId = structuredClone(repetition);
  duplicateId.meaningUnits[0].meaningUnitId = duplicateId.phrases[0].phraseId;
  const duplicateResult = validateGrammarAnalysisV2(duplicateId);
  assert.equal(duplicateResult.ok, false);
  assert.equal(duplicateResult.issue.keyword, 'duplicate-id');
});

test('repetition v2 fixture: three shared occurrences, changed tails, override, notes and relations', async () => {
  const lrc = await readFile(path.join(REPETITION_DIR, 'source.lrc'), 'utf8');
  const sidecar = JSON.parse(await readFile(path.join(REPETITION_DIR, 'sidecar.json'), 'utf8'));
  const schemaResult = validateGrammarAnalysisV2(sidecar);
  assert.equal(schemaResult.ok, true);
  const projection = await projectionForLrc(lrc, sidecar.source.songId);
  assert.deepEqual(
    await validateGrammarAnalysisAgainstProjection({
      analysis: schemaResult.value,
      projection,
      lrcFile: 'source.lrc'
    }),
    { status: 'ready' }
  );

  const sharedPhrase = sidecar.phrases.find(
    (phrase) => phrase.phraseId === GENERATOR_GOLDEN.v2.repetitionFixture.sharedPhraseId
  );
  assert.equal(sharedPhrase.occurrences.length, GENERATOR_GOLDEN.v2.repetitionFixture.sharedPrefixOccurrences);
  assert.equal(
    sharedPhrase.occurrences.filter((occurrence) => occurrence.blockId !== 'b_repeat1').length,
    GENERATOR_GOLDEN.v2.repetitionFixture.changedTailOccurrences
  );
  assert.equal(sharedPhrase.occurrences[2].semanticOverride.reason.length > 0, true);
  assert.ok(sidecar.repetitionGroups.length >= 2);
  assert.ok(sidecar.grammarNotes.some((note) => note.scope.blockIds.length === 3));
  assert.ok(
    sidecar.relations.some((relation) => relation.relationId === GENERATOR_GOLDEN.v2.repetitionFixture.sharedRelationId)
  );
});

test('invalid fixtures: v1 rejection, HTML, dangling references, and block/time mismatch fail closed', async () => {
  const jaCase = await validateCase(CATALOG.cases.find((item) => item.id === 'ja-cross-line'));
  const thirdRowCase = await validateCase(CATALOG.cases.find((item) => item.id === 'same-timestamp-third-row'));

  const malformed = await readFixture('invalid/malformed.json');
  assert.throws(() => JSON.parse(malformed), SyntaxError);

  const v1 = JSON.parse(await readFixture('invalid/schema-version.json'));
  assert.equal(v1.schemaVersion, 1);
  const v1Result = validateGrammarAnalysisV2(v1);
  assert.equal(v1Result.ok, false);
  assert.equal(v1Result.issue.keyword, 'unsupported-schema-version');

  for (const fileName of ['html-text.json', 'references.json']) {
    const parsed = JSON.parse(await readFixture(`invalid/${fileName}`));
    const result = validateGrammarAnalysisV2(parsed);
    assert.equal(result.ok, false, `${fileName} must fail Schema v2 validation`);
  }

  const badReferences = JSON.parse(await readFixture('invalid/references.json'));
  const result = await validateGrammarAnalysisAgainstProjection({
    analysis: badReferences,
    projection: jaCase.projection,
    lrcFile: 'source.lrc'
  });
  assert.deepEqual(result, { status: 'invalid', code: 'reference-invalid' });

  const thirdRowReferences = JSON.parse(await readFixture('invalid/third-row-duplicate.json'));
  const thirdRowResult = await validateGrammarAnalysisAgainstProjection({
    analysis: thirdRowReferences,
    projection: thirdRowCase.projection,
    lrcFile: 'source.lrc'
  });
  assert.deepEqual(thirdRowResult, { status: 'invalid', code: 'reference-invalid' });
});

test('translation regression: original rows unchanged; changed translations keep hash and stay ready', async () => {
  const ja = CATALOG.cases.find((item) => item.id === 'ja-cross-line');
  const source = await readFixture(ja.source);
  const translated = await readFixture(ja.translated);
  const sourceProjection = await projectionForLrc(source, 'Fixture - Japanese Promise');
  const translatedProjection = await projectionForLrc(translated, 'Fixture - Japanese Promise');
  assert.equal(sourceProjection.lrcProjectionHash, translatedProjection.lrcProjectionHash);
  assert.deepEqual(
    translatedProjection.lines.map((line) => [line.timeMs, line.text]),
    sourceProjection.lines.map((line) => [line.timeMs, line.text])
  );
  const sourceRowsOnly = sourceRows(source);
  const bilingualRows = sourceRows(translated);
  assert.equal(bilingualRows.length, sourceRowsOnly.length * 2);
  const expectedTranslations = ['你给我的', '那个小小的约定', '我至今仍记得', '你给我的'];
  for (const [index, sourceRow] of sourceRowsOnly.entries()) {
    const original = bilingualRows[index * 2];
    const translation = bilingualRows[index * 2 + 1];
    assert.equal(original.time, sourceRow.time);
    assert.equal(original.rawText, sourceRow.rawText);
    assert.equal(translation.time, sourceRow.time);
    assert.equal(translation.rawText, expectedTranslations[index]);
  }
  assert.deepEqual(
    source.split(/\r?\n/).slice(0, 2),
    translated.split(/\r?\n/).slice(0, 2),
    'LRC metadata tags must be unchanged'
  );
  assert.equal(
    `sha256:${createHash('sha256').update(translated, 'utf8').digest('hex')}`,
    ja.translationBaselineSha256,
    'accepted translation baseline must not drift'
  );

  const fixture = await createReadServiceFixture({
    lrc: translated,
    sidecar: JSON.parse(await readFixture(ja.sidecar))
  });
  try {
    const sidecar = JSON.parse(await readFixture(ja.sidecar));
    const before = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: fixture.songId });
    assert.equal(before.status, 'ready');
    assert.equal(sidecar.source.lrcProjectionHash, before.projectionHash);

    const changedTranslation = translated.replace('你给我的', '我给你的');
    assert.notEqual(changedTranslation, translated);
    await writeFile(fixture.textPath, changedTranslation, 'utf8');
    const after = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: fixture.songId });
    assert.equal(after.status, 'ready');
    assert.equal(after.projectionHash, before.projectionHash);
  } finally {
    await fixture.cleanup();
  }
});

test('reader five states: ready / missing / invalid / partial+unmatched / unsupported are non-blocking results', async () => {
  const ja = CATALOG.cases.find((item) => item.id === 'ja-cross-line');
  const source = await readFixture(ja.source);
  const sidecar = JSON.parse(await readFixture(ja.sidecar));

  const ready = await createReadServiceFixture({ lrc: source, sidecar });
  const missing = await createReadServiceFixture({ lrc: source });
  const invalid = await createReadServiceFixture({ lrc: source, sidecar: '{not json' });
  const partial = await createReadServiceFixture({ lrc: await readFixture('ja-cross-line/stale-source.lrc'), sidecar });
  const unmatched = await createReadServiceFixture({
    lrc: '[00:01.00]全く違う\n[00:03.00]別の歌詞\n[00:05.00]全然違う\n[00:07.00]別の言葉\n',
    sidecar
  });
  const unsupportedVideo = await createReadServiceFixture({ lrc: source, sidecar, mediaKind: 'video' });
  const unsupportedNonLrc = await createReadServiceFixture({ lrc: source, sidecar, textName: 'song.ass' });

  try {
    const readyResult = await readGrammarSidecar({ dbPath: ready.dbPath, songId: ready.songId });
    assert.equal(readyResult.status, 'ready');

    const missingResult = await readGrammarSidecar({ dbPath: missing.dbPath, songId: missing.songId });
    assert.equal(missingResult.status, 'missing');
    assert.match(missingResult.projectionHash, /^sha256:[0-9a-f]{64}$/);

    const invalidResult = await readGrammarSidecar({ dbPath: invalid.dbPath, songId: invalid.songId });
    assert.equal(invalidResult.status, 'invalid');
    assert.equal(invalidResult.code, 'json-parse');

    const partialResult = await readGrammarSidecar({ dbPath: partial.dbPath, songId: partial.songId });
    assert.equal(partialResult.status, 'ready');
    assert.equal(partialResult.alignment, 'partial');

    const unmatchedResult = await readGrammarSidecar({ dbPath: unmatched.dbPath, songId: unmatched.songId });
    assert.equal(unmatchedResult.status, 'unmatched');
    assert.match(unmatchedResult.expected, /^sha256:/);
    assert.match(unmatchedResult.actual, /^sha256:/);

    assert.deepEqual(await readGrammarSidecar({ dbPath: unsupportedVideo.dbPath, songId: unsupportedVideo.songId }), {
      status: 'unsupported',
      reason: 'video'
    });
    assert.deepEqual(await readGrammarSidecar({ dbPath: unsupportedNonLrc.dbPath, songId: unsupportedNonLrc.songId }), {
      status: 'unsupported',
      reason: 'non-lrc'
    });

    for (const result of [missingResult, invalidResult, partialResult, unmatchedResult]) {
      assert.ok(result && typeof result.status === 'string');
    }

    const displayLines = buildDisplayLyricLines(
      parseLrcWithStats(await readFixture('ja-cross-line/source.lrc'), 'fixture-song').lines.map((line) => ({
        ...line,
        endTime: null
      }))
    );
    assert.equal(displayLines.length, 4, 'lyrics display does not depend on sidecar state');
    assert.equal(displayLines[0].rawText, '君がくれた');
  } finally {
    await Promise.all([
      ready.cleanup(),
      missing.cleanup(),
      invalid.cleanup(),
      partial.cleanup(),
      unmatched.cleanup(),
      unsupportedVideo.cleanup(),
      unsupportedNonLrc.cleanup()
    ]);
  }
});

test('reader rejects v1 before Schema v2 validation with the explicit Chinese diagnostic', async () => {
  const source = await readFixture('ja-cross-line/source.lrc');
  const v1 = JSON.parse(await readFixture('invalid/schema-version.json'));
  const fixture = await createReadServiceFixture({ lrc: source, sidecar: v1 });
  try {
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: fixture.songId });
    assert.deepEqual(result, {
      status: 'invalid',
      code: 'unsupported-schema-version',
      message: '语法分析文件是旧版 v1，请重新生成 Schema v2 文件。'
    });
    assert.equal(grammarSidecarInvalidMessage('unsupported-schema-version'), result.message);
  } finally {
    await fixture.cleanup();
  }
});

test('reader accepts repetition v2 and keeps malformed v2 non-blocking', async () => {
  const lrc = await readFile(path.join(REPETITION_DIR, 'source.lrc'), 'utf8');
  const sidecar = JSON.parse(await readFile(path.join(REPETITION_DIR, 'sidecar.json'), 'utf8'));
  const ready = await createReadServiceFixture({ lrc, sidecar });
  const invalidSidecar = structuredClone(sidecar);
  invalidSidecar.phrases[0].occurrences.pop();
  const invalid = await createReadServiceFixture({ lrc, sidecar: invalidSidecar });
  try {
    const readyResult = await readGrammarSidecar({ dbPath: ready.dbPath, songId: ready.songId });
    assert.equal(readyResult.status, 'ready');
    assert.equal(readyResult.analysis.phrases[0].occurrences.length, 3);

    const invalidResult = await readGrammarSidecar({ dbPath: invalid.dbPath, songId: invalid.songId });
    assert.equal(invalidResult.status, 'invalid');
    assert.equal(invalidResult.code, 'schema-invalid');
    const display = buildDisplayLyricLines(
      parseLrcWithStats(lrc, sidecar.source.songId).lines.map((line) => ({ ...line, endTime: null }))
    );
    assert.ok(display.length > 0, 'lyrics remain available when the sidecar is invalid');
  } finally {
    await ready.cleanup();
    await invalid.cleanup();
  }
});

test('timeline-only retime: ready sidecar stays ready after a global timestamp shift', async () => {
  const lrc = await readFixture('ja-cross-line/source.lrc');
  const sidecar = await readFixtureJson('ja-cross-line/sidecar.json');
  const fixture = await createReadServiceFixture({ lrc, sidecar });
  try {
    const beforeLines = parseLrcWithStats(lrc, fixture.songId, { includeTitleLines: true }).lines;
    const afterLines = beforeLines.map((line) => ({ ...line, time: line.time + 0.5 }));
    const beforeProjection = await buildLrcTextProjection({ songId: fixture.songId, lines: beforeLines });
    const afterProjection = await buildLrcTextProjection({ songId: fixture.songId, lines: afterLines });

    const retimed = await retimeGrammarSidecarForTimelineEdit({
      textPath: fixture.textPath,
      beforeProjection,
      afterProjection
    });
    assert.equal(retimed.status, 'retimed');
    assert.equal(retimed.projectionHash, afterProjection.lrcProjectionHash);

    await writeFile(fixture.textPath, shiftLrcTimestamps(lrc, 500), 'utf8');
    const read = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: fixture.songId });
    assert.equal(read.status, 'ready');
    if (read.status === 'ready') {
      assert.deepEqual(
        read.analysis.lines.map((line) => line.timeMs),
        afterLines.map((line) => Math.round(line.time * 1000))
      );
      assert.equal(read.analysis.blocks[0].blockId, sidecar.blocks[0].blockId);
      assert.equal(read.analysis.meaningUnits[0].text, sidecar.meaningUnits[0].text);
      assert.notEqual(read.analysis.lines[0].lineId, sidecar.lines[0].lineId);
    }
  } finally {
    await fixture.cleanup();
  }
});

test('timeline-only retime: text change is skipped; stale-hash same-text is reanchored and retimed', async () => {
  const lrc = await readFixture('ja-cross-line/source.lrc');
  const sidecar = await readFixtureJson('ja-cross-line/sidecar.json');
  const beforeLines = parseLrcWithStats(lrc, sidecar.source.songId, { includeTitleLines: true }).lines;
  const beforeProjection = await buildLrcTextProjection({
    songId: sidecar.source.songId,
    lines: beforeLines
  });

  const textChanged = beforeLines.map((line, index) => (index === 0 ? { ...line, rawText: `${line.rawText}!` } : line));
  const textChangedProjection = await buildLrcTextProjection({
    songId: sidecar.source.songId,
    lines: textChanged
  });
  const textFixture = await createReadServiceFixture({ lrc, sidecar });
  try {
    const rawBefore = await readFile(textFixture.sidecarPath, 'utf8');
    const result = await retimeGrammarSidecarForTimelineEdit({
      textPath: textFixture.textPath,
      beforeProjection,
      afterProjection: textChangedProjection
    });
    assert.deepEqual(result, { status: 'skipped', reason: 'source-text-changed' });
    assert.equal(await readFile(textFixture.sidecarPath, 'utf8'), rawBefore);
  } finally {
    await textFixture.cleanup();
  }

  const staleSidecar = structuredClone(sidecar);
  staleSidecar.source.lrcProjectionHash = `sha256:${'0'.repeat(64)}`;
  const staleFixture = await createReadServiceFixture({ lrc, sidecar: staleSidecar });
  try {
    const shiftedLines = beforeLines.map((line) => ({ ...line, time: line.time + 0.5 }));
    const afterProjection = await buildLrcTextProjection({
      songId: sidecar.source.songId,
      lines: shiftedLines
    });
    const rawBefore = await readFile(staleFixture.sidecarPath, 'utf8');
    const result = await retimeGrammarSidecarForTimelineEdit({
      textPath: staleFixture.textPath,
      beforeProjection,
      afterProjection
    });
    assert.equal(result.status, 'retimed');
    assert.equal(result.projectionHash, afterProjection.lrcProjectionHash);
    assert.notEqual(await readFile(staleFixture.sidecarPath, 'utf8'), rawBefore);
    await writeFile(staleFixture.textPath, shiftLrcTimestamps(lrc, 500), 'utf8');
    const reread = await readGrammarSidecar({ dbPath: staleFixture.dbPath, songId: staleFixture.songId });
    assert.equal(reread.status, 'ready');
    if (reread.status === 'ready') {
      assert.equal(reread.alignment, 'exact');
    }
  } finally {
    await staleFixture.cleanup();
  }
});

test('timeline-only retime: partial sidecar is skipped without writing', async () => {
  const lrc = await readFixture('ja-cross-line/stale-source.lrc');
  const sidecar = await readFixtureJson('ja-cross-line/sidecar.json');
  const beforeLines = parseLrcWithStats(lrc, sidecar.source.songId, { includeTitleLines: true }).lines;
  const beforeProjection = await buildLrcTextProjection({
    songId: sidecar.source.songId,
    lines: beforeLines
  });
  const afterProjection = await buildLrcTextProjection({
    songId: sidecar.source.songId,
    lines: beforeLines.map((line) => ({ ...line, time: line.time + 0.5 }))
  });
  const fixture = await createReadServiceFixture({ lrc, sidecar });
  try {
    const rawBefore = await readFile(fixture.sidecarPath, 'utf8');
    const result = await retimeGrammarSidecarForTimelineEdit({
      textPath: fixture.textPath,
      beforeProjection,
      afterProjection
    });
    assert.deepEqual(result, { status: 'skipped', reason: 'partial' });
    assert.equal(await readFile(fixture.sidecarPath, 'utf8'), rawBefore);
  } finally {
    await fixture.cleanup();
  }
});

test('cross-repository golden vectors and generator fixtures match SakuraUta core exactly', async () => {
  assert.deepEqual(
    LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA,
    GENERATOR_SCHEMA,
    'the embedded @okashi/core Schema v2 differs from the committed generator schema'
  );
  assert.deepEqual(GENERATOR_GOLDEN.contractVersions, {
    projection: LYRICS_GRAMMAR_PROJECTION_VERSION,
    lineId: LYRICS_GRAMMAR_LINE_ID_VERSION,
    fingerprint: LYRICS_GRAMMAR_FINGERPRINT_VERSION,
    sidecar: LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION,
    isolation: 2,
    semanticAudit: 1,
    repetitionCandidates: 1,
    minimumRepetitionCodePoints: LYRICS_GRAMMAR_MIN_REPETITION_CODE_POINTS
  });
  assert.equal(GENERATOR_GOLDEN.v2.analysisSchemaVersion, LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION);
  assert.equal(GENERATOR_GOLDEN.v2.repetition.minimumCodePoints, LYRICS_GRAMMAR_MIN_REPETITION_CODE_POINTS);

  for (const vector of GENERATOR_GOLDEN.fixtures) {
    const projection = await projectionForLrc(vector.lrc, vector.songId);
    assert.equal(projection.lrcProjectionHash, vector.lrcProjectionHash, `${vector.name}: projection hash`);
    assert.deepEqual(
      projection.lines.map((line) => ({
        sourceOrder: line.sourceOrder,
        timeMs: line.timeMs,
        sameTimestampOrdinal: line.sameTimestampOrdinal,
        text: line.text,
        lineId: line.lineId,
        fingerprint: line.fingerprint
      })),
      vector.lines,
      `${vector.name}: line identity golden`
    );
    for (const segment of vector.segments ?? []) {
      const line = projection.lines[segment.lineIndex];
      assert.equal(
        sliceByCodePoint(line.text, segment.start, segment.end),
        segment.text,
        `${vector.name}: Unicode segment`
      );
    }
  }

  if (!OPTIONAL_GENERATOR_DIR) {
    console.log('ℹ Cross-repository generator checkout not provided; compared against the committed golden copy.');
    return;
  }

  const externalFixturesDir = path.join(OPTIONAL_GENERATOR_DIR, 'fixtures');
  const externalSchemaPath = path.join(OPTIONAL_GENERATOR_DIR, 'schema', 'v2', 'lyrics-grammar-analysis.schema.json');
  const externalGoldenPath = path.join(externalFixturesDir, 'golden-vectors.json');
  assert.ok(existsSync(externalSchemaPath), `optional generator schema not found: ${externalSchemaPath}`);
  assert.ok(existsSync(externalGoldenPath), `optional generator golden not found: ${externalGoldenPath}`);
  assert.deepEqual(
    JSON.parse(await readFile(externalSchemaPath, 'utf8')),
    GENERATOR_SCHEMA,
    'the external generator schema differs from the committed SakuraUta fixture'
  );
  const externalGolden = JSON.parse(await readFile(externalGoldenPath, 'utf8'));
  assert.deepEqual(
    externalGolden,
    GENERATOR_GOLDEN,
    'the external generator golden differs from the committed SakuraUta fixture'
  );
  for (const name of ['ja', 'ko', 'zh', 'en', 'edge', 'repetition']) {
    await validateGeneratorFixture(path.join(externalFixturesDir, name));
  }
});

test('machine paths are not embedded in committed fixtures', async () => {
  const pending = [FIXTURE_ROOT];
  while (pending.length > 0) {
    const dir = pending.pop();
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        pending.push(absolute);
        continue;
      }
      if (!/\.(?:json|lrc|md)$/i.test(entry.name)) {
        continue;
      }
      const relative = path.relative(FIXTURE_ROOT, absolute);
      const text = await readFile(absolute, 'utf8');
      assert.equal(
        /(?:^|[\s"'(])[A-Za-z]:[\\/]/mu.test(text),
        false,
        `${relative} must not contain a machine absolute path`
      );
      assert.equal(/file:\/\//i.test(text), false, `${relative} must not contain a file URI`);
    }
  }
});

test('stale fixture: source line edit changes the projection hash', async () => {
  const before = await readFixture('ja-cross-line/source.lrc');
  const after = await readFixture('ja-cross-line/stale-source.lrc');
  const first = await projectionForLrc(before, 'Fixture - Japanese Promise');
  const second = await projectionForLrc(after, 'Fixture - Japanese Promise');
  assert.notEqual(first.lrcProjectionHash, second.lrcProjectionHash);
  assert.notEqual(first.lines[0].lineId, second.lines[0].lineId);
});

test('stale contracts: swapping text rows changes the projection; unknown span language is invalid', async () => {
  const first = await projectionForLrc('[00:01.00]君を想う\n[00:02.00]夢を見る\n', 'fixture-song');
  const swapped = await projectionForLrc('[00:02.00]夢を見る\n[00:01.00]君を想う\n', 'fixture-song');
  assert.notEqual(first.lrcProjectionHash, swapped.lrcProjectionHash);
  assert.deepEqual(
    swapped.lines.map((line) => [line.sourceOrder, line.timeMs, line.text]),
    [
      [0, 2000, '夢を見る'],
      [1, 1000, '君を想う']
    ],
    'sourceOrder follows physical LRC order, not timestamp order'
  );

  const sidecar = JSON.parse(await readFixture('unicode-duplicate/sidecar.json'));
  sidecar.lines[0].languageSpans[1].language = 'ko';
  const schemaResult = validateGrammarAnalysisV2(sidecar);
  assert.equal(schemaResult.ok, false);
  assert.equal(schemaResult.issue.keyword, 'unknown-language');
});

test('temp fixture cleanup: default tests do not retain a real library path', async () => {
  const fixture = await createReadServiceFixture({
    lrc: await readFixture('ja-cross-line/source.lrc'),
    sidecar: JSON.parse(await readFixture('ja-cross-line/sidecar.json'))
  });
  try {
    assert.ok(fixture.dir.startsWith(os.tmpdir()));
    assert.equal(fixture.dir.includes(path.resolve('data')), false);
    assert.equal(existsSync(fixture.textPath), true);
  } finally {
    await fixture.cleanup();
  }
  assert.equal(existsSync(fixture.dir), false);
});
