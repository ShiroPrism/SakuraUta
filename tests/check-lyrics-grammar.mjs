#!/usr/bin/env node
/**
 * Lyrics grammar sidecar regression gate.
 *
 * Scope:
 * - validates the committed ja/ko/zh/en fixtures through the same core schema,
 *   projection, Unicode-range, and reference checks used by the desktop reader;
 * - checks repeated text and same-timestamp source/translation line identity;
 * - checks ready / missing / invalid / stale / unsupported through the real
 *   desktop service with a temporary SQLite fixture (never the user library);
 * - verifies "edit translation only" keeps the projection hash and remains ready;
 * - compares the external generator's golden vectors against SakuraUta core;
 * - keeps the original translation rows byte-for-byte accountable.
 *
 * Environment independence:
 * - all filesystem mutations happen in a fresh os.tmpdir() fixture;
 * - the committed generator golden copy is the default source of truth;
 * - an optional LYRICS_GRAMMAR_GENERATOR_DIR (or --generator-dir) compares the
 *   same file from an external checkout, without embedding machine paths.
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
  LYRICS_GRAMMAR_FINGERPRINT_VERSION,
  LYRICS_GRAMMAR_LINE_ID_VERSION,
  LYRICS_GRAMMAR_PROJECTION_VERSION,
  buildLrcTextProjection,
  codePointLength,
  grammarLineId,
  sliceByCodePoint,
  validateGrammarAnalysisAgainstProjection,
  validateGrammarAnalysisV1
} from '../packages/core/src/lyrics-grammar.ts';
import { parseLrcWithStats } from '../packages/lyric-parser/src/lrc.ts';
import { deriveGrammarSidecarPath, readGrammarSidecar } from '../apps/desktop/src/main/services/grammarSidecar.ts';
import { closeReadOnlyDbs, clearPathCaches } from '../apps/desktop/src/main/services/fileResolver.ts';
import { buildDisplayLyricLines } from '../apps/desktop/src/renderer/utils/lyricLines.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT = path.join(HERE, 'fixtures', 'lyrics-grammar');

const argv = process.argv.slice(2);
const generatorDirFlag = argv.indexOf('--generator-dir');
const OPTIONAL_GENERATOR_DIR =
  (generatorDirFlag >= 0 ? argv[generatorDirFlag + 1] : undefined) ?? process.env.LYRICS_GRAMMAR_GENERATOR_DIR?.trim();

const CATALOG = JSON.parse(await readFile(path.join(FIXTURE_ROOT, 'catalog.json'), 'utf8'));
const GENERATOR_GOLDEN = JSON.parse(await readFile(path.join(FIXTURE_ROOT, 'golden-vectors.json'), 'utf8'));

function fixturePath(relativePath) {
  return path.join(FIXTURE_ROOT, relativePath);
}

async function readFixture(relativePath) {
  return readFile(fixturePath(relativePath), 'utf8');
}

async function projectionForLrc(lrc, songId) {
  return buildLrcTextProjection({
    songId,
    lines: parseLrcWithStats(lrc, songId).lines
  });
}

function sourceRows(lrc) {
  return parseLrcWithStats(lrc, 'reference').lines;
}

async function validateCase(caseSpec) {
  const lrc = await readFixture(caseSpec.source);
  const sidecar = JSON.parse(await readFixture(caseSpec.sidecar));
  const projection = await projectionForLrc(lrc, sidecar.source.songId);
  const schemaResult = validateGrammarAnalysisV1(sidecar);
  assert.equal(schemaResult.ok, true, `${caseSpec.id}: Schema v1 must accept`);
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
  const schemaResult = validateGrammarAnalysisV1(sidecar);
  assert.equal(schemaResult.ok, true, `${path.basename(fixtureDir)}: generator sidecar must pass Schema v1`);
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

test('committed fixtures: ja / ko / zh / en / Unicode satisfy Schema and references', async () => {
  for (const caseSpec of CATALOG.cases) {
    await validateCase(caseSpec);
  }
});

test('fixture coverage: four languages and every required structural case', async () => {
  const ids = new Set(CATALOG.cases.map((item) => item.id));
  for (const required of [
    'ja-cross-line',
    'ko-politeness',
    'zh-conversational',
    'en-enjambment',
    'unicode-duplicate',
    'same-timestamp-third-row'
  ]) {
    assert.ok(ids.has(required), `missing fixture: ${required}`);
  }
  const languages = new Set(CATALOG.cases.map((item) => item.language));
  assert.deepEqual([...languages].sort(), ['en', 'ja', 'ko', 'zh']);
});

test('overlapping blocks, one line in multiple blocks, and a cross-block cross-line phrase', async () => {
  const { sidecar } = await validateCase(CATALOG.cases.find((item) => item.id === 'ja-cross-line'));
  const line = sidecar.lines[2];
  const containingBlocks = sidecar.blocks.filter((block) => block.lineIds.includes(line.lineId));
  assert.deepEqual(
    containingBlocks.map((block) => block.blockId),
    ['b_sentence', 'b_memory']
  );

  assert.ok(
    sidecar.blocks[0].lineIds.some((lineId) => sidecar.blocks[1].lineIds.includes(lineId)),
    'the two blocks must overlap on at least one line'
  );
  const crossLinePhrase = sidecar.phrases.find((phrase) => phrase.phraseId === 'p_promise');
  assert.equal(crossLinePhrase.sourceSegments.length, 2);
  const crossBlockPhrase = sidecar.phrases.find((phrase) => phrase.phraseId === 'p_remember');
  assert.deepEqual(crossBlockPhrase.blockIds, ['b_sentence', 'b_memory']);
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
  assert.equal(new Set(bilingual.lines.map((line) => line.timeMs)).size, bilingual.lines.length);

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
    sidecar.lines[0].languageSpans.map((span) => [span.start, span.end]),
    [
      [0, 1],
      [1, 3]
    ]
  );

  const broken = structuredClone(sidecar);
  broken.phrases[0].sourceSegments[0].end = 2;
  const projection = await projectionForLrc(lrc, sidecar.source.songId);
  const result = await validateGrammarAnalysisAgainstProjection({
    analysis: broken,
    projection,
    lrcFile: 'source.lrc'
  });
  assert.equal(result.status, 'invalid');
  assert.equal(result.code, 'reference-invalid');
});

test('invalid: malformed JSON, schema version, HTML-like text, and bad references fail closed', async () => {
  const jaCase = await validateCase(CATALOG.cases.find((item) => item.id === 'ja-cross-line'));
  const thirdRowCase = await validateCase(CATALOG.cases.find((item) => item.id === 'same-timestamp-third-row'));
  const invalid = { schemaInvalid: 0, referenceInvalid: 0 };

  const malformed = await readFixture('invalid/malformed.json');
  assert.throws(() => JSON.parse(malformed), SyntaxError);

  for (const fileName of ['schema-version.json', 'html-text.json']) {
    const parsed = JSON.parse(await readFixture(`invalid/${fileName}`));
    const result = validateGrammarAnalysisV1(parsed);
    assert.equal(result.ok, false, `${fileName} must fail schema validation`);
    invalid.schemaInvalid += 1;
  }

  const badReferences = JSON.parse(await readFixture('invalid/references.json'));
  const result = await validateGrammarAnalysisAgainstProjection({
    analysis: badReferences,
    projection: jaCase.projection,
    lrcFile: 'source.lrc'
  });
  assert.equal(result.status, 'invalid');
  assert.equal(result.code, 'reference-invalid');
  invalid.referenceInvalid += 1;

  const thirdRowReferences = JSON.parse(await readFixture('invalid/third-row-duplicate.json'));
  const thirdRowResult = await validateGrammarAnalysisAgainstProjection({
    analysis: thirdRowReferences,
    projection: thirdRowCase.projection,
    lrcFile: 'source.lrc'
  });
  assert.equal(thirdRowResult.status, 'invalid');
  assert.equal(thirdRowResult.code, 'reference-invalid');
  invalid.referenceInvalid += 1;
  assert.deepEqual(invalid, { schemaInvalid: 2, referenceInvalid: 2 });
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

test('reader five states: ready / missing / invalid / stale / unsupported are non-blocking results', async () => {
  const ja = CATALOG.cases.find((item) => item.id === 'ja-cross-line');
  const source = await readFixture(ja.source);
  const sidecar = JSON.parse(await readFixture(ja.sidecar));

  const ready = await createReadServiceFixture({ lrc: source, sidecar });
  const missing = await createReadServiceFixture({ lrc: source });
  const invalid = await createReadServiceFixture({ lrc: source, sidecar: '{not json' });
  const stale = await createReadServiceFixture({ lrc: await readFixture('ja-cross-line/stale-source.lrc'), sidecar });
  const unsupportedVideo = await createReadServiceFixture({
    lrc: source,
    sidecar,
    mediaKind: 'video'
  });
  const unsupportedNonLrc = await createReadServiceFixture({
    lrc: source,
    sidecar,
    textName: 'song.ass'
  });

  try {
    const readyResult = await readGrammarSidecar({ dbPath: ready.dbPath, songId: ready.songId });
    assert.equal(readyResult.status, 'ready');

    const missingResult = await readGrammarSidecar({ dbPath: missing.dbPath, songId: missing.songId });
    assert.equal(missingResult.status, 'missing');
    assert.match(missingResult.projectionHash, /^sha256:[0-9a-f]{64}$/);

    const invalidResult = await readGrammarSidecar({ dbPath: invalid.dbPath, songId: invalid.songId });
    assert.equal(invalidResult.status, 'invalid');
    assert.equal(invalidResult.code, 'json-parse');

    const staleResult = await readGrammarSidecar({ dbPath: stale.dbPath, songId: stale.songId });
    assert.equal(staleResult.status, 'stale');
    assert.match(staleResult.expected, /^sha256:/);
    assert.match(staleResult.actual, /^sha256:/);

    assert.deepEqual(await readGrammarSidecar({ dbPath: unsupportedVideo.dbPath, songId: unsupportedVideo.songId }), {
      status: 'unsupported',
      reason: 'video'
    });
    assert.deepEqual(await readGrammarSidecar({ dbPath: unsupportedNonLrc.dbPath, songId: unsupportedNonLrc.songId }), {
      status: 'unsupported',
      reason: 'non-lrc'
    });

    // Every non-ready state is a value, not a thrown I/O failure.
    for (const result of [missingResult, invalidResult, staleResult]) {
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
      stale.cleanup(),
      unsupportedVideo.cleanup(),
      unsupportedNonLrc.cleanup()
    ]);
  }
});

test('cross-repository golden vectors and generator fixtures match SakuraUta core exactly', async () => {
  assert.deepEqual(GENERATOR_GOLDEN.contractVersions, {
    projection: LYRICS_GRAMMAR_PROJECTION_VERSION,
    lineId: LYRICS_GRAMMAR_LINE_ID_VERSION,
    fingerprint: LYRICS_GRAMMAR_FINGERPRINT_VERSION
  });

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
  const externalGoldenPath = path.join(externalFixturesDir, 'golden-vectors.json');
  assert.ok(existsSync(externalGoldenPath), `optional generator golden not found: ${externalGoldenPath}`);
  const externalGolden = JSON.parse(await readFile(externalGoldenPath, 'utf8'));
  assert.deepEqual(
    externalGolden,
    GENERATOR_GOLDEN,
    'the external generator golden differs from the committed SakuraUta fixture'
  );
  for (const name of ['ja', 'ko', 'zh', 'en', 'edge']) {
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
      assert.equal(/[A-Za-z]:[\\/]/.test(text), false, `${relative} must not contain a machine absolute path`);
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

  const unicodeLrc = await readFixture('unicode-duplicate/source.lrc');
  const sidecar = JSON.parse(await readFixture('unicode-duplicate/sidecar.json'));
  sidecar.lines[0].languageSpans[1].language = 'ko';
  const projection = await projectionForLrc(unicodeLrc, sidecar.source.songId);
  const schemaResult = validateGrammarAnalysisV1(sidecar);
  assert.equal(schemaResult.ok, true);
  const result = await validateGrammarAnalysisAgainstProjection({
    analysis: schemaResult.value,
    projection,
    lrcFile: 'source.lrc'
  });
  assert.deepEqual(result, { status: 'invalid', code: 'reference-invalid' });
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
