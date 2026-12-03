#!/usr/bin/env node
/**
 * Lyrics grammar sidecar v4 regression gate.
 *
 * Covers committed v4 fixtures, v1/v2/v3 rejection, repetition/shared occurrence
 * integrity, composed meaning coverage, overrides, scopes, pure-content
 * anchoring (including Cover-version shifted timeline reuse and strict mismatch detection),
 * the five reader states, read-only guarantee, and cross-repository golden vectors.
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
  LYRICS_GRAMMAR_LINE_ID_VERSION,
  LYRICS_GRAMMAR_MIN_REPETITION_CODE_POINTS,
  LYRICS_GRAMMAR_PROJECTION_VERSION,
  SUTA_BUNDLE_FORMAT_VERSION,
  SUTA_BUNDLE_SCHEMA,
  anchorGrammarAnalysisToLrc,
  buildLrcContentProjection,
  codePointLength,
  grammarLineId,
  grammarSidecarInvalidMessage,
  parseSutaContainer,
  serializeSutaBundle,
  sliceByCodePoint,
  validateGrammarAnalysisV4
} from '../packages/core/src/index.ts';
import { parseLrcWithStats } from '../packages/lyric-parser/src/lrc.ts';
import { readGrammarSidecar } from '../apps/desktop/src/main/services/grammarSidecar.ts';
import { editLyricsFile } from '../apps/desktop/src/main/services/lyricsTimelineFileEditor.ts';
import { clearPathCaches } from '../apps/desktop/src/main/services/fileResolver.ts';
import { closeIndexReadDbs } from '../apps/desktop/src/main/services/indexDb.ts';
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
const GENERATOR_SCHEMA = JSON.parse(await readFile(path.join(FIXTURE_ROOT, 'schema-v4.json'), 'utf8'));

function fixturePath(relativePath) {
  return path.join(FIXTURE_ROOT, relativePath);
}

async function readFixture(relativePath) {
  return readFile(fixturePath(relativePath), 'utf8');
}

async function readFixtureJson(relativePath) {
  return JSON.parse(await readFixture(relativePath));
}

async function projectionForLrc(lrc, songId = 'fixture-song') {
  return buildLrcContentProjection(parseLrcWithStats(lrc, songId).lines);
}

function sourceRows(lrc, songId = 'reference') {
  return parseLrcWithStats(lrc, songId).lines;
}

function segmentsForLines(projection, lineIndexes) {
  return lineIndexes.map((index) => {
    const line = projection.lines[index];
    return {
      lineId: line.lineId,
      start: 0,
      end: codePointLength(line.text)
    };
  });
}

async function makeEdgeAnalysis() {
  const lrc = '[00:01.00]abcdefgh\n[00:02.00]middle!!\n[00:03.00]abcdefghabcdefgh\n';
  const projection = await projectionForLrc(lrc);
  const analysis = {
    schema: 'sakurauta.lyrics-grammar-analysis',
    schemaVersion: 4,
    source: {
      sourceLanguages: ['en'],
      lineCount: projection.lineCount,
      contentHash: projection.contentHash
    },
    repetitionGroups: [],
    meaningUnits: [],
    blocks: [
      {
        blockId: 'b_first',
        lineIds: [projection.lines[0].lineId],
        meaning: { parts: [{ meaningUnitOccurrenceId: 'muo_first' }] },
        labels: [],
        confidence: 0.9
      },
      {
        blockId: 'b_middle',
        lineIds: [projection.lines[1].lineId],
        meaning: { parts: [{ meaningUnitOccurrenceId: 'muo_middle' }] },
        labels: [],
        confidence: 0.9
      },
      {
        blockId: 'b_last',
        lineIds: [projection.lines[2].lineId],
        meaning: {
          parts: [
            { meaningUnitOccurrenceId: 'muo_last' },
            { meaningUnitOccurrenceId: 'muo_last_tail', textBefore: '接着' }
          ]
        },
        labels: [],
        confidence: 0.9
      }
    ],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: [],
    extensions: { learnerLanguage: 'zh-CN' }
  };

  analysis.repetitionGroups = [
    {
      repetitionId: 'rep_edge',
      occurrences: [
        {
          occurrenceId: 'repo_first',
          blockId: 'b_first',
          sourceSegments: [{ lineId: projection.lines[0].lineId, start: 0, end: 8 }]
        },
        {
          occurrenceId: 'repo_last',
          blockId: 'b_last',
          sourceSegments: [{ lineId: projection.lines[2].lineId, start: 0, end: 8 }]
        }
      ]
    }
  ];
  analysis.meaningUnits = [
    {
      meaningUnitId: 'mu_shared',
      text: '共享首尾句意。',
      labels: [],
      confidence: 0.9,
      occurrences: [
        {
          occurrenceId: 'muo_first',
          blockId: 'b_first',
          sourceSegments: [{ lineId: projection.lines[0].lineId, start: 0, end: 8 }]
        },
        {
          occurrenceId: 'muo_last',
          blockId: 'b_last',
          sourceSegments: [{ lineId: projection.lines[2].lineId, start: 0, end: 8 }]
        }
      ]
    },
    {
      meaningUnitId: 'mu_last_tail',
      text: '结尾补充。',
      labels: [],
      confidence: 0.9,
      occurrences: [
        {
          occurrenceId: 'muo_last_tail',
          blockId: 'b_last',
          sourceSegments: [{ lineId: projection.lines[2].lineId, start: 8, end: 16 }]
        }
      ]
    },
    {
      meaningUnitId: 'mu_middle',
      text: '中间过渡句意。',
      labels: [],
      confidence: 0.9,
      occurrences: [
        {
          occurrenceId: 'muo_middle',
          blockId: 'b_middle',
          sourceSegments: segmentsForLines(projection, [1])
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
          sourceSegments: [{ lineId: projection.lines[0].lineId, start: 0, end: 8 }]
        },
        {
          occurrenceId: 'po_last',
          blockId: 'b_last',
          sourceSegments: [{ lineId: projection.lines[2].lineId, start: 0, end: 8 }]
        }
      ]
    }
  ];
  return { analysis, projection };
}

async function validateCase(caseSpec) {
  const lrc = await readFixture(caseSpec.source);
  const sidecar = JSON.parse(await readFixture(caseSpec.sidecar));
  const projection = await projectionForLrc(lrc);
  const schemaResult = validateGrammarAnalysisV4(sidecar);
  assert.equal(schemaResult.ok, true, `${caseSpec.id}: Schema v4 must accept`);
  const anchorResult = await anchorGrammarAnalysisToLrc({
    analysis: schemaResult.value,
    projection
  });
  assert.equal(anchorResult.status, 'ready', `${caseSpec.id}: cross-reference must be ready`);
  assert.equal(anchorResult.alignment, 'full', `${caseSpec.id}: exact fixture must anchor as full`);
  assert.equal(projection.lineCount, caseSpec.expectedProjection.lineCount);
  assert.equal(projection.contentHash, caseSpec.expectedProjection.contentHash);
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
  return { lrc, sidecar, projection, hydrated: anchorResult.analysis };
}

async function validateGeneratorFixture(fixtureDir) {
  const lrc = await readFile(path.join(fixtureDir, 'source.txt'), 'utf8');
  const sidecar = JSON.parse(await readFile(path.join(fixtureDir, 'sidecar.json'), 'utf8'));
  const schemaResult = validateGrammarAnalysisV4(sidecar);
  assert.equal(schemaResult.ok, true, `${path.basename(fixtureDir)}: generator sidecar must pass Schema v4`);
  const projection = await projectionForLrc(lrc);
  const anchorResult = await anchorGrammarAnalysisToLrc({
    analysis: schemaResult.value,
    projection
  });
  assert.equal(
    anchorResult.status,
    'ready',
    `${path.basename(fixtureDir)}: generator sidecar must pass the app contract`
  );
  assert.equal(anchorResult.alignment, 'full');
}

async function createReadServiceFixture({
  lrc,
  sidecar = null,
  rawText = null,
  textName = null,
  mediaKind = 'audio',
  songId = 'fixture-song'
}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'okashi-grammar-validation-'));
  const musicDir = path.join(dir, 'library', 'nested');
  await mkdir(musicDir, { recursive: true });
  const resolvedTextName = textName ?? (sidecar !== null || rawText !== null ? 'source.suta' : 'source.lrc');
  const textPath = path.join(musicDir, resolvedTextName);
  const content =
    rawText !== null
      ? rawText
      : resolvedTextName.toLowerCase().endsWith('.suta')
        ? serializeSutaBundle({
            schema: SUTA_BUNDLE_SCHEMA,
            formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
            lrc: lrc.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n'),
            grammar: sidecar ?? {}
          })
        : lrc;
  await writeFile(textPath, content, 'utf8');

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
    musicDir,
    dbPath,
    songId,
    textPath,
    cleanup: async () => {
      closeIndexReadDbs();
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

test('committed fixtures satisfy Schema v4 and content projection references', async () => {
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
  const { sidecar, hydrated } = await validateCase(CATALOG.cases.find((item) => item.id === 'ja-cross-line'));
  const line = hydrated.lines[2];
  const containingBlocks = sidecar.blocks.filter((block) => block.lineIds.includes(line.lineId));
  assert.deepEqual(
    containingBlocks.map((block) => block.blockId),
    ['b_sentence', 'b_memory']
  );
  const crossLinePhrase = sidecar.phrases.find((phrase) => phrase.phraseId === 'p_promise');
  assert.equal(crossLinePhrase.occurrences[0].sourceSegments.length, 2);
  const hydratedPhrase = hydrated.phrases.find((phrase) => phrase.phraseId === 'p_promise');
  assert.deepEqual(
    hydratedPhrase.occurrences[0].sourceSegments.map((segment) => segment.text),
    ['君がくれた', '小さな約束']
  );
  const sharedPhrase = sidecar.phrases.find((phrase) => phrase.phraseId === 'p_remember');
  assert.deepEqual(
    sharedPhrase.occurrences.map((occurrence) => occurrence.blockId),
    ['b_sentence', 'b_memory']
  );
});

test('line identity: sequential l_001 IDs and same-timestamp source/translation exclusion', async () => {
  const repeated = await projectionForLrc('[00:01.00]同じ\n[00:02.00]同じ\n');
  assert.equal(repeated.lines[0].text, repeated.lines[1].text);
  assert.deepEqual(
    repeated.lines.map((line) => line.lineId),
    ['l_001', 'l_002']
  );
  assert.equal(grammarLineId(0), 'l_001');
  assert.equal(grammarLineId(99), 'l_100');

  const bilingual = await projectionForLrc('[00:01.00]君を想う\n[00:01.00]I miss you\n[00:02.00]夢を見る\n');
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

test('timed title line: ADR-0017 excludes timed title header and credits consistently', async () => {
  const lrc = '[00:00.00]Artist - Song\n[00:03.00]作词：Someone\n[00:05.00]君を想う\n';
  const grammar = await projectionForLrc(lrc, 'Artist - Song');
  assert.deepEqual(
    grammar.lines.map((line) => line.text),
    ['君を想う']
  );
  const display = parseLrcWithStats(lrc, 'Artist - Song').lines;
  assert.deepEqual(
    display.map((line) => line.rawText),
    ['君を想う']
  );
});

test('Unicode ranges use code points and reject lookalike UTF-16 offsets', async () => {
  const lrc = await readFixture('unicode-duplicate/source.lrc');
  const { sidecar, hydrated } = await validateCase(CATALOG.cases.find((item) => item.id === 'unicode-duplicate'));
  const line = hydrated.lines[0];
  assert.ok(line.text.includes('e\u0301'), 'fixture must retain the combining sequence');
  assert.equal(codePointLength('😀'), 1);
  assert.equal(codePointLength('e\u0301'), 2);
  assert.equal(sliceByCodePoint('😀e\u0301', 0, 1), '😀');
  assert.equal(sliceByCodePoint('😀e\u0301', 1, 3), 'e\u0301');
  const broken = structuredClone(sidecar);
  broken.phrases[0].occurrences[0].sourceSegments[0].end = 2;
  const projection = await projectionForLrc(lrc);
  const result = await anchorGrammarAnalysisToLrc({
    analysis: broken,
    projection
  });
  assert.equal(result.status, 'invalid');
  assert.equal(result.code, 'reference-invalid');
});

test('v4 validation failures: unequal repetitions, shared occurrence drift, meaning gaps, scopes, overrides', async () => {
  const { analysis: edge, projection: edgeProjection } = await makeEdgeAnalysis();
  assert.equal(validateGrammarAnalysisV4(edge).ok, true);
  assert.equal((await anchorGrammarAnalysisToLrc({ analysis: edge, projection: edgeProjection })).status, 'ready');

  const missing = structuredClone(edge);
  missing.phrases[0].occurrences.pop();
  assert.equal(validateGrammarAnalysisV4(missing).ok, true);
  assert.deepEqual(await anchorGrammarAnalysisToLrc({ analysis: missing, projection: edgeProjection }), {
    status: 'invalid',
    code: 'reference-invalid'
  });

  const mismatch = structuredClone(edge);
  mismatch.phrases[0].occurrences[1].sourceSegments[0] = {
    lineId: grammarLineId(2),
    start: 8,
    end: 16
  };
  assert.equal(validateGrammarAnalysisV4(mismatch).ok, true);
  assert.deepEqual(await anchorGrammarAnalysisToLrc({ analysis: mismatch, projection: edgeProjection }), {
    status: 'invalid',
    code: 'reference-invalid'
  });

  const repetition = await readFixtureJson('repetition/sidecar.json');
  const repetitionProjection = await projectionForLrc(await readFixture('repetition/source.lrc'));
  const unequalGroup = structuredClone(repetition);
  const group = unequalGroup.repetitionGroups[0];
  const lastSegmentIndex = group.occurrences[1].sourceSegments.length - 1;
  group.occurrences[1].sourceSegments[lastSegmentIndex] = {
    ...group.occurrences[1].sourceSegments[lastSegmentIndex],
    end: 3
  };
  assert.equal(validateGrammarAnalysisV4(unequalGroup).ok, true);
  const groupResult = await anchorGrammarAnalysisToLrc({
    analysis: unequalGroup,
    projection: repetitionProjection
  });
  assert.deepEqual(groupResult, { status: 'invalid', code: 'reference-invalid' });

  const coverage = structuredClone(repetition);
  coverage.blocks[0].meaning.parts.pop();
  assert.equal(validateGrammarAnalysisV4(coverage).ok, true);
  assert.deepEqual(await anchorGrammarAnalysisToLrc({ analysis: coverage, projection: repetitionProjection }), {
    status: 'invalid',
    code: 'reference-invalid'
  });

  const scope = structuredClone(repetition);
  scope.grammarNotes[0].scope.blockIds.push('b_missing');
  const scopeResult = validateGrammarAnalysisV4(scope);
  assert.equal(scopeResult.ok, false);
  assert.equal(scopeResult.issue.keyword, 'unresolved-block');

  const override = structuredClone(repetition);
  override.phrases[0].occurrences[2].semanticOverride.reason = '   ';
  const overrideResult = validateGrammarAnalysisV4(override);
  assert.equal(overrideResult.ok, false);
  assert.equal(overrideResult.issue.keyword, 'empty-override-reason');

  const duplicateId = structuredClone(repetition);
  duplicateId.meaningUnits[0].meaningUnitId = duplicateId.phrases[0].phraseId;
  const duplicateResult = validateGrammarAnalysisV4(duplicateId);
  assert.equal(duplicateResult.ok, false);
  assert.equal(duplicateResult.issue.keyword, 'duplicate-id');
});

test('repetition v4 fixture: three shared occurrences, changed tails, override, notes and relations', async () => {
  const lrc = await readFile(path.join(REPETITION_DIR, 'source.lrc'), 'utf8');
  const sidecar = JSON.parse(await readFile(path.join(REPETITION_DIR, 'sidecar.json'), 'utf8'));
  const schemaResult = validateGrammarAnalysisV4(sidecar);
  assert.equal(schemaResult.ok, true);
  const projection = await projectionForLrc(lrc);
  const anchorResult = await anchorGrammarAnalysisToLrc({
    analysis: schemaResult.value,
    projection
  });
  assert.equal(anchorResult.status, 'ready');
  assert.equal(anchorResult.alignment, 'full');

  const sharedPhrase = sidecar.phrases.find(
    (phrase) => phrase.phraseId === GENERATOR_GOLDEN.v4.repetitionFixture.sharedPhraseId
  );
  assert.equal(sharedPhrase.occurrences.length, GENERATOR_GOLDEN.v4.repetitionFixture.sharedPrefixOccurrences);
  assert.equal(
    sharedPhrase.occurrences.filter((occurrence) => occurrence.blockId !== 'b_repeat1').length,
    GENERATOR_GOLDEN.v4.repetitionFixture.changedTailOccurrences
  );
  assert.equal(sharedPhrase.occurrences[2].semanticOverride.reason.length > 0, true);
  assert.ok(sidecar.repetitionGroups.length >= 2);
  assert.ok(sidecar.grammarNotes.some((note) => note.scope.blockIds.length === 3));
  assert.ok(
    sidecar.relations.some((relation) => relation.relationId === GENERATOR_GOLDEN.v4.repetitionFixture.sharedRelationId)
  );
});

test('invalid fixtures: v1/v2/v3 rejection, HTML, dangling references, and out-of-bounds ranges fail closed', async () => {
  const thirdRowCase = await validateCase(CATALOG.cases.find((item) => item.id === 'same-timestamp-third-row'));

  const malformed = await readFixture('invalid/malformed.json');
  assert.throws(() => JSON.parse(malformed), SyntaxError);

  for (const [fileName, expectedVersion] of [
    ['invalid/schema-version.json', 1],
    ['invalid/schema-version-v2.json', 2],
    ['invalid/schema-version-v3.json', 3]
  ]) {
    const legacy = JSON.parse(await readFixture(fileName));
    assert.equal(legacy.schemaVersion, expectedVersion);
    const legacyResult = validateGrammarAnalysisV4(legacy);
    assert.equal(legacyResult.ok, false);
    assert.equal(legacyResult.issue.keyword, 'unsupported-schema-version');
  }

  for (const fileName of ['html-text.json', 'references.json']) {
    const parsed = JSON.parse(await readFixture(`invalid/${fileName}`));
    const result = validateGrammarAnalysisV4(parsed);
    assert.equal(result.ok, false, `${fileName} must fail Schema v4 validation`);
  }

  const thirdRowBad = JSON.parse(await readFixture('invalid/third-row-duplicate.json'));
  assert.equal(validateGrammarAnalysisV4(thirdRowBad).ok, true);
  const thirdRowResult = await anchorGrammarAnalysisToLrc({
    analysis: thirdRowBad,
    projection: thirdRowCase.projection
  });
  assert.deepEqual(thirdRowResult, { status: 'invalid', code: 'reference-invalid' });
});

test('translation regression: original rows unchanged; changed translations keep contentHash and stay ready', async () => {
  const ja = CATALOG.cases.find((item) => item.id === 'ja-cross-line');
  const source = await readFixture(ja.source);
  const translated = await readFixture(ja.translated);
  const sourceProjection = await projectionForLrc(source);
  const translatedProjection = await projectionForLrc(translated);
  assert.equal(sourceProjection.contentHash, translatedProjection.contentHash);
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

  const jaSidecar = JSON.parse(await readFixture(ja.sidecar));
  const fixture = await createReadServiceFixture({
    lrc: translated,
    sidecar: jaSidecar
  });
  try {
    const before = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: fixture.songId });
    assert.equal(before.status, 'ready');
    assert.equal(before.alignment, 'full');

    const changedTranslation = translated.replace('你给我的', '我给你的');
    assert.notEqual(changedTranslation, translated);
    await writeFile(
      fixture.textPath,
      serializeSutaBundle({
        schema: SUTA_BUNDLE_SCHEMA,
        formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
        lrc: changedTranslation.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n'),
        grammar: jaSidecar
      }),
      'utf8'
    );
    const after = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: fixture.songId });
    assert.equal(after.status, 'ready');
    assert.equal(after.contentHash, before.contentHash);
  } finally {
    await fixture.cleanup();
  }
});

test('reader five states: ready / missing / invalid / unmatched / unsupported are non-blocking results', async () => {
  const ja = CATALOG.cases.find((item) => item.id === 'ja-cross-line');
  const source = await readFixture(ja.source);
  const sidecar = JSON.parse(await readFixture(ja.sidecar));

  const ready = await createReadServiceFixture({ lrc: source, sidecar });
  const missing = await createReadServiceFixture({ lrc: source });
  const standaloneJsonIgnored = await createReadServiceFixture({ lrc: source, textName: 'ignored.lrc' });
  await writeFile(path.join(standaloneJsonIgnored.musicDir, 'ignored.json'), JSON.stringify(sidecar), 'utf8');
  const invalid = await createReadServiceFixture({ lrc: source, rawText: '{not json', textName: 'source.suta' });
  const stale = await createReadServiceFixture({ lrc: await readFixture('ja-cross-line/stale-source.lrc'), sidecar });
  const unmatched = await createReadServiceFixture({
    lrc: '[00:01.00]全く違う\n[00:03.00]別の歌詞\n[00:05.00]全然違う\n[00:07.00]別の言葉\n',
    sidecar
  });
  const unsupportedVideo = await createReadServiceFixture({ lrc: source, sidecar, mediaKind: 'video' });
  const unsupportedNonLrc = await createReadServiceFixture({ lrc: source, sidecar, textName: 'song.ass' });

  try {
    const readyResult = await readGrammarSidecar({ dbPath: ready.dbPath, songId: ready.songId });
    assert.equal(readyResult.status, 'ready');
    assert.equal(readyResult.alignment, 'full');

    const missingResult = await readGrammarSidecar({ dbPath: missing.dbPath, songId: missing.songId });
    assert.equal(missingResult.status, 'missing');
    assert.match(missingResult.contentHash, /^sha256:[0-9a-f]{64}$/);

    const ignoredJsonResult = await readGrammarSidecar({
      dbPath: standaloneJsonIgnored.dbPath,
      songId: standaloneJsonIgnored.songId
    });
    assert.equal(ignoredJsonResult.status, 'missing');

    const invalidResult = await readGrammarSidecar({ dbPath: invalid.dbPath, songId: invalid.songId });
    assert.equal(invalidResult.status, 'invalid');
    assert.equal(invalidResult.code, 'json-parse');

    const staleResult = await readGrammarSidecar({ dbPath: stale.dbPath, songId: stale.songId });
    assert.equal(staleResult.status, 'unmatched');
    assert.equal(staleResult.expected, sidecar.source.contentHash);
    assert.notEqual(staleResult.actual, staleResult.expected);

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

    for (const result of [missingResult, invalidResult, staleResult, unmatchedResult]) {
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
      standaloneJsonIgnored.cleanup(),
      invalid.cleanup(),
      stale.cleanup(),
      unmatched.cleanup(),
      unsupportedVideo.cleanup(),
      unsupportedNonLrc.cleanup()
    ]);
  }
});

test('reader rejects v1, v2, and v3 before Schema v4 validation with explicit Chinese diagnostic', async () => {
  const source = await readFixture('ja-cross-line/source.lrc');
  for (const fileName of [
    'invalid/schema-version.json',
    'invalid/schema-version-v2.json',
    'invalid/schema-version-v3.json'
  ]) {
    const legacy = JSON.parse(await readFixture(fileName));
    const fixture = await createReadServiceFixture({ lrc: source, sidecar: legacy });
    try {
      const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: fixture.songId });
      assert.deepEqual(result, {
        status: 'invalid',
        code: 'unsupported-schema-version',
        message: grammarSidecarInvalidMessage('unsupported-schema-version')
      });
      assert.match(result.message, /Schema v4.*v1\/v2\/v3/);
    } finally {
      await fixture.cleanup();
    }
  }
});

test('Cover version & timeline edit: same lyrics with shifted timestamps stay ready/full and embedded grammar stays unchanged', async () => {
  const lrc = await readFixture('ja-cross-line/source.lrc');
  const sidecar = await readFixtureJson('ja-cross-line/sidecar.json');
  const coverLrc = shiftLrcTimestamps(lrc, 12_500);
  const fixture = await createReadServiceFixture({ lrc: coverLrc, sidecar });
  try {
    const beforeBytes = await readFile(fixture.textPath, 'utf8');
    const coverResult = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: fixture.songId });
    assert.equal(coverResult.status, 'ready');
    assert.equal(coverResult.alignment, 'full');
    assert.equal(coverResult.matchedLineCount, coverResult.totalLineCount);
    assert.equal(coverResult.analysis.lines[0].timeMs, 13_500);
    assert.equal(await readFile(fixture.textPath, 'utf8'), beforeBytes);

    // .suta timeline edit updates embedded lrc only, keeping grammar intact
    const finger = `sha256:${createHash('sha256').update(beforeBytes, 'utf8').digest('hex')}`;
    await editLyricsFile(fixture.dbPath, {
      songId: fixture.songId,
      sourceFingerprint: finger,
      globalDeltaMs: 500
    });
    const afterRaw = await readFile(fixture.textPath, 'utf8');
    assert.match(afterRaw, /^ {2}"grammar": \{[^\r\n]*\}$/m);
    assert.match(afterRaw, /^ {4}"\[00:14\.00\]君がくれた",$/m);
    const parsedAfter = parseSutaContainer(afterRaw);
    assert.equal(parsedAfter.ok, true);
    if (parsedAfter.ok) {
      assert.deepEqual(parsedAfter.rawGrammar, sidecar);
    }
    const afterEdit = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: fixture.songId });
    assert.equal(afterEdit.status, 'ready');
    assert.equal(afterEdit.alignment, 'full');
    assert.equal(afterEdit.analysis.lines[0].timeMs, 14_000);
  } finally {
    await fixture.cleanup();
  }
});

test('cross-repository golden vectors and generator fixtures match SakuraUta core exactly', async () => {
  assert.deepEqual(
    LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA,
    GENERATOR_SCHEMA,
    'the embedded @okashi/core Schema v4 differs from the committed generator schema'
  );
  assert.deepEqual(GENERATOR_GOLDEN.contractVersions, {
    projection: LYRICS_GRAMMAR_PROJECTION_VERSION,
    lineId: LYRICS_GRAMMAR_LINE_ID_VERSION,
    sidecar: LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION,
    isolation: 3,
    semanticAudit: 1,
    repetitionCandidates: 2,
    bilingualLyrics: 2,
    manifest: 2,
    minimumRepetitionCodePoints: LYRICS_GRAMMAR_MIN_REPETITION_CODE_POINTS
  });
  assert.equal(GENERATOR_GOLDEN.v4.analysisSchemaVersion, LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION);
  assert.equal(GENERATOR_GOLDEN.v4.repetition.minimumCodePoints, LYRICS_GRAMMAR_MIN_REPETITION_CODE_POINTS);

  for (const vector of GENERATOR_GOLDEN.fixtures) {
    const projection = await projectionForLrc(vector.lrc, vector.titleHint ?? 'fixture-song');
    assert.equal(projection.contentHash, vector.contentHash, `${vector.name}: content hash`);
    assert.deepEqual(
      projection.lines.map((line) => ({
        sourceOrder: line.sourceOrder,
        text: line.text,
        lineId: line.lineId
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

  const { input, expected } = GENERATOR_GOLDEN.bundleSerialization;
  assert.equal(serializeSutaBundle(input), expected, 'semi-compact .suta must match the generator bytes');

  if (!OPTIONAL_GENERATOR_DIR) {
    console.log('ℹ Cross-repository generator checkout not provided; compared against the committed golden copy.');
    return;
  }

  const externalFixturesDir = path.join(OPTIONAL_GENERATOR_DIR, 'fixtures');
  const externalSchemaPath = path.join(OPTIONAL_GENERATOR_DIR, 'schema', 'v4', 'lyrics-grammar-analysis.schema.json');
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

test('stale fixture: source line edit changes the content hash', async () => {
  const before = await readFixture('ja-cross-line/source.lrc');
  const after = await readFixture('ja-cross-line/stale-source.lrc');
  const first = await projectionForLrc(before);
  const second = await projectionForLrc(after);
  assert.notEqual(first.contentHash, second.contentHash);
});

test('stale contracts: swapping text rows changes contentHash; persisted lines and segment text are rejected', async () => {
  const first = await projectionForLrc('[00:01.00]君を想う\n[00:02.00]夢を見る\n');
  const swapped = await projectionForLrc('[00:02.00]夢を見る\n[00:01.00]君を想う\n');
  assert.notEqual(first.contentHash, swapped.contentHash);
  assert.deepEqual(
    swapped.lines.map((line) => [line.sourceOrder, line.timeMs, line.text]),
    [
      [0, 2000, '夢を見る'],
      [1, 1000, '君を想う']
    ],
    'sourceOrder follows physical LRC order, not timestamp order'
  );

  const sidecar = JSON.parse(await readFixture('unicode-duplicate/sidecar.json'));
  const withLines = { ...sidecar, lines: [] };
  assert.equal(validateGrammarAnalysisV4(withLines).ok, false);

  const withSegmentText = structuredClone(sidecar);
  withSegmentText.phrases[0].occurrences[0].sourceSegments[0].text = '😀';
  assert.equal(validateGrammarAnalysisV4(withSegmentText).ok, false);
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
