import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  anchorGrammarAnalysisToLrc,
  buildLrcContentProjection,
  codePointLength,
  computeGrammarContentHash,
  grammarLineFingerprint,
  grammarLineId,
  sliceByCodePoint,
  validateGrammarAnalysisV3,
  type GrammarAnalysisV3,
  type GrammarBlockV3,
  type GrammarSourceSegment
} from '../src/index.js';

type InputLine = { time: number; rawText: string };

function segmentsForLines(
  analysis: Pick<GrammarAnalysisV3, 'lines'>,
  lineIndexes: readonly number[]
): GrammarSourceSegment[] {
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

function attachMeaning(
  analysis: GrammarAnalysisV3,
  block: GrammarBlockV3,
  lineIndexes: readonly number[],
  text = '整段意思'
): void {
  const suffix = block.blockId.slice(2);
  const unitId = `mu_${suffix}`;
  const occurrenceId = `muo_${suffix}`;
  analysis.meaningUnits.push({
    meaningUnitId: unitId,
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

function attachSharedMeaning(
  analysis: GrammarAnalysisV3,
  unitId: string,
  entries: Array<{ block: GrammarBlockV3; lineIndexes: readonly number[] }>,
  text = '共享段落意思'
): void {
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

function addBlock(
  analysis: GrammarAnalysisV3,
  blockId: string,
  lineIndexes: readonly number[],
  options: { meaning?: string; labels?: GrammarBlockV3['labels'] } = {}
): GrammarBlockV3 {
  const block: GrammarBlockV3 = {
    blockId,
    lineIds: lineIndexes.map((index) => analysis.lines[index].lineId),
    meaning: { parts: [] },
    labels: options.labels ?? [],
    confidence: 0.9
  };
  analysis.blocks.push(block);
  attachMeaning(analysis, block, lineIndexes, options.meaning);
  return block;
}

async function makeAnalysis(
  lines: InputLine[],
  extra?: (analysis: GrammarAnalysisV3) => void
): Promise<GrammarAnalysisV3> {
  const projection = await buildLrcContentProjection(lines);
  const analysis: GrammarAnalysisV3 = {
    schema: 'sakurauta.lyrics-grammar-analysis',
    schemaVersion: 3,
    source: {
      sourceLanguages: ['ja'],
      lineCount: projection.lineCount,
      contentHash: projection.contentHash
    },
    lines: projection.lines.map((line) => ({
      lineId: line.lineId,
      sourceOrder: line.sourceOrder,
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
  addBlock(
    analysis,
    'b_all',
    analysis.lines.map((_, index) => index)
  );
  extra?.(analysis);
  return analysis;
}

function validateReady(analysis: GrammarAnalysisV3): void {
  const result = validateGrammarAnalysisV3(analysis);
  assert.deepEqual(result.ok, true, result.ok ? undefined : JSON.stringify(result.issue));
}

function validateKeyword(analysis: GrammarAnalysisV3, keyword: string): void {
  const result = validateGrammarAnalysisV3(analysis);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.issue.keyword, keyword, JSON.stringify(result.issue));
  }
}

async function makeSharedAnalysis(firstText = 'abcdefgh', lastText = 'abcdefgh'): Promise<GrammarAnalysisV3> {
  return makeAnalysis(
    [
      { time: 1, rawText: firstText },
      { time: 2, rawText: 'middle!!' },
      { time: 3, rawText: lastText }
    ],
    (analysis) => {
      analysis.meaningUnits = [];
      analysis.blocks = [];
      addBlock(analysis, 'b_first', [0]);
      addBlock(analysis, 'b_middle', [1]);
      addBlock(analysis, 'b_last', [2]);
      analysis.meaningUnits = [];
      attachSharedMeaning(analysis, 'mu_shared', [
        { block: analysis.blocks[0], lineIndexes: [0] },
        { block: analysis.blocks[2], lineIndexes: [2] }
      ]);
      attachMeaning(analysis, analysis.blocks[1], [1]);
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
              sourceSegments: segmentsForLines(analysis, [0])
            },
            {
              occurrenceId: 'po_last',
              blockId: 'b_last',
              sourceSegments: segmentsForLines(analysis, [2])
            }
          ]
        }
      ];
    }
  );
}

test('lineId / fingerprint：1-based 顺序行 ID，NFC 只进入 fingerprint', async () => {
  assert.equal(grammarLineId(0), 'l_001');
  assert.equal(grammarLineId(1), 'l_002');
  assert.equal(grammarLineId(999), 'l_1000');

  const nfc = await grammarLineFingerprint('café');
  const nfd = await grammarLineFingerprint('cafe\u0301');
  assert.equal(nfc, nfd);
});

test('投影：只要第 1 条正文；译文与时间戳变更不改变 contentHash', async () => {
  const source = [
    { time: 1.0, rawText: '君を想う' },
    { time: 1.0, rawText: 'I miss you' },
    { time: 1.0004, rawText: '第三行也是译文' },
    { time: 2.0, rawText: '次の行' }
  ];
  const coverChangedTimingAndTranslation = [
    { time: 11.0, rawText: '君を想う' },
    { time: 11.0, rawText: 'updated translation' },
    { time: 11.0004, rawText: 'translation 3' },
    { time: 22.0, rawText: '次の行' }
  ];

  const first = await buildLrcContentProjection(source);
  const second = await buildLrcContentProjection(coverChangedTimingAndTranslation);

  assert.equal(first.lineCount, 2);
  assert.deepEqual(
    first.lines.map((line) => line.text),
    ['君を想う', '次の行']
  );
  assert.equal(first.contentHash, second.contentHash);
  assert.equal(await computeGrammarContentHash(['君を想う', '次の行']), first.contentHash);
});

test('Schema v3：合法对象通过；v1 与 v2 返回 unsupported-schema-version', async () => {
  const valid = await makeAnalysis([{ time: 1, rawText: '君を想う' }]);
  assert.equal(validateGrammarAnalysisV3(valid).ok, true);

  for (const legacyVersion of [1, 2]) {
    const legacy = { ...structuredClone(valid), schemaVersion: legacyVersion };
    const result = validateGrammarAnalysisV3(legacy);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.issue.keyword, 'unsupported-schema-version');
    }
  }
});

test('内容守卫：HTML、路径、重复 ID、learner language 与过深内容被拒绝', async () => {
  const base = await makeAnalysis([{ time: 1, rawText: '君を想う' }]);

  const withHtml = structuredClone(base);
  withHtml.meaningUnits[0].text = '<strong>不许</strong>';
  validateKeyword(withHtml, 'html');

  const withPath = structuredClone(base);
  withPath.extensions.sourcePath = 'F:/music/song.lrc';
  validateKeyword(withPath, 'absolute-path');

  const duplicateId = structuredClone(base);
  duplicateId.blocks[0].blockId = duplicateId.lines[0].lineId;
  validateKeyword(duplicateId, 'duplicate-id');

  const missingLanguage = structuredClone(base) as unknown as Record<string, unknown>;
  missingLanguage.extensions = {};
  const missingResult = validateGrammarAnalysisV3(missingLanguage);
  assert.equal(missingResult.ok, false);

  const englishOnly = structuredClone(base);
  englishOnly.meaningUnits[0].text = 'This explanation is written only in English.';
  validateKeyword(englishOnly, 'learner-text-not-in-target-language');

  const englishLearner = structuredClone(englishOnly);
  englishLearner.extensions.learnerLanguage = 'en';
  validateReady(englishLearner);

  const deeplyNested = structuredClone(base);
  let nested: unknown = 'leaf';
  for (let depth = 0; depth < 200; depth += 1) {
    nested = [nested];
  }
  deeplyNested.extensions.deep = nested;
  validateKeyword(deeplyNested, 'content-nesting-too-deep');
});

test('repetition：相等、最少 8 code point、连续跨行、一块一 occurrence 都校验', async () => {
  const valid = await makeSharedAnalysis();
  validateReady(valid);

  const mismatch = await makeSharedAnalysis('abcdefgh', 'abcdefgi');
  validateKeyword(mismatch, 'repetition-text-mismatch');

  const short = await makeSharedAnalysis('abcdefg', 'abcdefg');
  validateKeyword(short, 'repetition-too-short');

  const duplicateBlock = structuredClone(valid);
  duplicateBlock.repetitionGroups[0].occurrences.push({
    occurrenceId: 'repo_duplicate',
    blockId: 'b_first',
    sourceSegments: segmentsForLines(duplicateBlock, [0])
  });
  validateKeyword(duplicateBlock, 'repetition-duplicate-block');

  const nonContiguous = await makeAnalysis([
    { time: 1, rawText: 'abcdefgh' },
    { time: 2, rawText: 'ijklmnop' }
  ]);
  nonContiguous.blocks.push({
    blockId: 'b_placeholder',
    lineIds: [nonContiguous.lines[0].lineId],
    meaning: { parts: [] },
    labels: [],
    confidence: 0.5
  });
  attachMeaning(nonContiguous, nonContiguous.blocks.at(-1)!, [0]);
  nonContiguous.repetitionGroups = [
    {
      repetitionId: 'rep_cross',
      occurrences: [
        {
          occurrenceId: 'repo_a',
          blockId: 'b_all',
          sourceSegments: [
            { lineId: nonContiguous.lines[0].lineId, start: 0, end: 7, text: 'abcdefg' },
            { lineId: nonContiguous.lines[1].lineId, start: 0, end: 8, text: 'ijklmnop' }
          ]
        },
        {
          occurrenceId: 'repo_b',
          blockId: 'b_placeholder',
          sourceSegments: [{ lineId: nonContiguous.lines[0].lineId, start: 0, end: 8, text: 'abcdefgh' }]
        }
      ]
    }
  ];
  validateKeyword(nonContiguous, 'source-segments-not-contiguous');
});

test('shared occurrence：缺成员 / 偏移不一致分别返回 incomplete / mismatch', async () => {
  const missing = await makeSharedAnalysis();
  missing.phrases[0].occurrences.pop();
  validateKeyword(missing, 'shared-occurrence-incomplete');

  const mismatch = await makeAnalysis(
    [
      { time: 1, rawText: 'abcdefghabcdefgh' },
      { time: 2, rawText: 'middle!!' },
      { time: 3, rawText: 'abcdefghabcdefgh' }
    ],
    (analysis) => {
      analysis.meaningUnits = [];
      analysis.blocks = [];
      addBlock(analysis, 'b_first', [0]);
      addBlock(analysis, 'b_middle', [1]);
      addBlock(analysis, 'b_last', [2]);
      analysis.meaningUnits = [];
      attachSharedMeaning(analysis, 'mu_shared', [
        { block: analysis.blocks[0], lineIndexes: [0] },
        { block: analysis.blocks[2], lineIndexes: [2] }
      ]);
      attachMeaning(analysis, analysis.blocks[1], [1]);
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
              sourceSegments: [{ lineId: analysis.lines[2].lineId, start: 8, end: 16, text: 'abcdefgh' }]
            }
          ]
        }
      ];
    }
  );
  validateKeyword(mismatch, 'shared-occurrence-mismatch');
});

