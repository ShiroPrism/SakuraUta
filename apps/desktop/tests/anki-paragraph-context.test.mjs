/**
 * Suta 段落 → Anki 候选：实际时间 + 文本对齐、重复行、重叠块优先与不可用块过滤。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildAnkiParagraphCandidates } from '../src/renderer/utils/ankiParagraphContext.ts';

function line(lineId, sourceOrder, timeMs, text) {
  return {
    lineId,
    sourceOrder,
    timeMs,
    text,
    role: 'text',
    language: 'ja'
  };
}

function analysisFixture({ lines, blocks, learnerLanguage = 'zh-CN' }) {
  const analysisLines = lines.map((entry) => line(entry.lineId, entry.sourceOrder, entry.timeMs, entry.text));
  const meaningUnits = blocks.map((entry, index) => ({
    meaningUnitId: `mu_${index}`,
    text: entry.meaning,
    labels: [],
    confidence: 0.9,
    occurrences: [
      {
        occurrenceId: `muo_${index}`,
        blockId: entry.blockId,
        sourceSegments: entry.lineIds.map((lineId) => {
          const source = analysisLines.find((candidate) => candidate.lineId === lineId);
          return {
            lineId,
            start: 0,
            end: [...(source?.text ?? '')].length,
            text: source?.text ?? ''
          };
        })
      }
    ]
  }));
  const hydratedBlocks = blocks.map((entry, index) => {
    const times = entry.lineIds.map(
      (lineId) => analysisLines.find((candidate) => candidate.lineId === lineId)?.timeMs ?? 0
    );
    return {
      blockId: entry.blockId,
      lineIds: entry.lineIds,
      meaning: {
        parts: [{ meaningUnitOccurrenceId: `muo_${index}` }]
      },
      labels: [],
      confidence: 0.9,
      startTimeMs: Math.min(...times),
      endTimeMs: Math.max(...times)
    };
  });

  return {
    schema: 'sakurauta.lyrics-grammar-analysis',
    schemaVersion: 4,
    source: {
      sourceLanguages: ['en'],
      lineCount: analysisLines.length,
      contentHash: `sha256:${'0'.repeat(64)}`
    },
    lines: analysisLines,
    repetitionGroups: [],
    meaningUnits,
    blocks: hydratedBlocks,
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: [],
    extensions: { learnerLanguage }
  };
}

function readyResult(analysis) {
  return {
    status: 'ready',
    contentHash: analysis.source.contentHash,
    alignment: 'full',
    matchedLineCount: analysis.lines.length,
    totalLineCount: analysis.lines.length,
    unmatchedLineCount: 0,
    analysis
  };
}

function modalLine(time, rawText, tokens) {
  return {
    time,
    rawText,
    ...(tokens ? { tokens } : {})
  };
}

test('唯一命中的完整块：按源行顺序拼接原文，保留源行时间与 token，并带整段意思', () => {
  const analysis = analysisFixture({
    lines: [
      { lineId: 'l_001', sourceOrder: 0, timeMs: 10000, text: 'I kept the door' },
      { lineId: 'l_002', sourceOrder: 1, timeMs: 12000, text: 'open for your echo' },
      { lineId: 'l_003', sourceOrder: 2, timeMs: 15000, text: 'other line' }
    ],
    blocks: [
      { blockId: 'b_one', lineIds: ['l_002', 'l_001'], meaning: '我留着门等你回声' },
      { blockId: 'b_other', lineIds: ['l_003'], meaning: '别的意思' }
    ]
  });
  const tokensA = [{ surface: 'kept', base: 'keep', pos: 'VERB' }];
  const tokensB = [{ surface: 'echo', base: 'echo', pos: 'NOUN' }];
  const lines = [
    modalLine(10, 'I kept the door', tokensA),
    modalLine(12, 'open for your echo', tokensB),
    modalLine(15, 'other line')
  ];

  const candidates = buildAnkiParagraphCandidates({
    result: readyResult(analysis),
    lines,
    hitTime: 12
  });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].blockId, 'b_one');
  assert.equal(candidates[0].ordinal, 1);
  assert.equal(candidates[0].text, 'I kept the door open for your echo');
  assert.equal(candidates[0].meaning, '我留着门等你回声');
  assert.deepEqual(
    candidates[0].lines.map((entry) => entry.time),
    [10, 12]
  );
  assert.deepEqual(
    candidates[0].lines.map((entry) => entry.rawText),
    ['I kept the door', 'open for your echo']
  );
  assert.deepEqual(candidates[0].lines[0].tokens, tokensA);
  assert.deepEqual(candidates[0].lines[1].tokens, tokensB);
});

test('重复歌词行按实际时间定位，不能把同文的另一处当作匹配', () => {
  const analysis = analysisFixture({
    lines: [
      { lineId: 'l_001', sourceOrder: 0, timeMs: 10000, text: 'again' },
      { lineId: 'l_002', sourceOrder: 1, timeMs: 20000, text: 'bridge' },
      { lineId: 'l_003', sourceOrder: 2, timeMs: 30000, text: 'again' }
    ],
    blocks: [
      { blockId: 'b_first', lineIds: ['l_001', 'l_002'], meaning: '第一处' },
      { blockId: 'b_second', lineIds: ['l_002', 'l_003'], meaning: '第二处' }
    ]
  });
  const lines = [modalLine(10, 'again'), modalLine(20, 'bridge'), modalLine(30, 'again')];

  const candidates = buildAnkiParagraphCandidates({
    result: readyResult(analysis),
    lines,
    hitTime: 30
  });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].blockId, 'b_second');
  assert.deepEqual(
    candidates[0].lines.map((entry) => entry.time),
    [20, 30]
  );
  assert.equal(candidates[0].text, 'bridge again');
});

test('重叠块全部保留；当前来源块优先置顶，但保留原段落序号', () => {
  const analysis = analysisFixture({
    lines: [
      { lineId: 'l_001', sourceOrder: 0, timeMs: 10000, text: 'first' },
      { lineId: 'l_002', sourceOrder: 1, timeMs: 20000, text: 'shared' },
      { lineId: 'l_003', sourceOrder: 2, timeMs: 30000, text: 'tail' }
    ],
    blocks: [
      { blockId: 'b_wide', lineIds: ['l_001', 'l_002', 'l_003'], meaning: '宽段' },
      { blockId: 'b_short', lineIds: ['l_002', 'l_003'], meaning: '短段' }
    ]
  });
  const lines = [modalLine(10, 'first'), modalLine(20, 'shared'), modalLine(30, 'tail')];

  const preferred = buildAnkiParagraphCandidates({
    result: readyResult(analysis),
    lines,
    hitTime: 20,
    preferredBlockId: 'b_short'
  });

  assert.deepEqual(
    preferred.map((candidate) => candidate.blockId),
    ['b_short', 'b_wide']
  );
  assert.deepEqual(
    preferred.map((candidate) => candidate.ordinal),
    [2, 1]
  );
});

test('只返回完整可用的已对齐块：缺行、空释义或时间/文本不一致均过滤', () => {
  const analysis = analysisFixture({
    lines: [
      { lineId: 'l_001', sourceOrder: 0, timeMs: 10000, text: 'alpha' },
      { lineId: 'l_002', sourceOrder: 1, timeMs: 20000, text: 'beta' },
      { lineId: 'l_003', sourceOrder: 2, timeMs: 30000, text: 'gamma' },
      { lineId: 'l_004', sourceOrder: 3, timeMs: 40000, text: 'alpha' }
    ],
    blocks: [
      { blockId: 'b_valid', lineIds: ['l_001', 'l_002'], meaning: '可用' },
      { blockId: 'b_empty_meaning', lineIds: ['l_002'], meaning: '   ' },
      { blockId: 'b_missing_line', lineIds: ['l_001', 'l_003'], meaning: '缺行' },
      { blockId: 'b_wrong_time', lineIds: ['l_002', 'l_004'], meaning: '时间不一致' },
      { blockId: 'b_not_hit', lineIds: ['l_001'], meaning: '不含命中行' }
    ]
  });
  const lines = [modalLine(10, 'alpha'), modalLine(20, 'beta'), modalLine(41, 'alpha')];

  const candidates = buildAnkiParagraphCandidates({
    result: readyResult(analysis),
    lines,
    hitTime: 20
  });

  assert.deepEqual(
    candidates.map((candidate) => candidate.blockId),
    ['b_valid']
  );
  assert.deepEqual(
    buildAnkiParagraphCandidates({
      result: { status: 'missing', contentHash: 'sha256:' + '0'.repeat(64) },
      lines,
      hitTime: 20
    }),
    []
  );
  assert.deepEqual(
    buildAnkiParagraphCandidates({
      result: readyResult(analysis),
      lines: lines.map((entry) => ({ ...entry, time: entry.time + 2 })),
      hitTime: 22
    }),
    []
  );
});

test('只提供连续源行段落：跨过中间歌词行的块不进入 Anki 候选', () => {
  const analysis = analysisFixture({
    lines: [
      { lineId: 'l_001', sourceOrder: 0, timeMs: 10000, text: 'alpha' },
      { lineId: 'l_002', sourceOrder: 1, timeMs: 20000, text: 'beta' },
      { lineId: 'l_003', sourceOrder: 2, timeMs: 30000, text: 'gamma' },
      { lineId: 'l_004', sourceOrder: 3, timeMs: 40000, text: 'delta' }
    ],
    blocks: [{ blockId: 'b_gap', lineIds: ['l_002', 'l_004'], meaning: '跳过中间行' }]
  });
  const lines = [modalLine(10, 'alpha'), modalLine(20, 'beta'), modalLine(30, 'gamma'), modalLine(40, 'delta')];

  assert.deepEqual(buildAnkiParagraphCandidates({ result: readyResult(analysis), lines, hitTime: 20 }), []);
});

test('整段意思沿用语法面板的展示层转换，不污染分析源文本', () => {
  const analysis = analysisFixture({
    lines: [{ lineId: 'l_001', sourceOrder: 0, timeMs: 10000, text: '门' }],
    blocks: [{ blockId: 'b_cn', lineIds: ['l_001'], meaning: '这扇门' }],
    learnerLanguage: 'zh-CN'
  });
  // 多段组合沿用 grammarPanel 的既有规则：textBefore / 连接符原样保留，仅转换学习者文案。
  analysis.meaningUnits.push({
    meaningUnitId: 'mu_extra',
    text: '说明）',
    labels: [],
    confidence: 0.9,
    occurrences: [
      {
        occurrenceId: 'muo_extra',
        blockId: 'b_cn',
        sourceSegments: [{ lineId: 'l_001', start: 0, end: 1, text: '门' }]
      }
    ]
  });
  analysis.blocks[0].meaning.parts = [
    { meaningUnitOccurrenceId: 'muo_0', textBefore: '（' },
    { meaningUnitOccurrenceId: 'muo_extra', textBefore: ' / ' }
  ];

  const candidates = buildAnkiParagraphCandidates({
    result: readyResult(analysis),
    lines: [modalLine(10, '门')],
    hitTime: 10,
    convertSimplifiedContent: true
  });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].meaning, '（這扇门 / 說明）');
  assert.equal(analysis.meaningUnits[0].text, '这扇门');
});
