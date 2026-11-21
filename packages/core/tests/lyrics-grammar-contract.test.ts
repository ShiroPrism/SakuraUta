import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLrcTextProjection,
  codePointLength,
  grammarLineFingerprint,
  grammarLineId,
  reanchorGrammarAnalysisAgainstProjection,
  retimeGrammarAnalysisForTimelineEdit,
  sliceByCodePoint,
  validateGrammarAnalysisAgainstProjection,
  validateGrammarAnalysisV2,
  type GrammarAnalysisV2,
  type GrammarBlockV2,
  type GrammarSourceSegment
} from '../src/index.js';

const SONG_ID = 'Artist - Song';

type InputLine = { time: number; rawText: string };

function segmentsForLines(
  analysis: Pick<GrammarAnalysisV2, 'lines'>,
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
  analysis: GrammarAnalysisV2,
  block: GrammarBlockV2,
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
  analysis: GrammarAnalysisV2,
  unitId: string,
  entries: Array<{ block: GrammarBlockV2; lineIndexes: readonly number[] }>,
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
  analysis: GrammarAnalysisV2,
  blockId: string,
  lineIndexes: readonly number[],
  options: { meaning?: string; labels?: GrammarBlockV2['labels'] } = {}
): GrammarBlockV2 {
  const block: GrammarBlockV2 = {
    blockId,
    lineIds: lineIndexes.map((index) => analysis.lines[index].lineId),
    startTimeMs: analysis.lines[Math.min(...lineIndexes)].timeMs,
    endTimeMs: analysis.lines[Math.max(...lineIndexes)].timeMs,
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
  extra?: (analysis: GrammarAnalysisV2) => void
): Promise<GrammarAnalysisV2> {
  const projection = await buildLrcTextProjection({ songId: SONG_ID, lines });
  const analysis: GrammarAnalysisV2 = {
    schema: 'sakurauta.lyrics-grammar-analysis',
    schemaVersion: 2,
    source: {
      lrcFile: 'song.lrc',
      songId: SONG_ID,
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
  addBlock(
    analysis,
    'b_all',
    analysis.lines.map((_, index) => index)
  );
  extra?.(analysis);
  return analysis;
}

function validateReady(analysis: GrammarAnalysisV2): void {
  const result = validateGrammarAnalysisV2(analysis);
  assert.deepEqual(result.ok, true, result.ok ? undefined : JSON.stringify(result.issue));
}

function validateKeyword(analysis: GrammarAnalysisV2, keyword: string): void {
  const result = validateGrammarAnalysisV2(analysis);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.issue.keyword, keyword, JSON.stringify(result.issue));
  }
}

async function makeSharedAnalysis(firstText = 'abcdefgh', lastText = 'abcdefgh'): Promise<GrammarAnalysisV2> {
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

test('lineId / fingerprint：重复正文跨时间戳唯一，NFC 只进入 fingerprint', async () => {
  const a = await grammarLineId({ songId: SONG_ID, timeMs: 1000, sameTimestampOrdinal: 0, text: '同じ' });
  const b = await grammarLineId({ songId: SONG_ID, timeMs: 2000, sameTimestampOrdinal: 0, text: '同じ' });
  assert.notEqual(a, b);
  assert.match(a, /^l_[0-9a-f]{16}$/);

  const nfc = await grammarLineFingerprint('café');
  const nfd = await grammarLineFingerprint('cafe\u0301');
  assert.equal(nfc, nfd);
});

test('投影：只要第 1 条正文；同时间戳第 2/3 条及译文变更不改变 hash', async () => {
  const source = [
    { time: 1.0, rawText: '君を想う' },
    { time: 1.0, rawText: 'I miss you' },
    { time: 1.0004, rawText: '第三行也是译文' },
    { time: 2.0, rawText: '次の行' }
  ];
  const changedTranslation = [
    source[0],
    { time: 1.0, rawText: 'updated translation' },
    { time: 1.0004, rawText: 'translation 3' },
    source[3]
  ];

  const first = await buildLrcTextProjection({ songId: SONG_ID, lines: source });
  const second = await buildLrcTextProjection({ songId: SONG_ID, lines: changedTranslation });

  assert.equal(first.lineCount, 2);
  assert.deepEqual(
    first.lines.map((line) => line.text),
    ['君を想う', '次の行']
  );
  assert.equal(first.lrcProjectionHash, second.lrcProjectionHash);
});

test('Schema v2：合法对象通过；v1 在结构校验前返回 unsupported-schema-version', async () => {
  const valid = await makeAnalysis([{ time: 1, rawText: '君を想う' }]);
  assert.equal(validateGrammarAnalysisV2(valid).ok, true);

  const v1 = { ...structuredClone(valid), schemaVersion: 1 };
  const result = validateGrammarAnalysisV2(v1);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.issue.keyword, 'unsupported-schema-version');
  }
});