test('meaning：parts 必须覆盖 block 的每一行', async () => {
  const analysis = await makeAnalysis([
    { time: 1, rawText: '君を想う' },
    { time: 2, rawText: '夢を見る' }
  ]);
  analysis.meaningUnits[0].occurrences[0].sourceSegments = analysis.meaningUnits[0].occurrences[0].sourceSegments.slice(
    0,
    1
  );
  validateKeyword(analysis, 'meaning-coverage-gap');
});

test('meaning parts：必须按 source order 且不得重叠；metadata 不得进入 repetition', async () => {
  const overlap = await makeAnalysis([
    { time: 1, rawText: '君を想う' },
    { time: 2, rawText: '夢を見る' }
  ]);
  overlap.meaningUnits = [
    {
      meaningUnitId: 'mu_first',
      text: '第一句意思',
      labels: [],
      confidence: 0.9,
      occurrences: [
        {
          occurrenceId: 'muo_first',
          blockId: 'b_all',
          sourceSegments: segmentsForLines(overlap, [0])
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
          sourceSegments: segmentsForLines(overlap, [0, 1])
        }
      ]
    }
  ];
  overlap.blocks[0].meaning.parts = [{ meaningUnitOccurrenceId: 'muo_first' }, { meaningUnitOccurrenceId: 'muo_both' }];
  validateKeyword(overlap, 'meaning-part-overlap');

  const metadata = await makeSharedAnalysis();
  metadata.blocks[0].labels = [{ namespace: 'discourse', key: 'metadata' }];
  validateKeyword(metadata, 'metadata-repetition-block');
});

