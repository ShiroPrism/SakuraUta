import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA,
  LYRICS_GRAMMAR_ANALYSIS_SCHEMA,
  LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION,
  LYRICS_GRAMMAR_LINE_ID_VERSION,
  LYRICS_GRAMMAR_MIN_REPETITION_CODE_POINTS,
  LYRICS_GRAMMAR_PROJECTION_VERSION,
  anchorGrammarAnalysisToLrc,
  buildLrcContentProjection,
  codePointLength,
  computeGrammarContentHash,
  grammarLineId,
  joinSegmentTexts,
  sliceByCodePoint,
  validateGrammarAnalysisV4,
  type GrammarAnalysisV4,
  type GrammarBlockV4,
  type GrammarContentProjection,
  type GrammarSourceSegment
} from '../src/index.js';

type InputLine = { time: number; rawText: string };

function segmentsForLines(
  projection: GrammarContentProjection,
  lineIndexes: readonly number[]
): GrammarSourceSegment[] {
  return lineIndexes.map((index) => {
    const line = projection.lines[index];
    return {
      lineId: line.lineId,
      start: 0,
      end: codePointLength(line.text)
    };
  });
}

function attachMeaning(
  analysis: GrammarAnalysisV4,
  projection: GrammarContentProjection,
  block: GrammarBlockV4,
  lineIndexes: readonly number[],
  text = '整段意思'
): void {
  const suffix = block.blockId.slice(2);
  const unitId = 'mu_' + suffix;
  const occurrenceId = 'muo_' + suffix;
  analysis.meaningUnits.push({
    meaningUnitId: unitId,
    text,
    labels: [],
    confidence: 0.9,
    occurrences: [
      {
        occurrenceId,
        blockId: block.blockId,
        sourceSegments: segmentsForLines(projection, lineIndexes)
      }
    ]
  });
  block.meaning = { parts: [{ meaningUnitOccurrenceId: occurrenceId }] };
}