test('内容守卫：HTML、路径、重复 ID、learner language 与过深内容被拒绝', async () => {
  const base = await makeAnalysis([{ time: 1, rawText: '君を想う' }]);

  const withHtml = structuredClone(base);
  withHtml.meaningUnits[0].text = '<strong>不许</strong>';
  validateKeyword(withHtml, 'html');

  const withPath = structuredClone(base);
  withPath.source.lrcFile = 'F:/music/song.lrc';
  validateKeyword(withPath, 'basename');

  const duplicateId = structuredClone(base);
  duplicateId.blocks[0].blockId = duplicateId.lines[0].lineId;
  validateKeyword(duplicateId, 'duplicate-id');

  const missingLanguage = structuredClone(base) as unknown as Record<string, unknown>;
  missingLanguage.extensions = {};
  const missingResult = validateGrammarAnalysisV2(missingLanguage);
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
    startTimeMs: 1000,
    endTimeMs: 1000,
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

test('projection：翻译-only 修改保持 hash；正文 / 时间 / 顺序变化先返回 stale', async () => {
  const original = [
    { time: 1, rawText: '君を想う' },
    { time: 1, rawText: '君を想う（译文）' },
    { time: 2, rawText: '夢を見る' }
  ];
  const analysis = await makeAnalysis(original);
  const projection = await buildLrcTextProjection({ songId: SONG_ID, lines: original });
  assert.deepEqual(await validateGrammarAnalysisAgainstProjection({ analysis, projection, lrcFile: 'song.lrc' }), {
    status: 'ready'
  });

  const translationOnly = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [original[0], { time: 1, rawText: 'changes translation' }, original[2]]
  });
  assert.deepEqual(
    await validateGrammarAnalysisAgainstProjection({ analysis, projection: translationOnly, lrcFile: 'song.lrc' }),
    { status: 'ready' }
  );

  for (const changed of [
    [{ time: 1, rawText: '君を想った' }, original[1], original[2]],
    [{ time: 1.2, rawText: '君を想う' }, original[1], original[2]],
    [original[2], original[1], original[0]]
  ]) {
    const changedProjection = await buildLrcTextProjection({ songId: SONG_ID, lines: changed });
    const result = await validateGrammarAnalysisAgainstProjection({
      analysis,
      projection: changedProjection,
      lrcFile: 'song.lrc'
    });
    assert.equal(result.status, 'stale');
  }
});

test('内容重锚：时间戳-only 变化返回 retimed，块起止按 min/max', async () => {
  const analysis = await makeAnalysis([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' },
    { time: 3, rawText: '三行目' }
  ]);
  const projection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 3, rawText: '一行目' },
      { time: 2.5, rawText: '二行目' },
      { time: 3.5, rawText: '三行目' }
    ]
  });

  const result = await reanchorGrammarAnalysisAgainstProjection({
    analysis,
    projection,
    lrcFile: 'song.lrc'
  });
  assert.equal(result.status, 'ready');
  if (result.status !== 'ready') {
    return;
  }
  assert.equal(result.alignment, 'retimed');
  assert.deepEqual(
    result.analysis.lines.map((line) => line.timeMs),
    [3000, 2500, 3500]
  );
  assert.deepEqual(
    result.analysis.blocks.map((block) => [block.startTimeMs, block.endTimeMs]),
    [[2500, 3500]]
  );
  assert.notDeepEqual(
    result.analysis.lines.map((line) => line.lineId),
    analysis.lines.map((line) => line.lineId)
  );
});

test('内容重锚：当前多出未分析行返回 retimed，额外行允许未覆盖', async () => {
  const analysis = await makeAnalysis([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' }
  ]);
  const projection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 1, rawText: '一行目' },
      { time: 2, rawText: '二行目' },
      { time: 3, rawText: '未分析行' }
    ]
  });

  const result = await reanchorGrammarAnalysisAgainstProjection({
    analysis,
    projection,
    lrcFile: 'song.lrc'
  });
  assert.equal(result.status, 'ready');
  if (result.status !== 'ready') {
    return;
  }
  assert.equal(result.alignment, 'retimed');
  assert.equal(result.analysis.lines.length, 3);
  assert.deepEqual(result.analysis.blocks[0].lineIds, [
    result.analysis.lines[0].lineId,
    result.analysis.lines[1].lineId
  ]);
  assert.equal(validateGrammarAnalysisV2(result.analysis, { allowUncoveredLines: true }).ok, true);
});

