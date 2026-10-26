import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLrcTextProjection,
  codePointLength,
  grammarLineFingerprint,
  grammarLineId,
  sliceByCodePoint,
  validateGrammarAnalysisAgainstProjection,
  validateGrammarAnalysisV1,
  type GrammarAnalysisV1
} from '../src/index.js';

const SONG_ID = 'Artist - Song';

async function makeAnalysis(
  lines: Array<{ time: number; rawText: string }>,
  extra?: (analysis: GrammarAnalysisV1) => void
): Promise<GrammarAnalysisV1> {
  const projection = await buildLrcTextProjection({ songId: SONG_ID, lines });
  const analysis: GrammarAnalysisV1 = {
    schema: 'sakurauta.lyrics-grammar-analysis',
    schemaVersion: 1,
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
    blocks: [
      {
        blockId: 'b_first',
        lineIds: projection.lines.map((line) => line.lineId),
        startTimeMs: projection.lines[0]?.timeMs ?? 0,
        endTimeMs: projection.lines.at(-1)?.timeMs ?? 0,
        meaning: 'meaning',
        labels: [],
        confidence: 0.9
      }
    ],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  };
  extra?.(analysis);
  return analysis;
}

async function validateReady(
  analysis: GrammarAnalysisV1,
  lines: Array<{ time: number; rawText: string }>
): Promise<void> {
  const projection = await buildLrcTextProjection({ songId: SONG_ID, lines });
  const result = await validateGrammarAnalysisAgainstProjection({
    analysis,
    projection,
    lrcFile: 'song.lrc'
  });
  assert.deepEqual(result, { status: 'ready' });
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

test('Schema v1：合法对象通过；HTML 样文本与绝对路径 basename 被拒绝', async () => {
  const valid = await makeAnalysis([{ time: 1, rawText: '君を想う' }]);
  const withTextHtml = {
    ...valid,
    phrases: [
      {
        phraseId: 'p_html',
        blockIds: ['b_first'],
        kind: 'phrase',
        sourceSegments: [{ lineId: valid.lines[0].lineId, start: 0, end: 2, text: '君を' }],
        surface: '君を',
        role: 'phrase',
        labels: [],
        explanation: '<script>alert(1)</script>',
        confidence: 0.5
      }
    ]
  };
  const withPath = {
    ...valid,
    source: { ...valid.source, lrcFile: 'F:/music/song.lrc' }
  };

  assert.equal(validateGrammarAnalysisV1(valid).ok, true);
  assert.equal(validateGrammarAnalysisV1(withTextHtml).ok, false);
  assert.equal(validateGrammarAnalysisV1(withPath).ok, false);
});

test('引用：跨行 phrase、重叠 block、code point span 全部一致', async () => {
  const source = [
    { time: 10, rawText: '君😀がくれた' },
    { time: 12, rawText: '小さな約束を' },
    { time: 14, rawText: '今でも覚えている' }
  ];
  const analysis = await makeAnalysis(source, (value) => {
    value.blocks = [
      {
        blockId: 'b_memory',
        lineIds: [value.lines[0].lineId, value.lines[1].lineId],
        startTimeMs: 10000,
        endTimeMs: 12000,
        meaning: '记忆中的约定',
        labels: [],
        confidence: 0.9
      },
      {
        blockId: 'b_present',
        lineIds: [value.lines[1].lineId, value.lines[2].lineId],
        startTimeMs: 12000,
        endTimeMs: 14000,
        meaning: '现在仍记得',
        labels: [],
        confidence: 0.8
      }
    ];
    value.phrases = [
      {
        phraseId: 'p_promise',
        blockIds: ['b_memory', 'b_present'],
        kind: 'phrase',
        sourceSegments: [
          { lineId: value.lines[0].lineId, start: 0, end: 2, text: '君😀' },
          { lineId: value.lines[1].lineId, start: 0, end: 5, text: '小さな約束' }
        ],
        surface: '君😀小さな約束',
        role: 'noun_phrase',
        labels: [{ namespace: 'lang:ja', key: 'relative_clause' }],
        explanation: '跨行名词短语',
        confidence: 0.85
      }
    ];
    value.grammarNotes = [
      {
        noteId: 'g_present',
        scope: { blockId: 'b_present', phraseId: 'p_promise' },
        explanation: '持续体',
        labels: [],
        confidence: 0.7
      }
    ];
  });

  assert.equal(codePointLength('君😀'), 2);
  assert.equal(sliceByCodePoint('君😀がくれた', 0, 2), '君😀');
  await validateReady(analysis, source);
});

test('phrase surface 必须等于各 source segment 按顺序拼接', async () => {
  const source = [
    { time: 1, rawText: 'I kept the door' },
    { time: 2, rawText: 'open for your echo' }
  ];
  const analysis = await makeAnalysis(source, (value) => {
    value.blocks[0].lineIds = value.lines.map((line) => line.lineId);
    value.blocks[0].endTimeMs = 2000;
    value.phrases = [
      {
        phraseId: 'p_enjambment',
        blockIds: ['b_first'],
        kind: 'phrase',
        sourceSegments: [
          { lineId: value.lines[0].lineId, start: 0, end: 15, text: 'I kept the door' },
          { lineId: value.lines[1].lineId, start: 0, end: 18, text: 'open for your echo' }
        ],
        surface: 'I kept the door open for your echo',
        role: 'object_complement',
        labels: [],
        explanation: '跨行补语',
        confidence: 0.8
      }
    ];
  });
  const projection = await buildLrcTextProjection({ songId: SONG_ID, lines: source });
  const result = await validateGrammarAnalysisAgainstProjection({
    analysis,
    projection,
    lrcFile: 'song.lrc'
  });
  assert.deepEqual(result, { status: 'invalid', code: 'reference-invalid' });
});

test('语义校验：跨实体 ID、语言归属、重叠语言范围与自关联都拒绝', async () => {
  const source = [
    { time: 1, rawText: '君を想う' },
    { time: 2, rawText: '夢を見る' }
  ];
  const projection = await buildLrcTextProjection({ songId: SONG_ID, lines: source });
  const cases: Array<{
    name: string;
    mutate: (analysis: GrammarAnalysisV1, lineId: string) => void;
  }> = [
    {
      name: 'cross-entity ID collision',
      mutate: (analysis) => {
        analysis.blocks[0].blockId = analysis.lines[0].lineId;
      }
    },
    {
      name: 'line language absent from sourceLanguages',
      mutate: (analysis) => {
        analysis.lines[0].language = 'ko';
      }
    },
    {
      name: 'overlapping language spans',
      mutate: (analysis) => {
        analysis.lines[0].languageSpans = [
          { start: 0, end: 2, language: 'ja' },
          { start: 1, end: 3, language: 'zh' }
        ];
        analysis.source.sourceLanguages = ['ja', 'zh'];
      }
    },
    {
      name: 'self relation',
      mutate: (analysis, lineId) => {
        analysis.phrases = [
          {
            phraseId: 'p_valid',
            blockIds: ['b_first'],
            kind: 'phrase',
            sourceSegments: [{ lineId, start: 0, end: 2, text: '君を' }],
            surface: '君を',
            role: 'phrase',
            labels: [],
            explanation: 'phrase',
            confidence: 0.8
          }
        ];
        analysis.relations = [
          {
            relationId: 'r_self',
            fromPhraseId: 'p_valid',
            toPhraseId: 'p_valid',
            type: 'modifies',
            labels: [],
            confidence: 0.5
          }
        ];
      }
    }
  ];

  for (const { name, mutate } of cases) {
    const analysis = await makeAnalysis(source, (value) => {
      value.blocks[0].lineIds = value.lines.map((line) => line.lineId);
      value.blocks[0].endTimeMs = 2000;
      mutate(value, value.lines[0].lineId);
    });
    const result = await validateGrammarAnalysisAgainstProjection({
      analysis,
      projection,
      lrcFile: 'song.lrc'
    });
    assert.deepEqual(result, { status: 'invalid', code: 'reference-invalid' }, name);
  }
});

test('引用：悬空 relation / scope、越界 segment、重复 block lineId 都 invalid', async () => {
  const source = [
    { time: 1, rawText: '君を想う' },
    { time: 2, rawText: '夢を見る' }
  ];

  const danglingRelation = await makeAnalysis(source, (value) => {
    value.relations = [
      {
        relationId: 'r_bad',
        fromPhraseId: 'p_missing',
        toPhraseId: 'p_missing2',
        type: 'governs',
        labels: [],
        confidence: 0.5
      }
    ];
  });
  const danglingScope = await makeAnalysis(source, (value) => {
    value.grammarNotes = [
      {
        noteId: 'g_bad',
        scope: { blockId: 'b_missing' },
        explanation: 'bad scope',
        labels: [],
        confidence: 0.5
      }
    ];
  });
  const outOfRange = await makeAnalysis(source, (value) => {
    value.phrases = [
      {
        phraseId: 'p_bad',
        blockIds: ['b_first'],
        kind: 'phrase',
        sourceSegments: [{ lineId: value.lines[0].lineId, start: 0, end: 99, text: '君を想う' }],
        surface: '君を想う',
        role: 'phrase',
        labels: [],
        explanation: 'out of range',
        confidence: 0.5
      }
    ];
  });
  const repeatedLine = await makeAnalysis(source, (value) => {
    value.blocks[0].lineIds = [value.lines[0].lineId, value.lines[0].lineId];
  });
  const badTimeBounds = await makeAnalysis(source, (value) => {
    value.blocks[0].startTimeMs = 999_999;
  });

  for (const analysis of [danglingRelation, danglingScope, outOfRange, repeatedLine, badTimeBounds]) {
    const projection = await buildLrcTextProjection({ songId: SONG_ID, lines: source });
    const result = await validateGrammarAnalysisAgainstProjection({
      analysis,
      projection,
      lrcFile: 'song.lrc'
    });
    assert.equal(result.status, 'invalid');
  }
});

test('stale：原文、时间轴或顺序变化后先于引用校验返回 stale', async () => {
  const original = [
    { time: 1, rawText: '君を想う' },
    { time: 1, rawText: '君を想う（译文）' },
    { time: 2, rawText: '夢を見る' }
  ];
  const analysis = await makeAnalysis(original);

  for (const changed of [
    [{ time: 1, rawText: '君を想った' }, original[1]],
    [{ time: 1.2, rawText: '君を想う' }, original[1]],
    [original[1], original[0], original[2]],
    [original[2], original[1], original[0]]
  ]) {
    const projection = await buildLrcTextProjection({ songId: SONG_ID, lines: changed });
    const result = await validateGrammarAnalysisAgainstProjection({
      analysis,
      projection,
      lrcFile: 'song.lrc'
    });
    assert.equal(result.status, 'stale');
  }
});

test('组合字符：原文按显示文本逐字匹配，范围按 code point 而非 UTF-16 单元', async () => {
  const source = [{ time: 1, rawText: 'か\u3099くせい' }];
  const analysis = await makeAnalysis(source, (value) => {
    value.lines[0].languageSpans = [{ start: 0, end: 2, language: 'ja' }];
    value.phrases = [
      {
        phraseId: 'p_combining',
        blockIds: ['b_first'],
        kind: 'token',
        sourceSegments: [{ lineId: value.lines[0].lineId, start: 0, end: 2, text: 'か\u3099' }],
        surface: 'か\u3099',
        role: 'token',
        labels: [],
        explanation: 'combining mark stays in one code point',
        confidence: 0.8
      }
    ];
  });

  assert.equal(codePointLength('か\u3099'), 2);
  await validateReady(analysis, source);
});

test('多语言语言标签：ja / ko / zh / en 均是合法 namespace 取值', async () => {
  const source = [
    { time: 1, rawText: '君を想う' },
    { time: 2, rawText: '보고 싶어' },
    { time: 3, rawText: '我想你' },
    { time: 4, rawText: 'I miss you' }
  ];
  const analysis = await makeAnalysis(source, (value) => {
    value.source.sourceLanguages = ['ja', 'ko', 'zh', 'en'];
    value.lines.forEach((line, index) => {
      line.language = ['ja', 'ko', 'zh', 'en'][index];
    });
  });

  assert.equal(validateGrammarAnalysisV1(analysis).ok, true);
  await validateReady(analysis, source);
});