function attachSharedMeaning(
  analysis: GrammarAnalysisV4,
  projection: GrammarContentProjection,
  unitId: string,
  entries: Array<{ block: GrammarBlockV4; lineIndexes: readonly number[] }>,
  text = '共享段落意思'
): void {
  const occurrences = entries.map(({ block, lineIndexes }) => {
    const occurrenceId = 'muo_' + unitId + '_' + block.blockId.slice(2);
    block.meaning = { parts: [{ meaningUnitOccurrenceId: occurrenceId }] };
    return {
      occurrenceId,
      blockId: block.blockId,
      sourceSegments: segmentsForLines(projection, lineIndexes)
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

function addBlock(
  analysis: GrammarAnalysisV4,
  projection: GrammarContentProjection,
  blockId: string,
  lineIndexes: readonly number[],
  options: { meaning?: string; labels?: GrammarBlockV4['labels'] } = {}
): GrammarBlockV4 {
  const block: GrammarBlockV4 = {
    blockId,
    lineIds: lineIndexes.map((index) => projection.lines[index].lineId),
    meaning: { parts: [] },
    labels: options.labels ?? [],
    confidence: 0.9
  };
  analysis.blocks.push(block);
  attachMeaning(analysis, projection, block, lineIndexes, options.meaning);
  return block;
}

async function makeAnalysis(
  lines: InputLine[],
  extra?: (analysis: GrammarAnalysisV4, projection: GrammarContentProjection) => void
): Promise<{ analysis: GrammarAnalysisV4; projection: GrammarContentProjection }> {
  const projection = await buildLrcContentProjection(lines);
  const analysis: GrammarAnalysisV4 = {
    schema: LYRICS_GRAMMAR_ANALYSIS_SCHEMA,
    schemaVersion: LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION,
    source: {
      sourceLanguages: ['ja'],
      lineCount: projection.lineCount,
      contentHash: projection.contentHash
    },
    repetitionGroups: [],
    meaningUnits: [],
    blocks: [],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: [],
    extensions: { learnerLanguage: 'zh-CN' }
  };
  addBlock(
    analysis,
    projection,
    'b_all',
    projection.lines.map((_, index) => index)
  );
  extra?.(analysis, projection);
  return { analysis, projection };
}

function validateReady(analysis: GrammarAnalysisV4): void {
  const result = validateGrammarAnalysisV4(analysis);
  assert.equal(result.ok, true, result.ok ? undefined : JSON.stringify(result.issue));
}

function validateKeyword(analysis: unknown, keyword: string): void {
  const result = validateGrammarAnalysisV4(analysis);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.issue.keyword, keyword, JSON.stringify(result.issue));
  }
}

async function makeSharedAnalysis(firstText = 'abcdefgh', lastText = 'abcdefgh') {
  return makeAnalysis(
    [
      { time: 1, rawText: firstText },
      { time: 2, rawText: 'middle!!' },
      { time: 3, rawText: lastText }
    ],
    (analysis, projection) => {
      analysis.meaningUnits = [];
      analysis.blocks = [];
      const first = addBlock(analysis, projection, 'b_first', [0]);
      const middle = addBlock(analysis, projection, 'b_middle', [1]);
      const last = addBlock(analysis, projection, 'b_last', [2]);
      analysis.meaningUnits = [];
      attachSharedMeaning(analysis, projection, 'mu_shared', [
        { block: first, lineIndexes: [0] },
        { block: last, lineIndexes: [2] }
      ]);
      attachMeaning(analysis, projection, middle, [1]);
      analysis.repetitionGroups = [
        {
          repetitionId: 'rep_shared',
          occurrences: [
            {
              occurrenceId: 'repo_first',
              blockId: first.blockId,
              sourceSegments: segmentsForLines(projection, [0])
            },
            {
              occurrenceId: 'repo_last',
              blockId: last.blockId,
              sourceSegments: segmentsForLines(projection, [2])
            }
          ]
        }
      ];
      analysis.phrases = [
        {
          phraseId: 'p_shared',
          kind: 'phrase',
          surface: firstText,
          role: 'theme',
          labels: [],
          explanation: '共享短语',
          confidence: 0.9,
          occurrences: [
            {
              occurrenceId: 'po_first',
              blockId: first.blockId,
              sourceSegments: segmentsForLines(projection, [0])
            },
            {
              occurrenceId: 'po_last',
              blockId: last.blockId,
              sourceSegments: segmentsForLines(projection, [2])
            }
          ]
        }
      ];
    }
  );
}

test('Schema v4 export differs from v3 only by the planned outward shape', () => {
  assert.equal(LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION, 4);
  assert.equal(LYRICS_GRAMMAR_PROJECTION_VERSION, 'sakurauta-lrc-content-projection-v3');
  assert.equal(LYRICS_GRAMMAR_LINE_ID_VERSION, 'sakurauta-lyric-line-id-v3');
  assert.equal(LYRICS_GRAMMAR_MIN_REPETITION_CODE_POINTS, 8);

  const schema = LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA as {
    $id: string;
    title: string;
    required: string[];
    properties: Record<string, unknown>;
    $defs: Record<string, { required?: string[]; properties?: Record<string, unknown> }>;
  };
  assert.equal(schema.$id, 'https://sakurauta.app/schemas/lyrics-grammar-sidecar/v4.json');
  assert.equal(schema.title, 'Lyrics Grammar Analysis Sidecar v4');
  assert.deepEqual(Object.keys(schema.properties), [
    'schema',
    'schemaVersion',
    'source',
    'repetitionGroups',
    'meaningUnits',
    'blocks',
    'phrases',
    'relations',
    'grammarNotes',
    'uncertainties',
    'extensions'
  ]);
  assert.deepEqual(schema.required, Object.keys(schema.properties));
  assert.equal('line' in schema.$defs, false);
  assert.equal('languageSpan' in schema.$defs, false);
  assert.deepEqual(schema.$defs.segment.required, ['lineId', 'start', 'end']);
  assert.deepEqual(Object.keys(schema.$defs.segment.properties ?? {}), ['lineId', 'start', 'end']);
});

test('lineId, contentHash and projection remain v3-compatible while fingerprints are gone', async () => {
  assert.equal(grammarLineId(0), 'l_001');
  assert.equal(grammarLineId(9), 'l_010');
  assert.equal(grammarLineId(999), 'l_1000');

  const source = [
    { time: 1, rawText: '君を想う' },
    { time: 1, rawText: 'I miss you' },
    { time: 1.0004, rawText: '第三行也是译文' },
    { time: 2, rawText: '次の行' }
  ];
  const shifted = [
    { time: 11, rawText: '君を想う' },
    { time: 11, rawText: 'updated translation' },
    { time: 11.0004, rawText: 'translation 3' },
    { time: 22, rawText: '次の行' }
  ];
  const first = await buildLrcContentProjection(source);
  const second = await buildLrcContentProjection(shifted);

  assert.equal(first.lineCount, 2);
  assert.deepEqual(
    first.lines.map((line) => line.text),
    ['君を想う', '次の行']
  );
  assert.equal('fingerprint' in first.lines[0], false);
  assert.equal(first.contentHash, second.contentHash);
  assert.equal(await computeGrammarContentHash(['君を想う', '次の行']), first.contentHash);
});

test('v4 accepts canonical disk shape and rejects v1/v2/v3 plus removed fields', async () => {
  const { analysis } = await makeAnalysis([{ time: 1, rawText: '君を想う' }]);
  validateReady(analysis);

  for (const legacyVersion of [1, 2, 3]) {
    validateKeyword({ ...structuredClone(analysis), schemaVersion: legacyVersion }, 'unsupported-schema-version');
  }

  validateKeyword({ ...structuredClone(analysis), lines: [] }, 'additionalProperties');

  const withSegmentText = structuredClone(analysis) as GrammarAnalysisV4 & {
    meaningUnits: Array<{
      occurrences: Array<{ sourceSegments: Array<GrammarSourceSegment & { text?: string }> }>;
    }>;
  };
  withSegmentText.meaningUnits[0].occurrences[0].sourceSegments[0].text = '君を想う';
  validateKeyword(withSegmentText, 'additionalProperties');
});

test('pure structure validates canonical block order and collective line coverage', async () => {
  const { analysis } = await makeAnalysis([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' }
  ]);
  validateReady(analysis);

  const nonCanonical = structuredClone(analysis);
  nonCanonical.blocks[0].lineIds[0] = 'l_0001';
  validateKeyword(nonCanonical, 'unresolved-line');

  const uncovered = structuredClone(analysis);
  uncovered.blocks[0].lineIds.pop();
  validateKeyword(uncovered, 'uncovered-source-line');

  const descending = structuredClone(analysis);
  descending.blocks[0].lineIds = [grammarLineId(1), grammarLineId(0)];
  validateKeyword(descending, 'non-monotonic-block');

  const overlapping = await makeAnalysis(
    [
      { time: 1, rawText: '一行目' },
      { time: 2, rawText: '二行目' }
    ],
    (value, projection) => {
      value.meaningUnits = [];
      value.blocks = [];
      addBlock(value, projection, 'b_first', [0, 1]);
      addBlock(value, projection, 'b_overlap', [1]);
    }
  );
  validateReady(overlapping.analysis);
});

test('pure structure validates segment membership, cross-line continuity and positive integer spans', async () => {
  const { analysis } = await makeAnalysis(
    [
      { time: 1, rawText: 'abcdefgh' },
      { time: 2, rawText: 'ijklmnop' },
      { time: 3, rawText: 'qrstuvwx' }
    ],
    (value, projection) => {
      value.phrases = [
        {
          phraseId: 'p_segments',
          kind: 'phrase',
          surface: 'abcdefgh',
          role: 'phrase',
          labels: [],
          explanation: '测试片段',
          confidence: 0.8,
          occurrences: [
            {
              occurrenceId: 'po_segments',
              blockId: 'b_all',
              sourceSegments: [
                { lineId: projection.lines[0].lineId, start: 0, end: 8 },
                { lineId: projection.lines[2].lineId, start: 0, end: 8 }
              ]
            }
          ]
        }
      ];
    }
  );
  validateKeyword(analysis, 'source-segments-not-contiguous');

  const { analysis: membership } = await makeAnalysis(
    [
      { time: 1, rawText: 'abcdefgh' },
      { time: 2, rawText: 'ijklmnop' }
    ],
    (value, projection) => {
      value.meaningUnits = [];
      value.blocks = [];
      addBlock(value, projection, 'b_first', [0]);
      addBlock(value, projection, 'b_second', [1]);
      value.phrases = [
        {
          phraseId: 'p_membership',
          kind: 'phrase',
          surface: 'ijklmnop',
          role: 'phrase',
          labels: [],
          explanation: '测试片段',
          confidence: 0.8,
          occurrences: [
            {
              occurrenceId: 'po_membership',
              blockId: 'b_first',
              sourceSegments: [{ lineId: projection.lines[1].lineId, start: 0, end: 8 }]
            }
          ]
        }
      ];
    }
  );
  validateKeyword(membership, 'occurrence-block-mismatch');

  const { analysis: invalidSpan } = await makeAnalysis([{ time: 1, rawText: '君を想う' }]);
  invalidSpan.meaningUnits[0].occurrences[0].sourceSegments[0].end = 1;
  invalidSpan.meaningUnits[0].occurrences[0].sourceSegments[0].start = 1;
  validateKeyword(invalidSpan, 'invalid-codepoint-span');

  const { analysis: crossLineStart } = await makeAnalysis([
    { time: 1, rawText: 'abcdefgh' },
    { time: 2, rawText: 'ijklmnop' }
  ]);
  crossLineStart.meaningUnits[0].occurrences[0].sourceSegments[1].start = 1;
  validateKeyword(crossLineStart, 'source-segments-not-contiguous');

  const { analysis: stillStructural } = await makeAnalysis([{ time: 1, rawText: '君を想う' }]);
  stillStructural.meaningUnits[0].occurrences[0].sourceSegments[0].end = 99;
  validateReady(stillStructural);
});

test('content guards, duplicate IDs, learner language and nesting depth fail in pure structure', async () => {
  const { analysis } = await makeAnalysis([{ time: 1, rawText: '君を想う' }]);

  const withHtml = structuredClone(analysis);
  withHtml.meaningUnits[0].text = '<strong>不许</strong>';
  validateKeyword(withHtml, 'html');

  const withPath = structuredClone(analysis);
  withPath.extensions.sourcePath = 'F:/music/song.lrc';
  validateKeyword(withPath, 'absolute-path');

  const duplicateId = structuredClone(analysis);
  duplicateId.meaningUnits[0].meaningUnitId =
    duplicateId.phrases[0]?.phraseId ?? duplicateId.meaningUnits[0].meaningUnitId;
  duplicateId.phrases = [
    {
      phraseId: duplicateId.meaningUnits[0].meaningUnitId,
      kind: 'phrase',
      surface: '君を想う',
      role: 'phrase',
      labels: [],
      explanation: '重复 ID',
      confidence: 0.8,
      occurrences: [
        {
          occurrenceId: 'po_duplicate',
          blockId: 'b_all',
          sourceSegments: segmentsForLines(await buildLrcContentProjection([{ time: 1, rawText: '君を想う' }]), [0])
        }
      ]
    }
  ];
  validateKeyword(duplicateId, 'duplicate-id');

  const missingLanguage = structuredClone(analysis) as unknown as Record<string, unknown>;
  missingLanguage.extensions = {};
  assert.equal(validateGrammarAnalysisV4(missingLanguage).ok, false);

  const englishOnly = structuredClone(analysis);
  englishOnly.meaningUnits[0].text = 'This explanation is written only in English.';
  validateKeyword(englishOnly, 'learner-text-not-in-target-language');

  const englishLearner = structuredClone(englishOnly);
  englishLearner.extensions.learnerLanguage = 'en';
  validateReady(englishLearner);

  const deeplyNested = structuredClone(analysis);
  let nested: unknown = 'leaf';
  for (let depth = 0; depth < 200; depth += 1) {
    nested = [nested];
  }
  deeplyNested.extensions.deep = nested;
  validateKeyword(deeplyNested, 'content-nesting-too-deep');
});

test('repetition blocks, override rules, relations, notes and scopes stay in pure structure', async () => {
  const valid = await makeSharedAnalysis();
  validateReady(valid.analysis);

  const metadata = structuredClone(valid.analysis);
  metadata.blocks[0].labels = [{ namespace: 'discourse', key: 'metadata' }];
  validateKeyword(metadata, 'metadata-repetition-block');

  const duplicateBlock = structuredClone(valid.analysis);
  duplicateBlock.repetitionGroups[0].occurrences.push({
    occurrenceId: 'repo_duplicate',
    blockId: 'b_first',
    sourceSegments: structuredClone(duplicateBlock.repetitionGroups[0].occurrences[0].sourceSegments)
  });
  validateKeyword(duplicateBlock, 'repetition-duplicate-block');

  valid.analysis.grammarNotes.push({
    noteId: 'g_shared',
    scope: {
      blockIds: ['b_first', 'b_last'],
      phraseId: 'p_shared',
      occurrenceIds: ['po_first', 'po_last']
    },
    explanation: '同一条说明覆盖两个重复段。',
    labels: [],
    confidence: 0.8
  });
  valid.analysis.uncertainties.push({
    uncertaintyId: 'u_shared',
    scope: {
      blockIds: ['b_first', 'b_last'],
      phraseId: 'p_shared',
      occurrenceIds: ['po_first', 'po_last']
    },
    kind: 'ambiguity',
    message: '两个重复段的语气可能存在细微差异。',
    alternatives: ['语气相同', '末次语气更确认'],
    confidence: 0.6
  });
  valid.analysis.meaningUnits[0].occurrences[0].semanticOverride = {
    reason: '该段语境不同，需要单独释义。',
    text: '第一段的单独释义'
  };
  valid.analysis.phrases[0].occurrences[0].semanticOverride = {
    reason: '现场语境让短语语气更强。',
    gloss: '更强烈的主题短语'
  };
  validateReady(valid.analysis);

  const dangling = structuredClone(valid.analysis);
  dangling.grammarNotes[0].scope.blockIds = ['b_missing'];
  validateKeyword(dangling, 'unresolved-block');

  const gap = structuredClone(valid.analysis);
  gap.grammarNotes[0].scope.occurrenceIds = ['po_first'];
  validateKeyword(gap, 'scope-occurrence-block-gap');

  const selfRelation = structuredClone(valid.analysis);
  selfRelation.relations = [
    {
      relationId: 'r_self',
      fromPhraseId: 'p_shared',
      toPhraseId: 'p_shared',
      type: 'governs',
      labels: [],
      confidence: 0.5
    }
  ];
  validateKeyword(selfRelation, 'self-relation');

  const blankReason = structuredClone(valid.analysis);
  blankReason.phrases[0].occurrences[0].semanticOverride!.reason = '   ';
  validateKeyword(blankReason, 'empty-override-reason');

  const blankOverrideText = structuredClone(valid.analysis);
  blankOverrideText.meaningUnits[0].occurrences[0].semanticOverride!.text = '   ';
  validateKeyword(blankOverrideText, 'empty-override-text');
});

test('anchor hydrates lines, segment text, times, block order and language from projection', async () => {
  const { analysis } = await makeAnalysis(
    [
      { time: 1, rawText: '一行目' },
      { time: 2, rawText: '二行目' },
      { time: 3, rawText: '三行目' }
    ],
    (value, projection) => {
      value.meaningUnits = [];
      value.blocks = [];
      addBlock(value, projection, 'b_last', [2]);
      addBlock(value, projection, 'b_first', [0, 1]);
    }
  );
  analysis.source.sourceLanguages = ['ja', 'en'];
  const before = structuredClone(analysis);
  const projection = await buildLrcContentProjection([
    { time: 3, rawText: '一行目' },
    { time: 2.5, rawText: '二行目' },
    { time: 2.5, rawText: '（译文变更）' },
    { time: 3.5, rawText: '三行目' }
  ]);

  const result = await anchorGrammarAnalysisToLrc({ analysis, projection });
  assert.equal(result.status, 'ready');
  if (result.status !== 'ready') return;

  assert.equal(result.alignment, 'full');
  assert.equal(result.matchedLineCount, 3);
  assert.equal(result.unmatchedLineCount, 0);
  assert.deepEqual(
    result.analysis.lines.map((line) => line.timeMs),
    [3000, 2500, 3500]
  );
  assert.deepEqual(
    result.analysis.lines.map((line) => line.language),
    ['ja', 'ja', 'ja']
  );
  assert.deepEqual(
    result.analysis.blocks.map((block) => [block.blockId, block.startTimeMs, block.endTimeMs]),
    [
      ['b_first', 2500, 3000],
      ['b_last', 3500, 3500]
    ]
  );
  assert.deepEqual(
    result.analysis.meaningUnits
      .flatMap((unit) => unit.occurrences)
      .flatMap((occurrence) =>
        occurrence.sourceSegments.map((segment) => ({ lineId: segment.lineId, text: segment.text }))
      )
      .sort((left, right) => left.lineId.localeCompare(right.lineId))
      .map((segment) => segment.text),
    ['一行目', '二行目', '三行目']
  );
  assert.equal('fingerprint' in result.analysis.lines[0], false);
  assert.deepEqual(analysis, before, 'anchoring must not mutate the disk analysis');
});

test('anchor mismatch is unmatched and does not attempt a partial LCS projection', async () => {
  const { analysis } = await makeAnalysis([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' }
  ]);

  const extra = await buildLrcContentProjection([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' },
    { time: 3, rawText: '未分析行' }
  ]);
  const extraResult = await anchorGrammarAnalysisToLrc({ analysis, projection: extra });
  assert.deepEqual(extraResult, {
    status: 'unmatched',
    expected: analysis.source.contentHash,
    actual: extra.contentHash
  });

  const changed = await buildLrcContentProjection([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目を変えた' }
  ]);
  const changedResult = await anchorGrammarAnalysisToLrc({ analysis, projection: changed });
  assert.equal(changedResult.status, 'unmatched');
});

test('anchor checks projection-backed spans, phrase surfaces and repetition equivalence', async () => {
  const { analysis, projection } = await makeAnalysis([{ time: 1, rawText: '君を想う' }]);
  analysis.phrases = [
    {
      phraseId: 'p_bad',
      kind: 'phrase',
      surface: '君を想わない',
      role: 'phrase',
      labels: [],
      explanation: '错误 surface',
      confidence: 0.5,
      occurrences: [
        {
          occurrenceId: 'po_bad',
          blockId: 'b_all',
          sourceSegments: [{ lineId: projection.lines[0].lineId, start: 0, end: 3 }]
        }
      ]
    }
  ];
  validateReady(analysis);
  const surfaceResult = await anchorGrammarAnalysisToLrc({ analysis, projection });
  assert.deepEqual(surfaceResult, { status: 'invalid', code: 'reference-invalid' });

  const outOfRange = structuredClone(analysis);
  outOfRange.phrases[0].surface = '君を想';
  outOfRange.phrases[0].occurrences[0].sourceSegments[0].end = 99;
  validateReady(outOfRange);
  assert.equal((await anchorGrammarAnalysisToLrc({ analysis: outOfRange, projection })).status, 'invalid');

  const unequal = await makeSharedAnalysis('abcdefgh', 'abcdefgi');
  validateReady(unequal.analysis);
  assert.equal(
    (await anchorGrammarAnalysisToLrc({ analysis: unequal.analysis, projection: unequal.projection })).status,
    'invalid'
  );

  const short = await makeSharedAnalysis('abcdefg', 'abcdefg');
  validateReady(short.analysis);
  assert.equal(
    (await anchorGrammarAnalysisToLrc({ analysis: short.analysis, projection: short.projection })).status,
    'invalid'
  );
});

test('shared occurrence incomplete/mismatch and meaning coverage/overlap are anchor checks', async () => {
  const complete = await makeSharedAnalysis();
  validateReady(complete.analysis);
  assert.equal(
    (await anchorGrammarAnalysisToLrc({ analysis: complete.analysis, projection: complete.projection })).status,
    'ready'
  );

  const missing = structuredClone(complete.analysis);
  missing.phrases[0].occurrences.pop();
  validateReady(missing);
  assert.equal(
    (await anchorGrammarAnalysisToLrc({ analysis: missing, projection: complete.projection })).status,
    'invalid'
  );

  const mismatch = await makeAnalysis(
    [
      { time: 1, rawText: 'abcdefghabcdefgh' },
      { time: 2, rawText: 'middle!!' },
      { time: 3, rawText: 'abcdefghabcdefgh' }
    ],
    (value, projection) => {
      value.meaningUnits = [];
      value.blocks = [];
      const first = addBlock(value, projection, 'b_first', [0]);
      const middle = addBlock(value, projection, 'b_middle', [1]);
      const last = addBlock(value, projection, 'b_last', [2]);
      value.meaningUnits = [];
      attachSharedMeaning(value, projection, 'mu_shared', [
        { block: first, lineIndexes: [0] },
        { block: last, lineIndexes: [2] }
      ]);
      attachMeaning(value, projection, middle, [1]);
      value.repetitionGroups = [
        {
          repetitionId: 'rep_shared',
          occurrences: [
            {
              occurrenceId: 'repo_first',
              blockId: first.blockId,
              sourceSegments: segmentsForLines(projection, [0])
            },
            {
              occurrenceId: 'repo_last',
              blockId: last.blockId,
              sourceSegments: segmentsForLines(projection, [2])
            }
          ]
        }
      ];
      value.phrases = [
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
              blockId: first.blockId,
              sourceSegments: [{ lineId: projection.lines[0].lineId, start: 0, end: 8 }]
            },
            {
              occurrenceId: 'po_last',
              blockId: last.blockId,
              sourceSegments: [{ lineId: projection.lines[2].lineId, start: 8, end: 16 }]
            }
          ]
        }
      ];
    }
  );
  validateReady(mismatch.analysis);
  assert.equal(
    (await anchorGrammarAnalysisToLrc({ analysis: mismatch.analysis, projection: mismatch.projection })).status,
    'invalid'
  );

  const coverage = await makeAnalysis([
    { time: 1, rawText: '君を想う' },
    { time: 2, rawText: '夢を見る' }
  ]);
  coverage.analysis.meaningUnits[0].occurrences[0].sourceSegments.pop();
  validateReady(coverage.analysis);
  assert.equal(
    (await anchorGrammarAnalysisToLrc({ analysis: coverage.analysis, projection: coverage.projection })).status,
    'invalid'
  );

  const overlap = await makeAnalysis([
    { time: 1, rawText: '君を想う' },
    { time: 2, rawText: '夢を見る' }
  ]);
  overlap.analysis.meaningUnits = [
    {
      meaningUnitId: 'mu_first',
      text: '第一句意思',
      labels: [],
      confidence: 0.9,
      occurrences: [
        {
          occurrenceId: 'muo_first',
          blockId: 'b_all',
          sourceSegments: segmentsForLines(overlap.projection, [0])
        }
      ]
    },
    {
      meaningUnitId: 'mu_both',
      text: '整段意思',
      labels: [],
      confidence: 0.9,
      occurrences: [
        {
          occurrenceId: 'muo_both',
          blockId: 'b_all',
          sourceSegments: segmentsForLines(overlap.projection, [0, 1])
        }
      ]
    }
  ];
  overlap.analysis.blocks[0].meaning.parts = [
    { meaningUnitOccurrenceId: 'muo_first' },
    { meaningUnitOccurrenceId: 'muo_both' }
  ];
  validateReady(overlap.analysis);
  assert.equal(
    (await anchorGrammarAnalysisToLrc({ analysis: overlap.analysis, projection: overlap.projection })).status,
    'invalid'
  );
});