test('内容重锚：插入在块中间的行破坏连续跨行时降级，不强行贴附', async () => {
  const analysis = await makeAnalysis([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' }
  ]);
  const projection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 1, rawText: '一行目' },
      { time: 1.5, rawText: '未分析行' },
      { time: 2, rawText: '二行目' }
    ]
  });

  const result = await reanchorGrammarAnalysisAgainstProjection({
    analysis,
    projection,
    lrcFile: 'song.lrc'
  });
  assert.equal(result.status, 'unmatched');
});

test('内容重锚：缺失行返回 partial，只保留可完整对齐的块', async () => {
  const analysis = await makeAnalysis(
    [
      { time: 1, rawText: '一行目' },
      { time: 2, rawText: '缺失行' },
      { time: 3, rawText: '三行目' }
    ],
    (value) => {
      value.meaningUnits = [];
      value.blocks = [];
      addBlock(value, 'b_first', [0]);
      addBlock(value, 'b_last', [2]);
    }
  );
  const projection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 1.5, rawText: '一行目' },
      { time: 3.5, rawText: '三行目' }
    ]
  });

  const result = await reanchorGrammarAnalysisAgainstProjection({
    analysis,
    projection,
    lrcFile: 'song.lrc'
  });
  assert.equal(result.status, 'ready');
  if (result.status !== 'ready') {
    return;
  }
  assert.equal(result.alignment, 'partial');
  assert.deepEqual(
    result.analysis.blocks.map((block) => block.blockId),
    ['b_first', 'b_last']
  );
  assert.equal(validateGrammarAnalysisV2(result.analysis, { allowUncoveredLines: true }).ok, true);
});

test('内容重锚：正文无法对应返回 unmatched，不按位置硬贴', async () => {
  const analysis = await makeAnalysis([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' }
  ]);
  const projection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 1, rawText: '一行目' },
      { time: 2, rawText: '二行目を変えた' }
    ]
  });

  const result = await reanchorGrammarAnalysisAgainstProjection({
    analysis,
    projection,
    lrcFile: 'song.lrc'
  });
  assert.equal(result.status, 'unmatched');
  if (result.status === 'unmatched') {
    assert.match(result.expected, /^sha256:/);
    assert.match(result.actual, /^sha256:/);
  }
});

test('内容重锚：社区 songId / basename 不同但正文一致返回 retimed', async () => {
  const analysis = await makeAnalysis([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' }
  ]);
  const projection = await buildLrcTextProjection({
    songId: 'Other Library - Song',
    lines: [
      { time: 1.5, rawText: '一行目' },
      { time: 2.5, rawText: '二行目' }
    ]
  });

  const result = await reanchorGrammarAnalysisAgainstProjection({
    analysis,
    projection,
    lrcFile: 'other.lrc'
  });
  assert.equal(result.status, 'ready');
  if (result.status !== 'ready') {
    return;
  }
  assert.equal(result.alignment, 'retimed');
  assert.equal(result.analysis.source.songId, 'Other Library - Song');
  assert.equal(result.analysis.source.lrcFile, 'other.lrc');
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

test('时间戳-only 重投影：全局偏移重算行 ID、全部引用与块起止，语义字段不变', async () => {
  const analysis = await makeSharedAnalysis();
  analysis.lines[0].endTimeMs = 1500;

  const beforeProjection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 1, rawText: 'abcdefgh' },
      { time: 2, rawText: 'middle!!' },
      { time: 3, rawText: 'abcdefgh' }
    ]
  });
  const afterProjection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 1.5, rawText: 'abcdefgh' },
      { time: 2.5, rawText: 'middle!!' },
      { time: 3.5, rawText: 'abcdefgh' }
    ]
  });

  const result = await retimeGrammarAnalysisForTimelineEdit({
    analysis,
    beforeProjection,
    afterProjection
  });
  assert.equal(result.status, 'retimed');
  if (result.status !== 'retimed') {
    return;
  }

  assert.equal(result.analysis.source.lrcProjectionHash, afterProjection.lrcProjectionHash);
  assert.deepEqual(
    result.analysis.lines.map((line) => line.timeMs),
    [1500, 2500, 3500]
  );
  assert.equal(result.analysis.lines[0].endTimeMs, 2000);
  assert.deepEqual(
    result.analysis.blocks.map((block) => [block.startTimeMs, block.endTimeMs]),
    [
      [1500, 1500],
      [2500, 2500],
      [3500, 3500]
    ]
  );

  const newLineIds = new Set(result.analysis.lines.map((line) => line.lineId));
  for (const block of result.analysis.blocks) {
    for (const lineId of block.lineIds) {
      assert.ok(newLineIds.has(lineId));
    }
  }
  for (const unit of result.analysis.meaningUnits) {
    for (const occurrence of unit.occurrences) {
      for (const segment of occurrence.sourceSegments) {
        assert.ok(newLineIds.has(segment.lineId));
      }
    }
  }
  for (const phrase of result.analysis.phrases) {
    for (const occurrence of phrase.occurrences) {
      for (const segment of occurrence.sourceSegments) {
        assert.ok(newLineIds.has(segment.lineId));
      }
    }
  }
  for (const group of result.analysis.repetitionGroups) {
    for (const occurrence of group.occurrences) {
      for (const segment of occurrence.sourceSegments) {
        assert.ok(newLineIds.has(segment.lineId));
      }
    }
  }

  assert.equal(result.analysis.meaningUnits[0].text, analysis.meaningUnits[0].text);
  assert.equal(result.analysis.phrases[0].surface, analysis.phrases[0].surface);
  assert.equal(result.analysis.blocks[0].blockId, analysis.blocks[0].blockId);
  assert.deepEqual(result.analysis.blocks[0].labels, analysis.blocks[0].labels);
  assert.deepEqual(result.analysis.blocks[0].meaning, analysis.blocks[0].meaning);
});