test('scope：多 block canonical note 合法；悬空 block / occurrence 缺口 invalid', async () => {
  const valid = await makeSharedAnalysis();
  valid.grammarNotes.push({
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
  valid.uncertainties.push({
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
  validateReady(valid);

  const dangling = structuredClone(valid);
  dangling.grammarNotes[0].scope.blockIds = ['b_missing'];
  validateKeyword(dangling, 'unresolved-block');

  const gap = structuredClone(valid);
  gap.grammarNotes[0].scope.occurrenceIds = ['po_first'];
  validateKeyword(gap, 'scope-occurrence-block-gap');

  const noPhrase = structuredClone(valid);
  delete noPhrase.grammarNotes[0].scope.phraseId;
  validateKeyword(noPhrase, 'scope-occurrence-without-phrase');

  const unresolvedUncertainty = structuredClone(valid);
  unresolvedUncertainty.uncertainties[0].scope.blockIds = ['b_missing'];
  validateKeyword(unresolvedUncertainty, 'unresolved-block');
});

test('override：phrase / meaning-unit 仅在非空 reason 下生效，字段结构保持 v2', async () => {
  const valid = await makeSharedAnalysis();
  valid.meaningUnits[0].occurrences[0].semanticOverride = {
    reason: '该段语境不同，需要单独释义。',
    text: '第一段的单独释义'
  };
  valid.phrases[0].occurrences[0].semanticOverride = {
    reason: '现场语境让短语语气更强。',
    gloss: '更强烈的主题短语'
  };
  validateReady(valid);

  const blankReason = structuredClone(valid);
  blankReason.phrases[0].occurrences[0].semanticOverride!.reason = '   ';
  validateKeyword(blankReason, 'empty-override-reason');

  const blankText = structuredClone(valid);
  blankText.meaningUnits[0].occurrences[0].semanticOverride!.text = '   ';
  validateKeyword(blankText, 'empty-override-text');
});

test('引用：phrase surface、relation、悬空 scope、越界 segment 都 invalid', async () => {
  const base = await makeAnalysis([
    { time: 1, rawText: '君を想う' },
    { time: 2, rawText: '夢を見る' }
  ]);
  const surface = structuredClone(base);
  surface.phrases = [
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
          sourceSegments: [{ lineId: surface.lines[0].lineId, start: 0, end: 3, text: '君を想' }]
        }
      ]
    }
  ];
  validateKeyword(surface, 'surface-mismatch');

  const relation = structuredClone(base);
  relation.relations = [
    {
      relationId: 'r_bad',
      fromPhraseId: 'p_missing',
      toPhraseId: 'p_missing_two',
      type: 'governs',
      labels: [],
      confidence: 0.5
    }
  ];
  validateKeyword(relation, 'unresolved-phrase');

  const outOfRange = structuredClone(base);
  outOfRange.meaningUnits[0].occurrences[0].sourceSegments[0].end = 99;
  validateKeyword(outOfRange, 'invalid-codepoint-span');
});

test('Unicode：组合字符与 emoji 按 code point 计数', async () => {
  const analysis = await makeAnalysis([{ time: 1, rawText: '😀e\u0301' }]);
  assert.equal(codePointLength('😀'), 1);
  assert.equal(codePointLength('e\u0301'), 2);
  assert.equal(sliceByCodePoint('😀e\u0301', 1, 3), 'e\u0301');
  analysis.lines[0].languageSpans = [
    { start: 0, end: 1, language: 'ja' },
    { start: 1, end: 3, language: 'ja' }
  ];
  validateReady(analysis);
});

test('内容锚定：翻译与时间戳-only 变化（含翻唱）均走 O(N) 快路径返回 full，块按 sourceOrder 排序', async () => {
  const original = [
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' },
    { time: 3, rawText: '三行目' }
  ];
  const analysis = await makeAnalysis(original);

  const shiftedProjection = await buildLrcContentProjection([
    { time: 3, rawText: '一行目' },
    { time: 2.5, rawText: '二行目' },
    { time: 2.5, rawText: '（译文变更）' },
    { time: 3.5, rawText: '三行目' }
  ]);
  assert.equal(analysis.source.contentHash, shiftedProjection.contentHash);

  const result = await anchorGrammarAnalysisToLrc({ analysis, projection: shiftedProjection });
  assert.equal(result.status, 'ready');
  if (result.status !== 'ready') {
    return;
  }
  assert.equal(result.alignment, 'full');
  assert.equal(result.matchedLineCount, 3);
  assert.equal(result.unmatchedLineCount, 0);
  assert.deepEqual(
    result.analysis.lines.map((line) => line.timeMs),
    [3000, 2500, 3500]
  );
  assert.deepEqual(
    result.analysis.blocks.map((block) => [block.startTimeMs, block.endTimeMs]),
    [[2500, 3500]]
  );
});

test('内容锚定：多出未分析行返回 partial，缺失行仅保留可完整对齐块', async () => {
  const analysis = await makeAnalysis([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' }
  ]);
  const projectionWithExtra = await buildLrcContentProjection([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' },
    { time: 3, rawText: '未分析行' }
  ]);

  const extraResult = await anchorGrammarAnalysisToLrc({ analysis, projection: projectionWithExtra });
  assert.equal(extraResult.status, 'ready');
  if (extraResult.status !== 'ready') {
    return;
  }
  assert.equal(extraResult.alignment, 'partial');
  assert.equal(extraResult.matchedLineCount, 2);
  assert.equal(extraResult.totalLineCount, 3);
  assert.equal(extraResult.analysis.lines.length, 3);

  const multiBlockAnalysis = await makeAnalysis(
    [
      { time: 1, rawText: '一行目' },
      { time: 2, rawText: '缺失行' },
      { time: 3, rawText: '三行目' }
    ],
    (value) => {
      value.meaningUnits = [];
      value.blocks = [];
      addBlock(value, 'b_last', [2]);
      addBlock(value, 'b_first', [0]);
    }
  );
  const shrunkProjection = await buildLrcContentProjection([
    { time: 1.5, rawText: '一行目' },
    { time: 3.5, rawText: '三行目' }
  ]);
  const partialResult = await anchorGrammarAnalysisToLrc({
    analysis: multiBlockAnalysis,
    projection: shrunkProjection
  });
  assert.equal(partialResult.status, 'ready');
  if (partialResult.status !== 'ready') {
    return;
  }
  assert.equal(partialResult.alignment, 'partial');
  assert.deepEqual(
    partialResult.analysis.blocks.map((block) => block.blockId),
    ['b_first', 'b_last'],
    'blocks sorted by first line sourceOrder'
  );
});

test('内容锚定：插入在块中间的行破坏连续跨行，以及正文全异均返回 unmatched', async () => {
  const analysis = await makeAnalysis([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' }
  ]);
  const brokenSpanProjection = await buildLrcContentProjection([
    { time: 1, rawText: '一行目' },
    { time: 1.5, rawText: '未分析行' },
    { time: 2, rawText: '二行目' }
  ]);
  assert.equal((await anchorGrammarAnalysisToLrc({ analysis, projection: brokenSpanProjection })).status, 'unmatched');

  const unmatchedProjection = await buildLrcContentProjection([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目を変えた' }
  ]);
  const unmatchedResult = await anchorGrammarAnalysisToLrc({ analysis, projection: unmatchedProjection });
  assert.equal(unmatchedResult.status, 'unmatched');
  if (unmatchedResult.status === 'unmatched') {
    assert.match(unmatchedResult.expected, /^sha256:/);
    assert.match(unmatchedResult.actual, /^sha256:/);
  }
});

test('跨行 NFC composition：分段原文可映射到同一个规范化 repetition / phrase 区间', async () => {
  const analysis = await makeAnalysis(
    [
      { time: 1, rawText: 'cafe' },
      { time: 2, rawText: '\u0301 emotion' },
      { time: 3, rawText: 'café emotion' }
    ],
    (value) => {
      value.meaningUnits = [];
      value.blocks = [];
      addBlock(value, 'b_first', [0, 1]);
      addBlock(value, 'b_last', [2]);
      value.meaningUnits = [];
      attachSharedMeaning(
        value,
        'mu_shared',
        [
          { block: value.blocks[0], lineIndexes: [0, 1] },
          { block: value.blocks[1], lineIndexes: [2] }
        ],
        '咖啡的香气与情绪'
      );
      value.repetitionGroups = [
        {
          repetitionId: 'rep_nfc',
          occurrences: [
            {
              occurrenceId: 'repo_nfc_first',
              blockId: 'b_first',
              sourceSegments: segmentsForLines(value, [0, 1])
            },
            {
              occurrenceId: 'repo_nfc_last',
              blockId: 'b_last',
              sourceSegments: segmentsForLines(value, [2])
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
              blockId: 'b_first',
              sourceSegments: segmentsForLines(value, [0, 1])
            },
            {
              occurrenceId: 'po_nfc_last',
              blockId: 'b_last',
              sourceSegments: segmentsForLines(value, [2])
            }
          ]
        }
      ];
    }
  );
  validateReady(analysis);
});

test('跨行 surface 拼接：空格语种强制单空格，CJK 允许无空格或单空格，禁止多余空格', async () => {
  const english = await makeAnalysis(
    [
      { time: 1, rawText: 'I kept the door' },
      { time: 2, rawText: 'open for your echo' }
    ],
    (value) => {
      value.source.sourceLanguages = ['en'];
      value.lines.forEach((line) => {
        line.language = 'en';
      });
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
              sourceSegments: segmentsForLines(value, [0, 1])
            }
          ]
        }
      ];
    }
  );
  validateReady(english);

  const englishMissingSpace = structuredClone(english);
  englishMissingSpace.phrases[0].surface = 'I kept the dooropen for your echo';
  validateKeyword(englishMissingSpace, 'surface-mismatch');

  const englishDoubleSpace = structuredClone(english);
  englishDoubleSpace.phrases[0].surface = 'I kept the door  open for your echo';
  validateKeyword(englishDoubleSpace, 'surface-mismatch');

  const korean = await makeAnalysis(
    [
      { time: 1, rawText: '너에게 보내는' },
      { time: 2, rawText: '짧은 편지야' }
    ],
    (value) => {
      value.source.sourceLanguages = ['ko'];
      value.lines.forEach((line) => {
        line.language = 'ko';
      });
      value.phrases = [
        {
          phraseId: 'p_ko',
          kind: 'phrase',
          surface: '너에게 보내는 짧은 편지야',
          role: 'phrase',
          labels: [],
          explanation: '跨行韩文需要空格',
          confidence: 0.9,
          occurrences: [
            {
              occurrenceId: 'po_ko',
              blockId: 'b_all',
              sourceSegments: segmentsForLines(value, [0, 1])
            }
          ]
        }
      ];
    }
  );
  validateReady(korean);

  const koreanMissingSpace = structuredClone(korean);
  koreanMissingSpace.phrases[0].surface = '너에게 보내는짧은 편지야';
  validateKeyword(koreanMissingSpace, 'surface-mismatch');

  const japaneseJoined = await makeAnalysis(
    [
      { time: 1, rawText: '泣いたり' },
      { time: 2, rawText: '笑ったり' }
    ],
    (value) => {
      value.phrases = [
        {
          phraseId: 'p_ja',
          kind: 'clause',
          surface: '泣いたり笑ったり',
          role: 'clause',
          labels: [],
          explanation: '日语跨行并列结构',
          confidence: 0.9,
          occurrences: [
            {
              occurrenceId: 'po_ja',
              blockId: 'b_all',
              sourceSegments: segmentsForLines(value, [0, 1])
            }
          ]
        }
      ];
    }
  );
  validateReady(japaneseJoined);

  const japaneseSpaced = structuredClone(japaneseJoined);
  japaneseSpaced.phrases[0].surface = '泣いたり 笑ったり';
  validateReady(japaneseSpaced);

  const japaneseDoubleSpaced = structuredClone(japaneseJoined);
  japaneseDoubleSpaced.phrases[0].surface = '泣いたり  笑ったり';
  validateKeyword(japaneseDoubleSpaced, 'surface-mismatch');

  const japaneseBracket = await makeAnalysis(
    [
      { time: 1, rawText: '「泣いたり' },
      { time: 2, rawText: '笑ったり」' }
    ],
    (value) => {
      value.phrases = [
        {
          phraseId: 'p_ja_bracket',
          kind: 'clause',
          surface: '「泣いたり 笑ったり」',
          role: 'clause',
          labels: [],
          explanation: '日语跨行括号内',
          confidence: 0.9,
          occurrences: [
            {
              occurrenceId: 'po_ja_bracket',
              blockId: 'b_all',
              sourceSegments: segmentsForLines(value, [0, 1])
            }
          ]
        }
      ];
    }
  );
  validateReady(japaneseBracket);

  const japaneseOpeningBracketSpace = await makeAnalysis(
    [
      { time: 1, rawText: '「' },
      { time: 2, rawText: '笑ったり」' }
    ],
    (value) => {
      value.phrases = [
        {
          phraseId: 'p_ja_open',
          kind: 'clause',
          surface: '「 笑ったり」',
          role: 'clause',
          labels: [],
          explanation: '左括号后不允许空格',
          confidence: 0.9,
          occurrences: [
            {
              occurrenceId: 'po_ja_open',
              blockId: 'b_all',
              sourceSegments: segmentsForLines(value, [0, 1])
            }
          ]
        }
      ];
    }
  );
  validateKeyword(japaneseOpeningBracketSpace, 'surface-mismatch');
});