test('anchor normalizes NFC across lines for repetition, phrase and hydrated segment text', async () => {
  const { analysis, projection } = await makeAnalysis(
    [
      { time: 1, rawText: 'cafe' },
      { time: 2, rawText: '\u0301 emotion' },
      { time: 3, rawText: 'café emotion' }
    ],
    (value, projectionValue) => {
      value.meaningUnits = [];
      value.blocks = [];
      const first = addBlock(value, projectionValue, 'b_first', [0, 1]);
      const last = addBlock(value, projectionValue, 'b_last', [2]);
      value.meaningUnits = [];
      attachSharedMeaning(
        value,
        projectionValue,
        'mu_shared',
        [
          { block: first, lineIndexes: [0, 1] },
          { block: last, lineIndexes: [2] }
        ],
        '咖啡的香气与情绪'
      );
      value.repetitionGroups = [
        {
          repetitionId: 'rep_nfc',
          occurrences: [
            {
              occurrenceId: 'repo_nfc_first',
              blockId: first.blockId,
              sourceSegments: segmentsForLines(projectionValue, [0, 1])
            },
            {
              occurrenceId: 'repo_nfc_last',
              blockId: last.blockId,
              sourceSegments: segmentsForLines(projectionValue, [2])
            }
          ]
        }
      ];
      value.phrases = [
        {
          phraseId: 'p_nfc',
          kind: 'phrase',
          surface: 'café emotion',
          role: 'phrase',
          labels: [],
          explanation: '跨行组合字符短语',
          confidence: 0.8,
          occurrences: [
            {
              occurrenceId: 'po_nfc_first',
              blockId: first.blockId,
              sourceSegments: segmentsForLines(projectionValue, [0, 1])
            },
            {
              occurrenceId: 'po_nfc_last',
              blockId: last.blockId,
              sourceSegments: segmentsForLines(projectionValue, [2])
            }
          ]
        }
      ];
    }
  );
  validateReady(analysis);
  const result = await anchorGrammarAnalysisToLrc({ analysis, projection });
  assert.equal(result.status, 'ready');
  if (result.status !== 'ready') return;
  assert.deepEqual(
    result.analysis.phrases[0].occurrences[0].sourceSegments.map((segment) => segment.text),
    ['cafe', '\u0301 emotion']
  );
  assert.equal(
    result.analysis.repetitionGroups[0].occurrences
      .map((occurrence) =>
        occurrence.sourceSegments
          .map((segment) => segment.text)
          .join('')
          .normalize('NFC')
      )
      .every((text) => text === 'café emotion'),
    true
  );
});