test('时间戳-only 重投影：正文变化拒绝', async () => {
  const analysis = await makeAnalysis([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' }
  ]);
  const beforeProjection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 1, rawText: '一行目' },
      { time: 2, rawText: '二行目' }
    ]
  });
  const afterProjection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 1.5, rawText: '一行目' },
      { time: 2.5, rawText: '二行目を変えた' }
    ]
  });

  assert.deepEqual(await retimeGrammarAnalysisForTimelineEdit({ analysis, beforeProjection, afterProjection }), {
    status: 'refused',
    reason: 'source-text-changed'
  });
});

test('时间戳-only 重投影：块内时间倒序允许，块起止取 min/max', async () => {
  const analysis = await makeAnalysis([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' },
    { time: 3, rawText: '三行目' }
  ]);
  const beforeProjection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 1, rawText: '一行目' },
      { time: 2, rawText: '二行目' },
      { time: 3, rawText: '三行目' }
    ]
  });
  const afterProjection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 3, rawText: '一行目' },
      { time: 2.5, rawText: '二行目' },
      { time: 3.5, rawText: '三行目' }
    ]
  });

  const result = await retimeGrammarAnalysisForTimelineEdit({ analysis, beforeProjection, afterProjection });
  assert.equal(result.status, 'retimed');
  if (result.status !== 'retimed') {
    return;
  }
  assert.deepEqual(
    result.analysis.lines.map((line) => line.timeMs),
    [3000, 2500, 3500]
  );
  assert.deepEqual(
    result.analysis.blocks.map((block) => [block.startTimeMs, block.endTimeMs]),
    [[2500, 3500]]
  );
});

test('时间戳-only 重投影：旧 hash 不匹配与行结束时间非法拒绝', async () => {
  const analysis = await makeAnalysis([
    { time: 1, rawText: '一行目' },
    { time: 2, rawText: '二行目' }
  ]);
  const beforeProjection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 1, rawText: '一行目' },
      { time: 2, rawText: '二行目' }
    ]
  });
  const afterProjection = await buildLrcTextProjection({
    songId: SONG_ID,
    lines: [
      { time: 1.5, rawText: '一行目' },
      { time: 2.5, rawText: '二行目' }
    ]
  });

  const wrongHash = JSON.parse(JSON.stringify(analysis)) as GrammarAnalysisV2;
  wrongHash.source.lrcProjectionHash = `sha256:${'0'.repeat(64)}`;
  assert.deepEqual(
    await retimeGrammarAnalysisForTimelineEdit({
      analysis: wrongHash,
      beforeProjection,
      afterProjection
    }),
    { status: 'refused', reason: 'before-hash-mismatch' }
  );

  const invalidEnd = JSON.parse(JSON.stringify(analysis)) as GrammarAnalysisV2;
  invalidEnd.lines[0].endTimeMs = 500;
  assert.deepEqual(
    await retimeGrammarAnalysisForTimelineEdit({
      analysis: invalidEnd,
      beforeProjection,
      afterProjection
    }),
    { status: 'refused', reason: 'invalid-line-end' }
  );
});