test('跨行空格 BlockView：英文跨行重复组与单行重复文本区间一致', async () => {
  const analysis = await makeAnalysis(
    [
      { time: 1, rawText: 'I kept the door' },
      { time: 2, rawText: 'open now' },
      { time: 3, rawText: 'I kept the door open now' }
    ],
    (value) => {
      value.source.sourceLanguages = ['en'];
      value.lines.forEach((line) => {
        line.language = 'en';
      });
      value.blocks = [];
      addBlock(value, 'b_first', [0, 1]);
      addBlock(value, 'b_last', [2]);
      value.meaningUnits = [];
      attachSharedMeaning(
        value,
        'mu_en_shared',
        [
          { block: value.blocks[0], lineIndexes: [0, 1] },
          { block: value.blocks[1], lineIndexes: [2] }
        ],
        '我现在一直让门开着。'
      );
      value.repetitionGroups = [
        {
          repetitionId: 'rep_en_cross',
          occurrences: [
            {
              occurrenceId: 'repo_en_first',
              blockId: 'b_first',
              sourceSegments: segmentsForLines(value, [0, 1])
            },
            {
              occurrenceId: 'repo_en_last',
              blockId: 'b_last',
              sourceSegments: segmentsForLines(value, [2])
            }
          ]
        }
      ];
      value.phrases = [
        {
          phraseId: 'p_en_shared',
          kind: 'clause',
          surface: 'I kept the door open now',
          role: 'clause',
          labels: [],
          explanation: '跨行与单行共享英文短语',
          confidence: 0.9,
          occurrences: [
            {
              occurrenceId: 'po_en_first',
              blockId: 'b_first',
              sourceSegments: segmentsForLines(value, [0, 1])
            },
            {
              occurrenceId: 'po_en_last',
              blockId: 'b_last',
              sourceSegments: segmentsForLines(value, [2])
            }
          ]
        }
      ];
    }
  );
  validateReady(analysis);
});