test('cross-line surface spacing is checked at anchor for spaced and compact scripts', async () => {
  const { analysis, projection } = await makeAnalysis(
    [
      { time: 1, rawText: 'I kept the door' },
      { time: 2, rawText: 'open for your echo' }
    ],
    (value, projectionValue) => {
      value.source.sourceLanguages = ['en'];
      value.phrases = [
        {
          phraseId: 'p_en',
          kind: 'clause',
          surface: 'I kept the door open for your echo',
          role: 'clause',
          labels: [],
          explanation: '跨行英文需要空格',
          confidence: 0.9,
          occurrences: [
            {
              occurrenceId: 'po_en',
              blockId: 'b_all',
              sourceSegments: segmentsForLines(projectionValue, [0, 1])
            }
          ]
        }
      ];
    }
  );
  validateReady(analysis);
  assert.equal((await anchorGrammarAnalysisToLrc({ analysis, projection })).status, 'ready');

  const missingSpace = structuredClone(analysis);
  missingSpace.phrases[0].surface = 'I kept the dooropen for your echo';
  validateReady(missingSpace);
  assert.equal((await anchorGrammarAnalysisToLrc({ analysis: missingSpace, projection })).status, 'invalid');

  const japanese = await makeAnalysis(
    [
      { time: 1, rawText: '泣いたり' },
      { time: 2, rawText: '笑ったり' }
    ],
    (value, projectionValue) => {
      value.phrases = [
        {
          phraseId: 'p_ja',
          kind: 'clause',
          surface: '泣いたり 笑ったり',
          role: 'clause',
          labels: [],
          explanation: '日语跨行并列结构',
          confidence: 0.9,
          occurrences: [
            {
              occurrenceId: 'po_ja',
              blockId: 'b_all',
              sourceSegments: segmentsForLines(projectionValue, [0, 1])
            }
          ]
        }
      ];
    }
  );
  validateReady(japanese.analysis);
  assert.equal(
    (await anchorGrammarAnalysisToLrc({ analysis: japanese.analysis, projection: japanese.projection })).status,
    'ready'
  );
});

test('joinSegmentTexts：英语词距、标点与中日文紧凑边界共用同一规则', () => {
  assert.equal(joinSegmentTexts(['I kept the door', 'open for your echo']), 'I kept the door open for your echo');
  assert.equal(joinSegmentTexts(['open', ',', 'for', 'your', 'echo', '!']), 'open, for your echo!');
  assert.equal(joinSegmentTexts(['already ', 'spaced']), 'already spaced');
  assert.equal(joinSegmentTexts(['泣いたり', '笑ったり']), '泣いたり笑ったり');
  assert.equal(joinSegmentTexts(['你好。', '世界。']), '你好。世界。');
});

test('Unicode ranges use code points and reject UTF-16 lookalike ranges at anchor', async () => {
  assert.equal(codePointLength('😀'), 1);
  assert.equal(codePointLength('e\u0301'), 2);
  assert.equal(sliceByCodePoint('😀e\u0301', 1, 3), 'e\u0301');

  const { analysis, projection } = await makeAnalysis([{ time: 1, rawText: '😀e\u0301' }]);
  analysis.phrases = [
    {
      phraseId: 'p_emoji',
      kind: 'token',
      surface: '😀e\u0301',
      role: 'token',
      labels: [],
      explanation: 'emoji token',
      confidence: 0.9,
      occurrences: [
        {
          occurrenceId: 'po_emoji',
          blockId: 'b_all',
          sourceSegments: [{ lineId: projection.lines[0].lineId, start: 0, end: 3 }]
        }
      ]
    }
  ];
  validateReady(analysis);
  assert.equal((await anchorGrammarAnalysisToLrc({ analysis, projection })).status, 'ready');

  analysis.phrases[0].occurrences[0].sourceSegments[0].end = 2;
  validateReady(analysis);
  assert.equal((await anchorGrammarAnalysisToLrc({ analysis, projection })).status, 'invalid');
});
