/**
 * 段落解析面板的纯投影与静态接线回归。
 *
 * 不读真实曲库、不启动 Electron：analysis 是已通过 reader 校验后的形状，
 * display lines 是播放侧已有展示行。本测试钉住紧凑总览、段落详情、
 * Sidecar 五态、活跃行唯一映射、试听所有权与缓存隔离。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';
import { anchorGrammarAnalysisToLrc, buildLrcContentProjection } from '@okashi/core';
import { parseLrcWithStats } from '@okashi/lyric-parser';
import { computed, effectScope, ref } from 'vue';

import {
  buildGrammarBlockSections,
  buildGrammarPanelPresentation,
  buildProgressSegmentMarkers,
  buildSurfaceSegments,
  findNearestProgressMarkerWithinPx,
  findOverlappingGrammarBlockIds,
  findProgressSegmentAtTime,
  getGrammarBlockPreviewRange,
  getGrammarLinePreviewRange,
  grammarBlockOverviewFacts,
  grammarRoleText,
  grammarSharedSpanCue,
  hasGrammarBlockDetails,
  isGrammarPanelEntryVisible,
  mapDisplayLinesToGrammarLines,
  presentGrammarLabel,
  presentGrammarRegister,
  resolveActiveGrammarLineId,
  resolvePlaybackFollowedBlockId,
  resolveGrammarPanelState,
  resolveVisibleProgressMarkers,
  shouldResetGrammarTab,
  visibleGrammarLabels
} from '../src/renderer/utils/grammarPanel.ts';
import { useGrammarSidecar } from '../src/renderer/composables/useGrammarSidecar.ts';
import { applyLibraryUpdatedPayload, getCorpusRevision } from '../src/renderer/composables/useLibraryRevision.ts';
import { setUiLocale } from '../src/renderer/i18n/index.ts';

setUiLocale('zh-CN');

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');
const repoRoot = path.join(here, '..', '..', '..');

function readRendererSource(...segments) {
  return fs.readFileSync(path.join(renderer, ...segments), 'utf8').replace(/\r\n/g, '\n');
}

function readJsonFixture(...segments) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests', 'fixtures', ...segments), 'utf8'));
}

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

function block(blockId, lineIds, startTimeMs, endTimeMs, meaning, labels = []) {
  return {
    blockId,
    lineIds,
    startTimeMs,
    endTimeMs,
    meaning,
    labels,
    confidence: 0.8
  };
}

function normalizeFixtureAnalysis(legacy) {
  const lineById = new Map(legacy.lines.map((entry) => [entry.lineId, entry]));
  const meaningUnits = legacy.blocks.map((entry) => {
    const suffix = entry.blockId.replace(/^b_/, '');
    const occurrenceId = `muo_${suffix}`;
    return {
      meaningUnitId: `mu_${suffix}`,
      text: typeof entry.meaning === 'string' ? entry.meaning : '整段意思',
      labels: [],
      confidence: entry.confidence,
      occurrences: [
        {
          occurrenceId,
          blockId: entry.blockId,
          sourceSegments: entry.lineIds.flatMap((lineId) => {
            const line = lineById.get(lineId);
            return line
              ? [
                  {
                    lineId,
                    start: 0,
                    end: [...line.text].length,
                    text: line.text
                  }
                ]
              : [];
          })
        }
      ]
    };
  });
  const blocks = legacy.blocks.map((entry) => ({
    ...entry,
    meaning: {
      parts: [{ meaningUnitOccurrenceId: `muo_${entry.blockId.replace(/^b_/, '')}` }]
    }
  }));
  const phrases = legacy.phrases.map((phrase) => {
    if (Array.isArray(phrase.occurrences)) {
      return phrase;
    }
    return {
      phraseId: phrase.phraseId,
      kind: phrase.kind,
      surface: phrase.surface,
      role: phrase.role,
      labels: phrase.labels,
      explanation: phrase.explanation,
      ...(phrase.gloss === undefined ? {} : { gloss: phrase.gloss }),
      confidence: phrase.confidence,
      ...(phrase.alternatives === undefined ? {} : { alternatives: phrase.alternatives }),
      ...(phrase.notes === undefined ? {} : { notes: phrase.notes }),
      occurrences: phrase.blockIds.map((blockId, index) => ({
        occurrenceId: `po_${phrase.phraseId.replace(/^p_/, '')}_${index + 1}`,
        blockId,
        sourceSegments: structuredClone(phrase.sourceSegments)
      }))
    };
  });
  const grammarNotes = legacy.grammarNotes.map((note) => ({
    ...note,
    scope: {
      blockIds: [note.scope.blockId],
      ...(note.scope.phraseId === undefined ? {} : { phraseId: note.scope.phraseId })
    }
  }));
  const uncertainties = legacy.uncertainties.map((uncertainty) => ({
    ...uncertainty,
    scope: {
      blockIds: [uncertainty.scope.blockId],
      ...(uncertainty.scope.phraseId === undefined ? {} : { phraseId: uncertainty.scope.phraseId })
    }
  }));
  return {
    ...legacy,
    schemaVersion: 4,
    repetitionGroups: [],
    meaningUnits,
    blocks,
    phrases,
    grammarNotes,
    uncertainties,
    extensions: { learnerLanguage: 'zh-CN' }
  };
}

function analysisFixture(overrides = {}) {
  const lines = [
    line('l_line_one', 0, 1000, '君を想う'),
    line('l_line_two', 1, 2000, '夜を越えて'),
    line('l_line_three', 2, 3000, '朝を待つ')
  ];
  return normalizeFixtureAnalysis({
    schema: 'sakurauta.lyrics-grammar-analysis',
    schemaVersion: 4,
    source: {
      sourceLanguages: ['ja'],
      lineCount: 3,
      contentHash: `sha256:${'1'.repeat(64)}`
    },
    lines,
    blocks: [
      block('b_late', ['l_line_two', 'l_line_three'], 2000, 3000, '越过夜晚等待早晨', [
        { namespace: 'discourse', key: 'memory' }
      ]),
      block('b_first', ['l_line_one', 'l_line_two'], 1000, 2000, '思念与跨越')
    ],
    phrases: [
      {
        phraseId: 'p_second',
        blockIds: ['b_late'],
        kind: 'clause',
        sourceSegments: [
          { lineId: 'l_line_two', start: 0, end: 1, text: '夜' },
          { lineId: 'l_line_three', start: 0, end: 2, text: '朝を' }
        ],
        surface: '夜を越えて朝を',
        role: '时间推进',
        labels: [],
        explanation: '跨行从句',
        confidence: 0.7
      },
      {
        phraseId: 'p_first',
        blockIds: ['b_first'],
        kind: 'phrase',
        sourceSegments: [{ lineId: 'l_line_one', start: 0, end: 2, text: '君を' }],
        surface: '君を',
        role: '宾语',
        labels: [{ namespace: 'grammar', key: 'particle' }],
        explanation: '对象助词',
        confidence: 0.95
      }
    ],
    relations: [
      {
        relationId: 'r_one',
        fromPhraseId: 'p_first',
        toPhraseId: 'p_second',
        type: 'continues',
        labels: [],
        explanation: '前后句承接',
        confidence: 0.6
      }
    ],
    grammarNotes: [
      {
        noteId: 'n_one',
        scope: { blockId: 'b_first', phraseId: 'p_first' },
        explanation: '「を」标记宾语',
        labels: [],
        confidence: 0.9
      }
    ],
    uncertainties: [
      {
        uncertaintyId: 'u_one',
        scope: { blockId: 'b_late' },
        kind: 'ambiguity',
        message: '“夜”可能指具体夜晚或比喻',
        alternatives: ['具体夜晚', '比喻困境'],
        confidence: 0.4
      }
    ],
    ...overrides
  });
}

const displayLines = [
  { time: 1, rawText: '君を想う', endTime: null },
  { time: 2, rawText: '夜を越えて', endTime: null },
  { time: 3, rawText: '朝を待つ', endTime: null }
];

test('ready projection：block 按首行 sourceOrder + 文档顺序，phrase 按块内首个 source order', () => {
  const presentation = buildGrammarPanelPresentation(analysisFixture(), displayLines, -1);

  assert.deepEqual(
    presentation.blocks.map((entry) => entry.block.blockId),
    ['b_first', 'b_late']
  );
  assert.deepEqual(
    presentation.blocks[0].phrases.map((phrase) => phrase.phrase.phraseId),
    ['p_first']
  );
  assert.deepEqual(
    presentation.blocks[1].phrases.map((phrase) => phrase.phrase.phraseId),
    ['p_second']
  );
  assert.deepEqual(
    presentation.blocks[0].relations.map((relation) => relation.relation.relationId),
    ['r_one'],
    'relation 应出现在拥有任一端 phrase 的 block 内'
  );
  assert.deepEqual(
    presentation.blocks[1].relations.map((relation) => relation.relation.relationId),
    ['r_one']
  );

  const occurrenceOrder = analysisFixture({
    lines: [
      line('l_early', 0, 1000, '开场'),
      line('l_local', 1, 2000, '本地短语'),
      line('l_shared', 2, 3000, '共享短语')
    ],
    blocks: [
      block('b_early', ['l_early'], 1000, 1000, '开场段'),
      block('b_focus', ['l_early', 'l_local', 'l_shared'], 1000, 3000, '焦点段')
    ],
    phrases: [
      {
        phraseId: 'p_shared',
        kind: 'phrase',
        surface: '共享短语',
        role: '主题',
        labels: [],
        explanation: '共享短语',
        confidence: 0.8,
        occurrences: [
          {
            occurrenceId: 'po_shared_early',
            blockId: 'b_early',
            sourceSegments: [{ lineId: 'l_early', start: 0, end: 2, text: '开场' }]
          },
          {
            occurrenceId: 'po_shared_focus',
            blockId: 'b_focus',
            sourceSegments: [{ lineId: 'l_shared', start: 0, end: 4, text: '共享短语' }]
          }
        ]
      },
      {
        phraseId: 'p_local',
        kind: 'phrase',
        surface: '本地短语',
        role: '主题',
        labels: [],
        explanation: '块内短语',
        confidence: 0.8,
        occurrences: [
          {
            occurrenceId: 'po_local',
            blockId: 'b_focus',
            sourceSegments: [{ lineId: 'l_local', start: 0, end: 4, text: '本地短语' }]
          }
        ]
      }
    ],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  const occurrencePresentation = buildGrammarPanelPresentation(occurrenceOrder, [], -1);
  const focusBlock = occurrencePresentation.blocks.find((entry) => entry.block.blockId === 'b_focus');
  assert.ok(focusBlock);
  assert.deepEqual(
    focusBlock.phrases.map((entry) => entry.phrase.phraseId),
    ['p_local', 'p_shared'],
    '跨块 phrase 在详情块内应按该块 occurrence 的 sourceOrder 排序'
  );
});

test('v4 occurrence 投影：每块选自己的共享 occurrence，override 与组合 meaning 同步生效', () => {
  const analysis = analysisFixture({
    lines: [
      line('l_shared_a', 0, 1000, '同じ文'),
      line('l_shared_b', 1, 2000, '同じ文'),
      line('l_tail', 2, 3000, '続き')
    ],
    blocks: [
      block('b_one', ['l_shared_a'], 1000, 1500, '第一段'),
      block('b_two', ['l_shared_b', 'l_tail'], 2000, 3000, '第二段')
    ],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  analysis.meaningUnits = [
    {
      meaningUnitId: 'mu_shared',
      text: '共同意思',
      labels: [],
      confidence: 0.9,
      occurrences: [
        {
          occurrenceId: 'muo_one',
          blockId: 'b_one',
          sourceSegments: [{ lineId: 'l_shared_a', start: 0, end: 3, text: '同じ文' }]
        },
        {
          occurrenceId: 'muo_two',
          blockId: 'b_two',
          sourceSegments: [{ lineId: 'l_shared_b', start: 0, end: 3, text: '同じ文' }],
          semanticOverride: {
            reason: '第二次出现时需要承接后文。',
            text: '第二次共同意思'
          }
        }
      ]
    },
    {
      meaningUnitId: 'mu_tail',
      text: '后续内容',
      labels: [],
      confidence: 0.9,
      occurrences: [
        {
          occurrenceId: 'muo_tail',
          blockId: 'b_two',
          sourceSegments: [{ lineId: 'l_tail', start: 0, end: 2, text: '続き' }]
        }
      ]
    }
  ];
  analysis.blocks[0].meaning = { parts: [{ meaningUnitOccurrenceId: 'muo_one' }] };
  analysis.blocks[1].meaning = {
    parts: [{ meaningUnitOccurrenceId: 'muo_two' }, { meaningUnitOccurrenceId: 'muo_tail', textBefore: '，' }]
  };
  analysis.phrases = [
    {
      phraseId: 'p_shared',
      kind: 'phrase',
      surface: '同じ文',
      role: 'theme',
      labels: [],
      explanation: '共同解释',
      gloss: '共同短语',
      confidence: 0.9,
      occurrences: [
        {
          occurrenceId: 'po_one',
          blockId: 'b_one',
          sourceSegments: [{ lineId: 'l_shared_a', start: 0, end: 3, text: '同じ文' }]
        },
        {
          occurrenceId: 'po_two',
          blockId: 'b_two',
          sourceSegments: [{ lineId: 'l_shared_b', start: 0, end: 3, text: '同じ文' }],
          semanticOverride: {
            reason: '第二次出现时承担过渡作用。',
            gloss: '第二次短语',
            explanation: '第二次解释'
          }
        }
      ]
    }
  ];
  analysis.grammarNotes = [
    {
      noteId: 'g_shared',
      scope: {
        blockIds: ['b_one', 'b_two'],
        phraseId: 'p_shared',
        occurrenceIds: ['po_one', 'po_two']
      },
      explanation: '同一条说明覆盖两个共享段。',
      labels: [],
      confidence: 0.8
    }
  ];

  const presentation = buildGrammarPanelPresentation(
    analysis,
    [
      { time: 1, rawText: '同じ文', endTime: null },
      { time: 2, rawText: '同じ文', endTime: null },
      { time: 3, rawText: '続き', endTime: null }
    ],
    1
  );
  assert.deepEqual(
    presentation.blocks.map((entry) => entry.block.meaning),
    ['共同意思', '第二次共同意思，后续内容']
  );
  assert.deepEqual(
    presentation.blocks.map((entry) => entry.phrases[0].phrase.occurrenceId),
    ['po_one', 'po_two']
  );
  assert.equal(presentation.blocks[0].phrases[0].phrase.gloss, '共同短语');
  assert.equal(presentation.blocks[1].phrases[0].phrase.gloss, '第二次短语');
  assert.equal(presentation.blocks[1].phrases[0].phrase.explanation, '第二次解释');
  assert.equal(presentation.blocks[1].phrases[0].active, true);
  assert.deepEqual(
    presentation.blocks[1].phrases[0].sourceLines.map((entry) => entry.lineId),
    ['l_shared_b']
  );
  assert.deepEqual(
    presentation.blocks.map((entry) => entry.notes.map((note) => note.noteId)),
    [['g_shared'], ['g_shared']]
  );

  const repeatedInBlock = analysisFixture({
    lines: [
      line('l_repeat_first', 0, 1000, '同じ文'),
      line('l_repeat_middle', 1, 2000, '中間'),
      line('l_repeat_second', 2, 3000, '同じ文')
    ],
    blocks: [block('b_repeat', ['l_repeat_first', 'l_repeat_middle', 'l_repeat_second'], 1000, 3000, '重复段')],
    phrases: [
      {
        phraseId: 'p_twice',
        kind: 'phrase',
        surface: '同じ文',
        role: '主题',
        labels: [],
        explanation: '同一块内重复',
        gloss: '第一次',
        confidence: 0.8,
        occurrences: [
          {
            occurrenceId: 'po_first',
            blockId: 'b_repeat',
            sourceSegments: [{ lineId: 'l_repeat_first', start: 0, end: 3, text: '同じ文' }],
            semanticOverride: { reason: '第一次出现。', gloss: '第一次' }
          },
          {
            occurrenceId: 'po_second',
            blockId: 'b_repeat',
            sourceSegments: [{ lineId: 'l_repeat_second', start: 0, end: 3, text: '同じ文' }],
            semanticOverride: { reason: '第二次出现。', gloss: '第二次' }
          }
        ]
      }
    ],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  const repeatedDisplayLines = [
    { time: 1, rawText: '同じ文', endTime: null },
    { time: 2, rawText: '中間', endTime: null },
    { time: 3, rawText: '同じ文', endTime: null }
  ];
  const secondOccurrence = buildGrammarPanelPresentation(repeatedInBlock, repeatedDisplayLines, 2);
  const secondPhrase = secondOccurrence.blocks[0].phrases[0];
  assert.equal(secondPhrase.phrase.occurrenceId, 'po_second');
  assert.equal(secondPhrase.phrase.gloss, '第二次');
  assert.equal(secondPhrase.active, true);

  const inactiveOccurrence = buildGrammarPanelPresentation(repeatedInBlock, repeatedDisplayLines, 1);
  assert.equal(inactiveOccurrence.blocks[0].phrases[0].phrase.occurrenceId, 'po_first');
  assert.equal(inactiveOccurrence.blocks[0].phrases[0].active, false);
});

test('repetition summary：多个重复组按块聚合唯一行与其他块，按序编号', () => {
  const analysis = analysisFixture({
    lines: [
      line('l_a1', 0, 1000, 'A1'),
      line('l_a2', 1, 2000, 'A2'),
      line('l_a3', 2, 3000, 'A3'),
      line('l_b1', 3, 4000, 'B1'),
      line('l_b2', 4, 5000, 'B2'),
      line('l_b3', 5, 6000, 'B3'),
      line('l_c1', 6, 7000, 'C1'),
      line('l_c2', 7, 8000, 'C2'),
      line('l_c3', 8, 9000, 'C3')
    ],
    blocks: [
      block('b_a', ['l_a1', 'l_a2', 'l_a3'], 1000, 3000, 'A 段'),
      block('b_b', ['l_b1', 'l_b2', 'l_b3'], 4000, 6000, 'B 段'),
      block('b_c', ['l_c1', 'l_c2', 'l_c3'], 7000, 9000, 'C 段')
    ],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  analysis.repetitionGroups = [
    {
      repetitionId: 'rep_ab',
      occurrences: [
        {
          occurrenceId: 'repo_a_ab',
          blockId: 'b_a',
          sourceSegments: [
            { lineId: 'l_a1', start: 0, end: 2, text: 'A1' },
            { lineId: 'l_a2', start: 0, end: 2, text: 'A2' }
          ]
        },
        {
          occurrenceId: 'repo_b_ab',
          blockId: 'b_b',
          sourceSegments: [
            { lineId: 'l_b1', start: 0, end: 2, text: 'B1' },
            { lineId: 'l_b2', start: 0, end: 2, text: 'B2' }
          ]
        }
      ]
    },
    {
      repetitionId: 'rep_bc',
      occurrences: [
        {
          occurrenceId: 'repo_b_bc',
          blockId: 'b_b',
          sourceSegments: [
            { lineId: 'l_b2', start: 0, end: 2, text: 'B2' },
            { lineId: 'l_b3', start: 0, end: 2, text: 'B3' }
          ]
        },
        {
          occurrenceId: 'repo_c_bc',
          blockId: 'b_c',
          sourceSegments: [
            { lineId: 'l_c2', start: 0, end: 2, text: 'C2' },
            { lineId: 'l_c3', start: 0, end: 2, text: 'C3' }
          ]
        }
      ]
    },
    {
      repetitionId: 'rep_ac',
      occurrences: [
        {
          occurrenceId: 'repo_a_ac',
          blockId: 'b_a',
          sourceSegments: [
            { lineId: 'l_a2', start: 0, end: 2, text: 'A2' },
            { lineId: 'l_a3', start: 0, end: 2, text: 'A3' }
          ]
        },
        {
          occurrenceId: 'repo_c_ac',
          blockId: 'b_c',
          sourceSegments: [
            { lineId: 'l_c1', start: 0, end: 2, text: 'C1' },
            { lineId: 'l_c2', start: 0, end: 2, text: 'C2' }
          ]
        }
      ]
    },
    {
      repetitionId: 'rep_ab_extra',
      occurrences: [
        {
          occurrenceId: 'repo_a_extra',
          blockId: 'b_a',
          sourceSegments: [{ lineId: 'l_a3', start: 0, end: 2, text: 'A3' }]
        },
        {
          occurrenceId: 'repo_b_extra',
          blockId: 'b_b',
          sourceSegments: [{ lineId: 'l_b3', start: 0, end: 2, text: 'B3' }]
        }
      ]
    }
  ];

  const presentation = buildGrammarPanelPresentation(analysis, [], -1);
  const presentationById = new Map(presentation.blocks.map((entry) => [entry.block.blockId, entry]));
  assert.deepEqual(presentationById.get('b_b').repetition, {
    sharedLineIds: ['l_b1', 'l_b2', 'l_b3'],
    otherBlockIds: ['b_a', 'b_c']
  });
  assert.deepEqual(presentationById.get('b_a').repetition, {
    sharedLineIds: ['l_a1', 'l_a2', 'l_a3'],
    otherBlockIds: ['b_b', 'b_c']
  });

  const sections = buildGrammarBlockSections(presentation.blocks);
  const learningById = new Map(sections.map((entry) => [entry.block.block.blockId, entry]));
  assert.deepEqual(
    sections.map((entry) => [entry.ordinal, entry.block.block.blockId]),
    [
      [1, 'b_a'],
      [2, 'b_b'],
      [3, 'b_c']
    ]
  );
  assert.deepEqual(learningById.get('b_b').sharedSpan, {
    lineCount: 3,
    otherOrdinals: [1, 3],
    cue: '与其他 2 段共用 3 行'
  });
  assert.equal(learningById.get('b_a').sharedSpan.cue, '与其他 2 段共用 3 行');
  assert.equal(learningById.get('b_c').sharedSpan.cue, '与其他 2 段共用 3 行');

  assert.equal(grammarSharedSpanCue(8, [4]), '与第 4 段共用 8 行');
  assert.equal(grammarSharedSpanCue(8, [4, 4]), '与第 4 段共用 8 行');
  assert.equal(grammarSharedSpanCue(8, [4, 7]), '与其他 2 段共用 8 行');
  assert.equal(grammarSharedSpanCue(0, [4]), null);
  assert.equal(grammarSharedSpanCue(8, []), null);
  const withoutRepetition = buildGrammarBlockSections(
    buildGrammarPanelPresentation(analysisFixture(), displayLines, -1).blocks
  );
  assert.ok(
    withoutRepetition.every((entry) => entry.sharedSpan.cue === null),
    '没有 repetition group 的块不得出现共享提示'
  );
});

test('repetition cue：第 4/8 段共享 8 行时显示对方段号，尾部 meaning 独立', () => {
  const sharedTexts = [
    '夜明けの歌を君と歌う',
    '同じ約束を胸に抱いて',
    'この声が届くまで',
    '静かな道を歩いて',
    '小さな灯りをともす',
    '明日の風を感じる',
    '心のままに進もう',
    'ここから始めよう'
  ];
  const chorus1LineIds = sharedTexts.map((_, index) => `l_c1_${index + 1}`);
  const chorus3LineIds = sharedTexts.map((_, index) => `l_c3_${index + 1}`);
  const lines = [
    line('l_fill1', 0, 1000, '第一段'),
    line('l_fill2', 1, 2000, '第二段'),
    line('l_fill3', 2, 2500, '第三段'),
    ...sharedTexts.map((text, index) => line(chorus1LineIds[index], 3 + index, 3000 + index * 1000, text)),
    line('l_fill4', 11, 11000, '第五段'),
    line('l_fill5', 12, 12000, '第六段'),
    line('l_fill6', 13, 13000, '第七段'),
    ...sharedTexts.map((text, index) => line(chorus3LineIds[index], 14 + index, 14000 + index * 1000, text)),
    line('l_c1_tail', 22, 24000, '第一段尾巴'),
    line('l_c3_tail', 23, 25000, '第三段尾巴')
  ];
  const analysis = analysisFixture({
    lines,
    blocks: [
      block('b_fill1', ['l_fill1'], 1000, 1000, '第一段'),
      block('b_fill2', ['l_fill2'], 2000, 2000, '第二段'),
      block('b_fill3', ['l_fill3'], 2500, 2500, '第三段'),
      block('b_chorus1', [...chorus1LineIds, 'l_c1_tail'], 3000, 24000, '第四段'),
      block('b_fill4', ['l_fill4'], 11000, 11000, '第五段'),
      block('b_fill5', ['l_fill5'], 12000, 12000, '第六段'),
      block('b_fill6', ['l_fill6'], 13000, 13000, '第七段'),
      block('b_chorus3', [...chorus3LineIds, 'l_c3_tail'], 14000, 25000, '第八段')
    ],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  analysis.repetitionGroups = [
    {
      repetitionId: 'rep_chorus_13',
      occurrences: [
        {
          occurrenceId: 'repo_chorus1',
          blockId: 'b_chorus1',
          sourceSegments: sharedTexts.map((text, index) => ({
            lineId: chorus1LineIds[index],
            start: 0,
            end: [...text].length,
            text
          }))
        },
        {
          occurrenceId: 'repo_chorus3',
          blockId: 'b_chorus3',
          sourceSegments: sharedTexts.map((text, index) => ({
            lineId: chorus3LineIds[index],
            start: 0,
            end: [...text].length,
            text
          }))
        }
      ]
    }
  ];
  analysis.meaningUnits = [
    {
      meaningUnitId: 'mu_chorus_shared',
      text: '共同副歌意思',
      labels: [],
      confidence: 0.9,
      occurrences: [
        { occurrenceId: 'muo_chorus1_shared', blockId: 'b_chorus1', sourceSegments: [] },
        { occurrenceId: 'muo_chorus3_shared', blockId: 'b_chorus3', sourceSegments: [] }
      ]
    },
    {
      meaningUnitId: 'mu_tail_c1',
      text: '那一天许下的约定',
      labels: [],
      confidence: 0.9,
      occurrences: [{ occurrenceId: 'muo_chorus1_tail', blockId: 'b_chorus1', sourceSegments: [] }]
    },
    {
      meaningUnitId: 'mu_tail_c3',
      text: '去迎接全新的清晨',
      labels: [],
      confidence: 0.9,
      occurrences: [{ occurrenceId: 'muo_chorus3_tail', blockId: 'b_chorus3', sourceSegments: [] }]
    }
  ];
  analysis.blocks.find((entry) => entry.blockId === 'b_chorus1').meaning = {
    parts: [
      { meaningUnitOccurrenceId: 'muo_chorus1_shared' },
      { meaningUnitOccurrenceId: 'muo_chorus1_tail', textBefore: '；' }
    ]
  };
  analysis.blocks.find((entry) => entry.blockId === 'b_chorus3').meaning = {
    parts: [
      { meaningUnitOccurrenceId: 'muo_chorus3_shared' },
      { meaningUnitOccurrenceId: 'muo_chorus3_tail', textBefore: '，' }
    ]
  };
  analysis.phrases = [
    {
      phraseId: 'p_dawn_song',
      kind: 'phrase',
      surface: '夜明けの歌を君と歌う',
      role: 'theme',
      labels: [],
      explanation: '共享短语解释。',
      gloss: '怦然心动',
      confidence: 0.9,
      occurrences: [
        {
          occurrenceId: 'po_chorus1_dawn',
          blockId: 'b_chorus1',
          sourceSegments: [{ lineId: chorus1LineIds[0], start: 0, end: 10, text: sharedTexts[0] }]
        },
        {
          occurrenceId: 'po_chorus3_dawn',
          blockId: 'b_chorus3',
          sourceSegments: [{ lineId: chorus3LineIds[0], start: 0, end: 10, text: sharedTexts[0] }]
        }
      ]
    }
  ];
  analysis.grammarNotes = [
    {
      noteId: 'g_shared_theme',
      scope: {
        blockIds: ['b_chorus1', 'b_chorus3'],
        phraseId: 'p_dawn_song',
        occurrenceIds: ['po_chorus1_dawn', 'po_chorus3_dawn']
      },
      explanation: '同一条共享说明。',
      labels: [],
      confidence: 0.8
    }
  ];

  const presentation = buildGrammarPanelPresentation(analysis, [], -1);
  const sections = buildGrammarBlockSections(presentation.blocks);
  const learningById = new Map(sections.map((entry) => [entry.block.block.blockId, entry]));
  assert.deepEqual(
    sections.map((entry) => [entry.ordinal, entry.block.block.blockId]),
    [
      [1, 'b_fill1'],
      [2, 'b_fill2'],
      [3, 'b_fill3'],
      [4, 'b_chorus1'],
      [5, 'b_fill4'],
      [6, 'b_fill5'],
      [7, 'b_fill6'],
      [8, 'b_chorus3']
    ]
  );
  assert.deepEqual(learningById.get('b_chorus1').sharedSpan, {
    lineCount: 8,
    otherOrdinals: [8],
    cue: '与第 8 段共用 8 行'
  });
  assert.deepEqual(learningById.get('b_chorus3').sharedSpan, {
    lineCount: 8,
    otherOrdinals: [4],
    cue: '与第 4 段共用 8 行'
  });
  assert.deepEqual(
    learningById.get('b_chorus1').block.phrases.map((entry) => entry.phrase.phraseId),
    ['p_dawn_song']
  );
  assert.deepEqual(
    learningById.get('b_chorus3').block.phrases.map((entry) => entry.phrase.phraseId),
    ['p_dawn_song']
  );
  assert.deepEqual(
    learningById.get('b_chorus1').block.notes.map((note) => note.noteId),
    ['g_shared_theme']
  );
  assert.deepEqual(
    learningById.get('b_chorus3').block.notes.map((note) => note.noteId),
    ['g_shared_theme']
  );
  assert.equal(learningById.get('b_chorus1').block.block.meaning, '共同副歌意思；那一天许下的约定');
  assert.equal(learningById.get('b_chorus3').block.block.meaning, '共同副歌意思，去迎接全新的清晨');
});

test('repetition v4 fixture：共享 occurrence 在全部重复块展开，尾部 meaning 独立合成', async () => {
  const raw = readJsonFixture('lyrics-grammar', 'repetition', 'sidecar.json');
  assert.equal(raw.schemaVersion, 4);
  assert.ok(raw.repetitionGroups.length >= 2, 'fixture 必须包含真实重复组');
  assert.deepEqual(
    raw.repetitionGroups.map((group) => group.occurrences.length),
    [3, 2]
  );

  const lrc = fs.readFileSync(
    path.join(repoRoot, 'tests', 'fixtures', 'lyrics-grammar', 'repetition', 'source.lrc'),
    'utf8'
  );
  const projection = await buildLrcContentProjection(parseLrcWithStats(lrc, 'repetition').lines);
  const anchored = await anchorGrammarAnalysisToLrc({ analysis: raw, projection });
  assert.equal(anchored.status, 'ready');
  const analysis = anchored.analysis;

  const displayLines = analysis.lines.map((entry) => ({
    time: entry.timeMs / 1000,
    rawText: entry.text,
    endTime: null
  }));
  const presentation = buildGrammarPanelPresentation(analysis, displayLines, -1);
  const sections = buildGrammarBlockSections(presentation.blocks);
  const learningById = new Map(sections.map((entry) => [entry.block.block.blockId, entry]));
  const sharedPhraseIds = ['p_dawn_song', 'p_same_promise'];

  assert.deepEqual(
    sections.map((entry) => entry.block.block.blockId),
    ['b_repeat1', 'b_repeat2', 'b_repeat3']
  );
  for (const blockId of ['b_repeat1', 'b_repeat2', 'b_repeat3']) {
    const entry = learningById.get(blockId);
    assert.deepEqual(
      entry.block.phrases.map((phrase) => phrase.phrase.phraseId).sort(),
      sharedPhraseIds,
      `${blockId} 必须展开同一份共享短语`
    );
    assert.ok(
      entry.block.notes.some((note) => note.noteId === 'g_shared_theme'),
      `${blockId} 必须展开共享说明`
    );
  }

  assert.deepEqual(
    sections.map((entry) => [entry.block.block.blockId, entry.sharedSpan.lineCount]),
    [
      ['b_repeat1', 3],
      ['b_repeat2', 3],
      ['b_repeat3', 2]
    ],
    '重叠重复组必须按块去重行数'
  );
  assert.deepEqual(
    sections.map((entry) => entry.sharedSpan.cue),
    ['与其他 2 段共用 3 行', '与其他 2 段共用 3 行', '与其他 2 段共用 2 行']
  );

  const meaningUnitText = new Map(analysis.meaningUnits.map((unit) => [unit.meaningUnitId, unit.text]));
  assert.equal(
    learningById.get('b_repeat1').block.block.meaning,
    `${meaningUnitText.get('mu_shared_core')}${meaningUnitText.get('mu_tail_base')}`
  );
  const repeat3Meaning = learningById.get('b_repeat3').block.block.meaning;
  assert.ok(repeat3Meaning.startsWith(meaningUnitText.get('mu_shared_core')));
  assert.ok(repeat3Meaning.endsWith(meaningUnitText.get('mu_tail_alt')));
  assert.ok(repeat3Meaning.includes('接着'), '当前 fixture 的 textBefore 连接符必须进入该块自己的 meaning 组合');
  const repeat2Meaning = learningById.get('b_repeat2').block.block.meaning;
  assert.ok(repeat2Meaning.endsWith(meaningUnitText.get('mu_tail_extra')), '变化尾部必须来自该块自己的 meaning unit');
  assert.ok(repeat2Meaning.includes('然后'));
  const overriddenPhrase = analysis.phrases.find((phrase) => phrase.phraseId === 'p_dawn_song');
  assert.ok(overriddenPhrase.occurrences[2].semanticOverride.reason.length > 0);
});

test('block source group：完整保留 block 内原文，不携带逐行译文/罗马音/结束时间', () => {
  const richDisplayLines = [
    {
      time: 1,
      rawText: '君を想う',
      endTime: 1.8,
      translationText: '想念你',
      romajiText: 'kimi o omou'
    },
    {
      time: 2,
      rawText: '夜を越えて',
      endTime: 2.7,
      translationText: '越过夜晚',
      romajiText: 'yoru o koete'
    },
    { time: 3, rawText: '朝を待つ', endTime: null }
  ];
  const presentation = buildGrammarPanelPresentation(analysisFixture(), richDisplayLines, -1);

  assert.deepEqual(
    presentation.blocks[0].sourceLines.map((sourceLine) => [sourceLine.lineId, sourceLine.text]),
    [
      ['l_line_one', '君を想う'],
      ['l_line_two', '夜を越えて']
    ]
  );
  for (const sourceLine of presentation.blocks.flatMap((entry) => entry.sourceLines)) {
    assert.equal('translationText' in sourceLine, false);
    assert.equal('romajiText' in sourceLine, false);
    assert.equal('endTime' in sourceLine, false);
  }
});

test('section ordering：v4 补水块按 startTimeMs 顺序分配段号与重叠标记', () => {
  const analysis = analysisFixture({
    blocks: [
      block('b_late', ['l_line_two', 'l_line_three'], 2000, 3000, '后段'),
      block('b_first', ['l_line_one'], 1000, 1000, '前段')
    ]
  });
  const presentation = buildGrammarPanelPresentation(analysis, displayLines, -1);
  const sections = buildGrammarBlockSections(presentation.blocks);

  assert.deepEqual(
    sections.map((entry) => [entry.ordinal, entry.block.block.blockId]),
    [
      [1, 'b_first'],
      [2, 'b_late']
    ]
  );
  assert.deepEqual(
    sections.map((entry) => [entry.block.block.blockId, entry.overlaps]),
    [
      ['b_first', false],
      ['b_late', false]
    ]
  );
});

test('overview facts：预览只取第一条真实原文，行数与语法点数来自同一块投影', () => {
  const presentation = buildGrammarPanelPresentation(analysisFixture(), displayLines, -1);
  assert.deepEqual(grammarBlockOverviewFacts(presentation.blocks[0]), {
    previewText: '君を想う',
    sourceLineCount: 2,
    grammarPointCount: 1
  });

  const emptySource = buildGrammarPanelPresentation(
    analysisFixture({
      blocks: [block('b_empty_source', ['missing_line'], 1000, 2000, '块级意思')],
      phrases: [],
      relations: [],
      grammarNotes: [],
      uncertainties: []
    }),
    displayLines,
    -1
  );
  assert.deepEqual(grammarBlockOverviewFacts(emptySource.blocks[0]), {
    previewText: '暂无原文',
    sourceLineCount: 1,
    grammarPointCount: 0
  });
});

test('overlap detection：共享歌词的 learning block 各自保留、重复原文并标记 overlap', () => {
  const analysis = analysisFixture({
    blocks: [
      block('b_one', ['l_line_one', 'l_line_two'], 1000, 2000, '第一层理解'),
      block('b_two', ['l_line_two', 'l_line_three'], 2000, 3000, '第二层理解')
    ],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  const presentation = buildGrammarPanelPresentation(analysis, displayLines, 1);
  const sections = buildGrammarBlockSections(presentation.blocks);

  assert.deepEqual([...findOverlappingGrammarBlockIds(analysis.blocks)].sort(), ['b_one', 'b_two']);
  assert.deepEqual(
    sections.map((entry) => [entry.block.block.blockId, entry.overlaps]),
    [
      ['b_one', true],
      ['b_two', true]
    ]
  );
  assert.deepEqual(presentation.activeBlockIds, ['b_one', 'b_two']);
  assert.equal(
    sections.filter((entry) => entry.block.sourceLines.some((lineRecord) => lineRecord.lineId === 'l_line_two')).length,
    2,
    '共享歌词在两个独立 section 中都必须保留'
  );
});

test('detail auto-follow：选中块仍 active 时保持，否则进入第一个 active 学习块', () => {
  const learningIds = ['b_one', 'b_two', 'b_three'];

  assert.equal(
    resolvePlaybackFollowedBlockId(['b_two'], 'b_one', learningIds),
    'b_two',
    '当前选中块已不再 active 时切到新的 active 块'
  );
  assert.equal(
    resolvePlaybackFollowedBlockId(['b_one', 'b_two'], 'b_two', learningIds),
    'b_two',
    '重叠块都 active 时不得把用户正在看的块换走'
  );
  assert.equal(resolvePlaybackFollowedBlockId([], 'b_one', learningIds), null);
});

test('preview range：块起止毫秒转秒，仅严格正区间可试听', () => {
  assert.deepEqual(getGrammarBlockPreviewRange(block('b_ok', ['l_line_one'], 1500, 3200, 'ok')), {
    startSec: 1.5,
    endSec: 3.2
  });
  assert.equal(getGrammarBlockPreviewRange(block('b_equal', ['l_line_one'], 1000, 1000, 'same')), null);
  assert.equal(getGrammarBlockPreviewRange(block('b_reverse', ['l_line_one'], 2000, 1000, 'reverse')), null);
  assert.equal(getGrammarBlockPreviewRange(block('b_negative', ['l_line_one'], -1, 1000, 'negative')), null);
  assert.equal(getGrammarBlockPreviewRange(block('b_nan', ['l_line_one'], Number.NaN, 1000, 'nan')), null);
  assert.equal(
    getGrammarBlockPreviewRange(block('b_inf', ['l_line_one'], 1000, Number.POSITIVE_INFINITY, 'inf')),
    null
  );
});

test('preview range：有展示行上下文时终点放宽到末行的可听句尾', () => {
  const display = (time, endTime = null) => ({ time, rawText: `行 ${time}`, endTime });
  const sourceLines = (times) => times.map((time, sourceOrder) => ({ sourceOrder, time }));
  const threeLines = [display(1), display(3), display(5)];

  assert.deepEqual(
    getGrammarBlockPreviewRange(block('b_last_line', ['l_line_two'], 1000, 3000, 'two'), {
      // 逆序传入：末行按 max sourceOrder 取，不按数组位置取。
      sourceLines: [
        { sourceOrder: 1, time: 3 },
        { sourceOrder: 0, time: 1 }
      ],
      displayLines: threeLines
    }),
    { startSec: 1, endSec: 4.8 },
    'sidecar 的 endTimeMs 习惯等于末行开始时间，试听终点必须取下一行 − 0.2s'
  );

  assert.deepEqual(
    getGrammarBlockPreviewRange(block('b_single_line', ['l_line_one'], 1000, 1000, 'one'), {
      sourceLines: sourceLines([1]),
      displayLines: threeLines
    }),
    { startSec: 1, endSec: 2.8 },
    'startTimeMs === endTimeMs 的单行块在能推出句尾时必须可试听'
  );

  assert.deepEqual(
    getGrammarBlockPreviewRange(block('b_long', ['l_line_two'], 1000, 6000, 'long'), {
      sourceLines: sourceLines([1, 3]),
      displayLines: threeLines
    }),
    { startSec: 1, endSec: 6 },
    '显式更长的块终点保持原样，不被句尾口径缩短'
  );

  assert.deepEqual(
    getGrammarBlockPreviewRange(block('b_subtitle', ['l_line_one'], 1000, 1000, 'subtitle'), {
      sourceLines: sourceLines([1]),
      displayLines: [display(1, 2.5), display(3)]
    }),
    { startSec: 1, endSec: 2.5 },
    '字幕行自带结束时间优先于下一行推断'
  );

  assert.deepEqual(
    getGrammarBlockPreviewRange(block('b_final', ['l_line_final'], 1000, 1000, 'final'), {
      sourceLines: sourceLines([1]),
      displayLines: [display(1)]
    }),
    { startSec: 1, endSec: 6 },
    '末行没有下一行时走 5s 兜底'
  );

  assert.equal(
    getGrammarBlockPreviewRange(block('b_reversed_with_context', ['l_line_one'], 2000, 1000, 'reversed'), {
      sourceLines: sourceLines([1]),
      displayLines: threeLines
    }),
    null,
    '反向块即使能推出句尾也必须保持禁用'
  );
});

test('line preview range：只播放点击的那一句，复用单句结束口径', () => {
  const display = (time, endTime = null) => ({ time, rawText: `行 ${time}`, endTime });
  const threeLines = [display(1), display(3), display(5)];
  const blockLines = [
    { lineId: 'l_line_one', sourceOrder: 0, time: 1 },
    { lineId: 'l_line_two', sourceOrder: 1, time: 3 }
  ];
  const twoLineBlock = block('b_two_lines', ['l_line_one', 'l_line_two'], 1000, 3000, 'two');

  assert.deepEqual(
    getGrammarLinePreviewRange(twoLineBlock, blockLines, 'l_line_one', threeLines),
    { startSec: 1, endSec: 2.8 },
    '首行起播：只播放到该句结束（下一行 − 0.2s），不再连续播到段尾'
  );
  assert.deepEqual(
    getGrammarLinePreviewRange(twoLineBlock, blockLines, 'l_line_two', threeLines),
    { startSec: 3, endSec: 4.8 },
    '末行起播：播到该句结束（下一行 − 0.2s）'
  );
  assert.deepEqual(
    getGrammarLinePreviewRange(twoLineBlock, blockLines, 'l_line_one', [display(1, 2.5), display(3), display(5)]),
    { startSec: 1, endSec: 2.5 },
    '字幕行自带结束时间优先于下一行推断'
  );
  assert.deepEqual(
    getGrammarLinePreviewRange(twoLineBlock, blockLines, 'l_line_two', [display(1), display(3)]),
    { startSec: 3, endSec: 8 },
    '整首歌末行无下一行时走 5s 兜底'
  );
  assert.deepEqual(
    getGrammarLinePreviewRange(twoLineBlock, blockLines, 'l_line_two', [display(1), display(3), display(3.15)]),
    { startSec: 3, endSec: 3.15 },
    '相邻两行间隔 <= 0.2s 时退回下一行起点以保持该句可播'
  );
  assert.equal(
    getGrammarLinePreviewRange(twoLineBlock, blockLines, 'l_unknown', threeLines),
    null,
    '不属于本段的行不可试听'
  );
  assert.equal(
    getGrammarLinePreviewRange(block('b_empty', ['l_line_one'], 1000, 1000, 'empty'), [], 'l_line_one', threeLines),
    null,
    '块 startTimeMs === endTimeMs 且没有可推导句尾时必须禁用'
  );
  assert.equal(
    getGrammarLinePreviewRange(
      block('b_reversed', ['l_line_one'], 2000, 1000, 'reversed'),
      blockLines,
      'l_line_one',
      threeLines
    ),
    null,
    '反向块即使行时间有效也必须禁用'
  );
});

test('active line identity：sidecar 候选必须唯一，重复展示行仍落到同一稳定行', () => {
  const analysis = analysisFixture();
  assert.equal(resolveActiveGrammarLineId(analysis, displayLines, 1), 'l_line_two');
  assert.equal(resolveActiveGrammarLineId(analysis, displayLines, 99), null);

  const mapped = mapDisplayLinesToGrammarLines(analysis, [displayLines[2], displayLines[0]]);
  assert.deepEqual(
    mapped.map((lineRecord) => lineRecord.lineId),
    ['l_line_three', 'l_line_one']
  );

  const duplicateText = analysisFixture({
    lines: [line('l_duplicate_a', 0, 1000, '同じ文'), line('l_duplicate_b', 1, 1000, '同じ文')],
    blocks: [
      block('b_duplicate_a', ['l_duplicate_a'], 1000, 1500, 'A'),
      block('b_duplicate_b', ['l_duplicate_b'], 1000, 1500, 'B')
    ],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  const duplicateDisplayLine = [{ time: 1, rawText: '同じ文', endTime: null }];
  const duplicatePresentation = buildGrammarPanelPresentation(duplicateText, duplicateDisplayLine, 0);
  assert.equal(resolveActiveGrammarLineId(duplicateText, duplicateDisplayLine, 0), null);
  assert.deepEqual(mapDisplayLinesToGrammarLines(duplicateText, duplicateDisplayLine), []);
  assert.deepEqual(duplicatePresentation.activeLineIds, []);
  assert.deepEqual(duplicatePresentation.activeBlockIds, []);

  const oneLineAnalysis = analysisFixture({
    lines: [line('l_unique', 0, 1000, '同じ文')],
    blocks: [block('b_unique', ['l_unique'], 1000, 1500, '唯一')],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  const ambiguousDisplay = [
    { time: 1, rawText: '同じ文', endTime: null },
    { time: 1, rawText: '同じ文', endTime: null }
  ];
  assert.equal(
    resolveActiveGrammarLineId(oneLineAnalysis, ambiguousDisplay, 0),
    'l_unique',
    '活动展示行只要求 sidecar 侧唯一，重复展示行仍映射到同一稳定行'
  );
  assert.equal(mapDisplayLinesToGrammarLines(oneLineAnalysis, ambiguousDisplay).length, 0);
  assert.deepEqual(buildGrammarPanelPresentation(oneLineAnalysis, ambiguousDisplay, 0).activeLineIds, ['l_unique']);
});

test('same timestamp mismatch：正文不同不按顺序猜高亮', () => {
  const analysis = analysisFixture({
    lines: [
      line('l_original_a', 0, 1000, '原文 A'),
      line('l_original_b', 1, 1000, '原文 B'),
      line('l_third', 2, 2000, '第三句')
    ],
    blocks: [
      block('b_a', ['l_original_a'], 1000, 1000, 'A'),
      block('b_b', ['l_original_b'], 1000, 1000, 'B'),
      block('b_third', ['l_third'], 2000, 2000, '第三句')
    ],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  const mismatchedDisplayLines = [
    { time: 1, rawText: '不是 sidecar 的正文', endTime: null },
    { time: 2, rawText: '第三句', endTime: null }
  ];

  const mismatched = buildGrammarPanelPresentation(analysis, mismatchedDisplayLines, 0);
  assert.deepEqual(mismatched.activeLineIds, []);
  assert.deepEqual(mismatched.activeBlockIds, []);

  const matched = buildGrammarPanelPresentation(analysis, mismatchedDisplayLines, 1);
  assert.deepEqual(matched.activeLineIds, ['l_third']);
  assert.deepEqual(matched.activeBlockIds, ['b_third']);
});

test('overlapping active blocks + cross-line phrase：全部 active，不选单个最佳块', () => {
  const analysis = analysisFixture({
    blocks: [
      block('b_one', ['l_line_one', 'l_line_two'], 1000, 2000, '第一块'),
      block('b_two', ['l_line_two', 'l_line_three'], 2000, 3000, '第二块')
    ],
    phrases: [
      {
        phraseId: 'p_one',
        blockIds: ['b_one'],
        kind: 'phrase',
        sourceSegments: [{ lineId: 'l_line_two', start: 0, end: 1, text: '夜' }],
        surface: '夜',
        role: '宾语',
        labels: [],
        explanation: '第一块短语',
        confidence: 0.8
      },
      {
        phraseId: 'p_two',
        blockIds: ['b_two'],
        kind: 'phrase',
        sourceSegments: [{ lineId: 'l_line_two', start: 0, end: 1, text: '夜' }],
        surface: '夜',
        role: '宾语',
        labels: [],
        explanation: '第二块短语',
        confidence: 0.8
      }
    ],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });

  const presentation = buildGrammarPanelPresentation(analysis, displayLines, 1);
  assert.deepEqual(presentation.activeLineIds, ['l_line_two']);
  assert.deepEqual(presentation.activeBlockIds, ['b_one', 'b_two']);
  assert.deepEqual(presentation.activePhraseIds, ['p_one', 'p_two']);
  assert.ok(presentation.blocks.every((entry) => entry.active));
  assert.ok(presentation.blocks.every((entry) => entry.phrases.every((phrase) => phrase.active)));
});

test('cross-line phrase spans：保留多行来源并把当前 segment 定位到整条短语', () => {
  const presentation = buildGrammarPanelPresentation(analysisFixture(), displayLines, 2);
  const phrase = presentation.blocks
    .find((entry) => entry.phrases.some((item) => item.phrase.phraseId === 'p_second'))
    ?.phrases.find((item) => item.phrase.phraseId === 'p_second');

  assert.ok(phrase);
  assert.equal(phrase.active, true);
  assert.deepEqual(
    phrase.sourceLines.map((source) => source.lineId),
    ['l_line_two', 'l_line_three']
  );
  assert.deepEqual(
    phrase.sourceLines.map((source) => source.active),
    [false, true]
  );
  assert.deepEqual(phrase.surfaceSegments, [{ text: '夜を越えて朝を', active: true }]);
  assert.deepEqual(buildSurfaceSegments('君を', false), [{ text: '君を', active: false }]);
});

test('learner-facing labels / register / role：机器标识保留为数据但不出现在 UI', () => {
  const unknown = presentGrammarLabel({ namespace: 'vendor', key: 'mystery-tag' });
  assert.deepEqual(unknown, {
    raw: 'vendor:mystery-tag',
    text: 'vendor:mystery-tag',
    reason: 'canonical-fallback',
    visibleInUi: false
  });
  assert.deepEqual(visibleGrammarLabels([unknown]), []);
  assert.deepEqual(presentGrammarLabel({ namespace: 'vendor', key: 'mystery-tag', display: '自定义标签' }), {
    raw: '自定义标签',
    text: '自定义标签',
    reason: 'explicit-display',
    visibleInUi: true
  });
  assert.deepEqual(presentGrammarLabel({ namespace: 'grammar', key: 'particle' }), {
    raw: 'grammar:particle',
    text: '助词',
    reason: 'known-mapping',
    visibleInUi: true
  });

  assert.equal(presentGrammarRegister('introspective'), '内省');
  assert.equal(presentGrammarRegister('reflective'), '内省');
  assert.equal(presentGrammarRegister('formal'), '正式');
  assert.equal(presentGrammarRegister('conversational'), '口语');
  assert.equal(presentGrammarRegister('书面'), '书面');
  assert.equal(presentGrammarRegister('humble_topic_phrase'), null);
  assert.equal(presentGrammarRegister('vendor:register'), null);
  assert.equal(presentGrammarRegister('formal中文'), null);

  assert.equal(grammarRoleText('subject'), '主语');
  assert.equal(grammarRoleText('object'), '宾语');
  assert.equal(grammarRoleText('时间推进'), '时间推进');
  assert.equal(grammarRoleText('humble_topic_phrase'), null);
  assert.equal(grammarRoleText('syntax:continuative'), null);
  assert.equal(grammarRoleText('generator:syntax:主題'), null);
});

test('details availability：仅当存在可读内容时显示详情补充区', () => {
  const presentation = buildGrammarPanelPresentation(analysisFixture(), displayLines, -1);
  assert.equal(hasGrammarBlockDetails(presentation.blocks[0]), true);

  const plain = buildGrammarPanelPresentation(
    analysisFixture({
      blocks: [block('b_plain', ['l_line_one'], 1000, 2000, '没有任何补充')],
      phrases: [],
      relations: [],
      grammarNotes: [],
      uncertainties: []
    }),
    displayLines,
    -1
  );
  assert.equal(hasGrammarBlockDetails(plain.blocks[0]), false);

  const whitespaceNotes = buildGrammarPanelPresentation(
    analysisFixture({
      blocks: [{ ...block('b_whitespace', ['l_line_one'], 1000, 2000, '只有空白备注'), notes: '   ' }],
      phrases: [],
      relations: [],
      grammarNotes: [],
      uncertainties: []
    }),
    displayLines,
    -1
  );
  assert.equal(hasGrammarBlockDetails(whitespaceNotes.blocks[0]), false, '纯空白备注不得造出空详情');

  const noteOnly = buildGrammarPanelPresentation(
    analysisFixture({
      blocks: [{ ...block('b_note', ['l_line_one'], 1000, 2000, '备注'), notes: ' 补充说明 ' }],
      phrases: [],
      relations: [],
      grammarNotes: [],
      uncertainties: []
    }),
    displayLines,
    -1
  );
  assert.equal(hasGrammarBlockDetails(noteOnly.blocks[0]), true);
});

test('status：ready/missing/unsupported/invalid/unmatched 五态、入口与页签回退规则', () => {
  assert.equal(resolveGrammarPanelState(null, false, ''), 'idle');
  assert.equal(resolveGrammarPanelState(null, true, ''), 'loading');
  assert.equal(resolveGrammarPanelState(null, false, '请求失败'), 'error');
  assert.equal(resolveGrammarPanelState({ status: 'missing', contentHash: 'x' }, false, ''), 'missing');
  assert.equal(resolveGrammarPanelState({ status: 'unsupported', reason: 'video' }, false, ''), 'unsupported');
  assert.equal(
    resolveGrammarPanelState({ status: 'invalid', code: 'schema-invalid', message: '无效' }, false, ''),
    'invalid'
  );
  assert.equal(resolveGrammarPanelState({ status: 'unmatched', expected: 'a', actual: 'b' }, false, ''), 'unmatched');
  assert.equal(
    resolveGrammarPanelState(
      {
        status: 'ready',
        contentHash: 'x',
        alignment: 'full',
        matchedLineCount: 3,
        totalLineCount: 3,
        unmatchedLineCount: 0,
        analysis: analysisFixture()
      },
      false,
      ''
    ),
    'ready'
  );

  assert.equal(isGrammarPanelEntryVisible({ status: 'missing', contentHash: 'x' }), false);
  assert.equal(isGrammarPanelEntryVisible({ status: 'unsupported', reason: 'video' }), false);
  assert.equal(isGrammarPanelEntryVisible({ status: 'invalid', code: 'schema-invalid', message: '无效' }), true);
  assert.equal(isGrammarPanelEntryVisible({ status: 'unmatched', expected: 'a', actual: 'b' }), true);
  assert.equal(isGrammarPanelEntryVisible(null), false);

  const ready = {
    status: 'ready',
    contentHash: 'x',
    alignment: 'full',
    matchedLineCount: 3,
    totalLineCount: 3,
    unmatchedLineCount: 0,
    analysis: analysisFixture()
  };
  assert.equal(shouldResetGrammarTab({ result: null, isLoading: true, error: '' }), false);
  assert.equal(shouldResetGrammarTab({ result: null, isLoading: false, error: '请求失败' }), false);
  assert.equal(shouldResetGrammarTab({ result: ready, isLoading: false, error: '' }), false);
  assert.equal(
    shouldResetGrammarTab({
      result: { status: 'invalid', code: 'schema-invalid', message: '无效' },
      isLoading: false,
      error: ''
    }),
    false
  );
  assert.equal(
    shouldResetGrammarTab({ result: { status: 'unmatched', expected: 'a', actual: 'b' }, isLoading: false, error: '' }),
    false
  );
  assert.equal(
    shouldResetGrammarTab({ result: { status: 'missing', contentHash: 'x' }, isLoading: false, error: '' }),
    true
  );
  assert.equal(
    shouldResetGrammarTab({ result: { status: 'unsupported', reason: 'video' }, isLoading: false, error: '' }),
    true
  );
});

test('HTML-looking strings：保留为文本值，所有新面板模板禁用 v-html / 自动外链', () => {
  const analysis = analysisFixture({
    blocks: [
      block('b_html', ['l_line_one'], 1000, 2000, '<img src=x onerror=alert(1)>', [
        { namespace: 'vendor', key: 'mystery', display: '<script>alert(1)</script>' }
      ])
    ],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  const presentation = buildGrammarPanelPresentation(analysis, displayLines, 0);
  assert.equal(presentation.blocks[0].block.meaning, '<img src=x onerror=alert(1)>');
  assert.equal(presentation.blocks[0].labels[0].text, '<script>alert(1)</script>');

  const sources = [
    readRendererSource('components', 'GrammarSidecarPanel.vue'),
    readRendererSource('components', 'GrammarBlockListPanel.vue'),
    readRendererSource('components', 'GrammarBlockDetailPanel.vue')
  ];
  for (const source of sources) {
    const [template] = source.split('<script setup');
    assert.doesNotMatch(template, /\bv-html\b/);
    assert.doesNotMatch(template, /<a\b/i);
  }
});

test('静态接线：总览与详情由 Sidecar 显式状态机连接，旧逐句与内联块组件彻底移除', () => {
  const overlaySource = readRendererSource('components', 'NowPlayingOverlay.vue');
  assert.match(overlaySource, /label:\s*t\('player\.tabs\.grammar'\)/, '页签文案必须经 i18n 键维护');
  assert.equal(zhCN.player.tabs.grammar, '段落解析', 'zh-CN 页签文案必须是段落解析');
  assert.ok(en.player.tabs.grammar.length > 0);
  assert.doesNotMatch(overlaySource, /逐句精读|语法学习/, '旧页签文案不得残留');

  const grammarPanelStart = overlaySource.indexOf('<GrammarSidecarPanel');
  assert.ok(grammarPanelStart >= 0);
  const grammarPanelSource = overlaySource.slice(grammarPanelStart, overlaySource.indexOf('/>', grammarPanelStart) + 2);
  assert.match(grammarPanelSource, /:is-shadow-playing="isShadowPlaying"/);
  assert.match(grammarPanelSource, /:shadow-pending-key="shadowPendingKey"/);
  assert.match(grammarPanelSource, /:play-single-line="playSingleLine"/);
  assert.match(grammarPanelSource, /:stop-shadow-reading="stopShadowReading"/);
  assert.doesNotMatch(grammarPanelSource, /loop-single-line|shadow-is-looping/, '块试听不是循环模式');

  const panelSource = readRendererSource('components', 'GrammarSidecarPanel.vue');
  const appSource = readRendererSource('App.vue');
  assert.match(appSource, /:shadow-pending-key="shadowPendingKey"/, '组合根必须公开 metadata probe 的在途身份');
  assert.match(
    appSource,
    /shadowRequestedSegmentStart: shadow\.shadowRequestedSegmentStart/,
    '组合根必须把请求起点接入分词同步'
  );
  assert.match(appSource, /shadowCurrentSegmentStart: shadow\.shadowCurrentSegmentStart/);
  assert.match(panelSource, /GrammarBlockListPanel/);
  assert.match(panelSource, /GrammarBlockDetailPanel/);
  assert.match(panelSource, /:active-block-ids="activeSectionBlockIds"/);
  assert.match(
    panelSource,
    /presentation\.value\?\.activeBlockIds\.filter\(\(blockId\) => sectionIds\.has\(blockId\)\)/,
    '总览只消费 section active id'
  );
  assert.match(panelSource, /type GrammarView = 'overview' \| 'detail'/);
  assert.match(panelSource, /const view = ref<GrammarView>\(restoredView\.view\)/);
  assert.match(panelSource, /const selectedBlockId = ref<string \| null>\(restoredView\.blockId\)/);
  assert.match(panelSource, /readGrammarPanelView\(analysisIdentity\.value\)/, '挂载时必须尝试恢复浏览位置');
  assert.match(panelSource, /v-show="view === 'overview'"/, '总览必须保持挂载以恢复滚动位置');
  assert.match(panelSource, /v-if="view === 'detail' && selectedBlock"/);
  assert.match(panelSource, /@select-block="openBlockDetail"/);
  assert.match(panelSource, /@back="returnToOverview"/);
  assert.match(panelSource, /:follow-enabled="view === 'overview'"/);
  assert.match(panelSource, /listPanel\.value\?\.focusBlock\(returnBlockId\)/, '返回时必须把焦点还给原行');
  assert.doesNotMatch(panelSource, /GrammarStudyLineListPanel|GrammarStudyFocusPanel|buildGrammarStudyDetail/);
  assert.doesNotMatch(
    panelSource,
    /alignmentMessage|grammar\.alignment/,
    'Schema v4 ready 态不得保留旧 partial 提示链路'
  );
  assert.equal('alignment' in zhCN.grammar, false);
  assert.equal('alignment' in en.grammar, false);
  assert.doesNotMatch(panelSource, /GRAMMAR STUDY|歌词语法学习|逐句精读/, 'ready 面不得有内部重复标题或旧文案');
  assert.doesNotMatch(panelSource, /metadataBlocks|歌曲信息/, 'v3 已移除歌曲信息元数据块遗留分支');
  assert.equal(
    fs.existsSync(path.join(renderer, 'components', 'GrammarStudyLineListPanel.vue')),
    false,
    '旧歌词列表组件必须删除'
  );
  assert.equal(
    fs.existsSync(path.join(renderer, 'components', 'GrammarStudyFocusPanel.vue')),
    false,
    '旧单句精读组件必须删除'
  );
  assert.equal(
    fs.existsSync(path.join(renderer, 'components', 'GrammarBlockSection.vue')),
    false,
    '旧内联完整块 + disclosure 组件必须删除'
  );
});

test('紧凑总览：每个学习块只有一个导航按钮，不渲染 meaning、语法正文或试听/展开控件', () => {
  const listSource = readRendererSource('components', 'GrammarBlockListPanel.vue');
  const [listTemplate] = listSource.split('<script setup');
  assert.doesNotMatch(listSource, /metadataBlocks|data-grammar-metadata|歌曲信息/, 'v3 总览不得残留歌曲信息块');
  assert.match(listTemplate, /v-for="entry in blocks"/);
  assert.match(listTemplate, /t\('grammar\.list\.ordinal', \{ ordinal: entry\.ordinal \}\)/);
  assert.equal(zhCN.grammar.list.ordinal, '第 {ordinal} 段');
  assert.ok(en.grammar.list.ordinal);
  assert.match(listTemplate, /overviewFacts\(entry\.block\)\.previewText/);
  assert.match(listTemplate, /blockFactLabel\(entry\)/);
  assert.match(listTemplate, /<ChevronRight/);
  assert.equal(
    (listTemplate.match(/<button\b/g) ?? []).length,
    1,
    '总览行模板只有一个原生 button，不能嵌套 preview/disclosure'
  );
  assert.doesNotMatch(
    listTemplate,
    /block\.block\.meaning|block\.phrases|block\.notes|block\.uncertainties|block\.relations|GrammarBlockDetailPanel/,
    '总览不得携带完整歌词组之外的 meaning 或语法正文'
  );
  assert.doesNotMatch(
    listTemplate,
    /toggle-preview|listenBlock|听本段|aria-expanded|展开语法|收起语法|ChevronDown/,
    '总览不得提供试听或下拉/手风琴入口'
  );
  assert.match(listTemplate, /h-\[68px\] w-full max-w-full min-w-0/);
  assert.match(listTemplate, /:aria-current="entry\.block\.active \? 'true' : undefined"/);
  assert.match(listTemplate, /bg-\[var\(--ok-brand-subtle\)\]/);
  assert.match(listTemplate, /border-\[var\(--ok-brand-muted\)\]/);
  assert.doesNotMatch(
    listTemplate,
    /<section[^>]*(?:entry\.block\.active|bg-\[var\(--ok-brand-subtle\)\])/s,
    'active 洗层不得落在包含正文的 section 上'
  );
  assert.doesNotMatch(listSource, /listenBlock|听本段/, '元数据区不提供试听');
  assert.doesNotMatch(listSource, /#[0-9a-fA-F]{3,8}\b/, '颜色必须走 --ok-* token');
  assert.doesNotMatch(listSource, /\bconfidence\b/, '总览不得泄漏置信度');
});

test('块级共享提示：总览元信息与详情头各一处，语法条目不得出现复用徽标', () => {
  const listSource = readRendererSource('components', 'GrammarBlockListPanel.vue');
  const detailSource = readRendererSource('components', 'GrammarBlockDetailPanel.vue');
  const panelSource = readRendererSource('components', 'GrammarSidecarPanel.vue');
  const [listTemplate] = listSource.split('<script setup');
  const [detailTemplate] = detailSource.split('<script setup');

  assert.match(
    listSource,
    /t\('grammar\.list\.sharedLines', \{ count: entry\.sharedSpan\.lineCount \}\)/,
    '总览元信息只追加共享行数'
  );
  assert.equal(zhCN.grammar.list.sharedLines, '共用 {count} 行');
  assert.ok(en.grammar.list.sharedLines);
  assert.equal(
    (listSource.match(/grammar\.list\.sharedLines/g) ?? []).length,
    1,
    '总览的共享提示只能来自块级 blockFactLabel'
  );
  assert.doesNotMatch(listTemplate, /sharedLines|共用|复用/, '总览模板不得逐项渲染复用标签');

  assert.match(detailSource, /sharedSpanCue: string \| null/);
  assert.match(detailTemplate, /v-if="sharedSpanCue"/);
  assert.match(detailTemplate, /\{\{ sharedSpanCue \}\}/);
  assert.equal((detailTemplate.match(/data-grammar-shared-span-cue/g) ?? []).length, 1, '详情头只能有一个块级共享提示');
  const cueAt = detailTemplate.indexOf('data-grammar-shared-span-cue');
  assert.ok(cueAt > detailTemplate.indexOf('{{ title }}'), '共享提示必须位于详情标题之后');
  assert.ok(cueAt < detailTemplate.indexOf('ref="scrollBody"'), '共享提示必须留在固定头部而非阅读正文');
  assert.doesNotMatch(detailTemplate, /sharedLines|共用|复用/, 'phrase/note/relation 不得出现逐项复用徽标');
  assert.doesNotMatch(detailSource, /复用/, '详情不得引入复用徽标样式或文案');

  assert.match(
    panelSource,
    /selectedSharedSpanCue = computed\(\(\) => selectedEntry\.value\?\.sharedSpan\.cue \?\? null\)/
  );
  assert.match(panelSource, /:shared-span-cue="selectedSharedSpanCue"/);
  assert.doesNotMatch(panelSource, /复用/, '面板不得增加第二套复用判定');
});

test('段落详情：完整原文 + 整段意思、直接语法正文与容器查询阅读网格', () => {
  const detailSource = readRendererSource('components', 'GrammarBlockDetailPanel.vue');
  const sidecarSource = readRendererSource('components', 'GrammarSidecarPanel.vue');
  const [detailTemplate] = detailSource.split('<script setup');

  assert.match(detailTemplate, /t\('grammar\.detail\.backToList'\)/);
  assert.match(detailTemplate, /data-grammar-prev-block/);
  assert.match(detailTemplate, /data-grammar-next-block/);
  assert.match(detailTemplate, /v-for="line in block\.sourceLines"/);
  assert.match(detailTemplate, /t\('grammar\.detail\.meaningHeading'\)/);
  assert.match(detailTemplate, /\{\{ block\.block\.meaning \}\}/);
  assert.match(detailTemplate, /t\('grammar\.detail\.sourceHeading'\)/);
  assert.match(detailTemplate, /t\('grammar\.detail\.structureHeading'\)/);
  assert.match(detailTemplate, /t\('grammar\.detail\.notesHeading'\)/);
  assert.match(detailTemplate, /t\('grammar\.detail\.contextHeading'\)/);
  assert.match(
    detailTemplate,
    /isPreviewing \|\| isPreviewPending \? t\('grammar\.detail\.stopPreview'\) : t\('grammar\.detail\.listenBlock'\)/
  );
  assert.match(detailTemplate, /:disabled="previewDisabled"/);
  assert.match(detailTemplate, /t\('grammar\.detail\.previewDisabledAria'\)/);
  assert.match(detailTemplate, /t\('grammar\.detail\.invalidRange'\)/);
  assert.match(detailTemplate, /currentLineId === line\.lineId/);
  assert.match(detailTemplate, /t\('grammar\.detail\.overlap'\)/);
  assert.match(detailTemplate, /t\('grammar\.detail\.previewing'\)/);
  assert.equal(zhCN.grammar.detail.backToList, '返回段落');
  assert.equal(zhCN.grammar.detail.meaningHeading, '整段意思');
  assert.equal(zhCN.grammar.detail.sourceHeading, '原文');
  assert.equal(zhCN.grammar.detail.structureHeading, '语法结构');
  assert.equal(zhCN.grammar.detail.notesHeading, '语法说明');
  assert.equal(zhCN.grammar.detail.contextHeading, '补充信息');
  assert.equal(zhCN.grammar.detail.listenBlock, '听本段');
  assert.equal(zhCN.grammar.detail.stopPreview, '停止试听');
  assert.ok(en.grammar.detail.backToList && en.grammar.detail.listenBlock);
  assert.doesNotMatch(detailSource, /isLearningBlock|歌曲信息/, 'v3 详情不再包含歌曲信息分支');
  const sourceLinesStart = detailTemplate.indexOf('v-for="line in block.sourceLines"');
  const sourceLineEnd = detailTemplate.indexOf('</li>', sourceLinesStart);
  assert.ok(sourceLinesStart >= 0 && sourceLineEnd > sourceLinesStart);
  const sourceLineTemplate = detailTemplate.slice(sourceLinesStart, sourceLineEnd);
  assert.ok(
    sourceLineTemplate.indexOf('{{ line.text }}') < sourceLineTemplate.indexOf("t('grammar.detail.currentLine')"),
    '当前句 cue 必须位于歌词文本之后，避免活动行整行右移'
  );
  const lineTagStart = detailTemplate.lastIndexOf('<li', sourceLinesStart);
  const lineTagEnd = detailTemplate.indexOf('>', lineTagStart);
  assert.ok(lineTagStart >= 0 && lineTagEnd > lineTagStart);
  const sourceLineTag = detailTemplate.slice(lineTagStart, lineTagEnd + 1);
  const sourceListTagAt = detailTemplate.lastIndexOf('<ol', sourceLinesStart);
  const sourceListTagEnd = detailTemplate.indexOf('>', sourceListTagAt);
  assert.ok(sourceListTagAt >= 0 && sourceListTagEnd > sourceListTagAt);
  const sourceListTag = detailTemplate.slice(sourceListTagAt, sourceListTagEnd + 1);
  assert.match(sourceListTag, /space-y-2/, '相邻歌词条目必须使用 8px 组间距');
  assert.doesNotMatch(sourceListTag, /space-y-1\.5/, '不得继续使用 6px 组间距');
  const textSpanAt = sourceLineTemplate.indexOf('{{ line.text }}');
  const textSpanStart = sourceLineTemplate.lastIndexOf('<span', textSpanAt);
  const textSpanEnd = sourceLineTemplate.indexOf('>', textSpanStart);
  assert.ok(textSpanStart >= 0 && textSpanEnd > textSpanStart);
  const textSpanTag = sourceLineTemplate.slice(textSpanStart, textSpanEnd + 1);
  assert.match(textSpanTag, /grammar-source-line-text/, '原文文字必须启用悬挂缩进类');
  assert.match(
    detailSource,
    /\.grammar-source-line-text\s*\{[\s\S]*?display:\s*block;[\s\S]*?padding-inline-start:\s*1em;[\s\S]*?text-indent:\s*-1em;[\s\S]*?\}/,
    '悬挂缩进必须保持首行从列首开始、续行缩进 1em'
  );
  assert.match(
    sourceLineTag,
    /grid-cols-\[minmax\(0,1fr\)_56px\][\s\S]*?items-baseline[\s\S]*?text-\[16px\][\s\S]*?font-normal[\s\S]*?leading-\[26px\]/,
    '所有歌词行必须共享固定宽度的尾部状态列，并使用 16px / 26px 阅读正文基线'
  );
  const meaningTagAt = detailTemplate.indexOf('{{ block.block.meaning }}');
  const meaningTagStart = detailTemplate.lastIndexOf('<p', meaningTagAt);
  const meaningTagEnd = detailTemplate.indexOf('>', meaningTagStart);
  assert.ok(meaningTagStart >= 0 && meaningTagEnd > meaningTagStart);
  const meaningTag = detailTemplate.slice(meaningTagStart, meaningTagEnd + 1);
  for (const [label, tag] of [
    ['原文', sourceLineTag],
    ['整段意思', meaningTag]
  ]) {
    assert.match(tag, /text-\[16px\]/, `${label}必须使用 16px 阅读正文`);
    assert.match(tag, /leading-\[26px\]/, `${label}必须使用 26px 行高`);
  }
  assert.match(sourceLineTag, /items-baseline/, '原文与状态列必须按基线对齐');
  assert.match(sourceLineTag, /grid-cols-\[minmax\(0,1fr\)_56px\]/, '固定 56px 状态列必须保留');
  assert.match(
    sourceLineTemplate,
    /flex h-4 items-baseline justify-end text-\[12px\] leading-4/,
    '尾部状态列必须始终占位，并让状态格的基线来自当前句文案'
  );
  assert.doesNotMatch(
    sourceLineTemplate,
    /h-4 items-center justify-end/,
    '状态格外层不得用 items-center：其合成基线不会等于文案基线'
  );
  assert.match(
    sourceLineTemplate,
    /inline-flex items-baseline gap-1 whitespace-nowrap/,
    '当前句文案必须决定状态格基线'
  );
  assert.match(sourceLineTemplate, /<Volume2[^>]*class="self-center"/, '状态图标不得成为基线来源');
  assert.doesNotMatch(sourceLineTemplate, /translateY|translate-y/, '状态格不得用 translateY 魔法值');

  // 语法结构 / 语法说明 / 补充信息里的正文必须与原文同级，不得停留在旧的 14px / 22px。
  const openingTagEnd = (tagAt) => {
    let quote = null;
    for (let index = tagAt; index < detailTemplate.length; index += 1) {
      const char = detailTemplate[index];
      if (quote) {
        if (char === quote) {
          quote = null;
        }
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        continue;
      }
      if (char === '>') {
        return index;
      }
    }
    return -1;
  };
  const bodyTagBefore = (tagName, needle) => {
    const needleAt = detailTemplate.indexOf(needle);
    assert.ok(needleAt >= 0, `缺少模板片段：${needle}`);
    const tagAt = detailTemplate.lastIndexOf(`<${tagName}`, needleAt);
    const tagEnd = openingTagEnd(tagAt);
    assert.ok(tagAt >= 0 && tagEnd > tagAt, `找不到 ${tagName} 开标签：${needle}`);
    return detailTemplate.slice(tagAt, tagEnd + 1);
  };
  const readingBodyFragments = [
    ['语法解释', 'p', '{{ phrase.phrase.explanation }}'],
    ['释义', 'p', "t('grammar.detail.glossLabel', { gloss: phrase.phrase.gloss })"],
    ['备注', 'p', '{{ phrase.phrase.notes }}'],
    ['短语替代理解', 'p', "t('grammar.detail.alternativesLabel'"],
    ['跨行来源', 'p', '{{ sourceLine.segmentText }}'],
    ['语法说明（块级）', 'p', '{{ block.block.notes }}'],
    ['语法说明（条目）', 'p', '{{ note.explanation }}'],
    ['补充信息', 'p', '{{ uncertainty.message }}'],
    ['替代理解', 'p', "t('grammar.detail.uncertaintyAlternativesLabel'"],
    ['关系解释', 'p', '{{ relation.relation.explanation }}']
  ];
  for (const [label, tagName, needle] of readingBodyFragments) {
    const bodyTag = bodyTagBefore(tagName, needle);
    assert.match(bodyTag, /text-\[16px\]/, `${label}必须使用 16px 阅读正文`);
    assert.match(bodyTag, /leading-\[26px\]/, `${label}必须使用 26px 行高`);
    assert.doesNotMatch(bodyTag, /text-\[14px\]|leading-\[22px\]/, `${label}不得退回 14px / 22px 辅助层`);
  }
  // 节标题 / 跨行来源标题 / 关系端点 / 短语角色仍是标签或辅助层，不得被一并升到 16px。
  for (const [label, tag] of [
    ['跨行来源标题', bodyTagBefore('p', "t('grammar.detail.crossLineSource')")],
    [
      '语法说明关联结构',
      bodyTagBefore('p', "t('grammar.detail.relatedStructureLabel', { surface: phraseSurface(note.scope.phraseId) })")
    ],
    ['短语角色', bodyTagBefore('span', '{{ grammarRoleText(phrase.phrase.role) }}')],
    ['关系端点', bodyTagBefore('p', '{{ relation.fromSurface }}')]
  ]) {
    assert.doesNotMatch(tag, /text-\[16px\]/, `${label}不得升到阅读正文`);
  }
  assert.equal(zhCN.grammar.detail.glossLabel, '释义：{gloss}');
  assert.equal(zhCN.grammar.detail.alternativesLabel, '其他可能：{items}');
  assert.equal(zhCN.grammar.detail.uncertaintyAlternativesLabel, '替代理解：{items}');
  assert.equal(zhCN.grammar.detail.crossLineSource, '跨行来源');
  assert.equal(zhCN.grammar.detail.relatedStructureLabel, '关联结构：{surface}');
  assert.ok(
    en.grammar.detail.glossLabel &&
      en.grammar.detail.alternativesLabel &&
      en.grammar.detail.uncertaintyAlternativesLabel &&
      en.grammar.detail.crossLineSource &&
      en.grammar.detail.relatedStructureLabel
  );
  assert.doesNotMatch(
    sourceLineTemplate,
    /font-medium|mt-1 flex min-h-5/,
    '当前句不得动态改变字重或通过更高状态格抬高行高'
  );
  assert.match(detailSource, /'play-line': \[lineId: string\]/, '详情必须向上声明行级试听事件');
  assert.match(
    sourceLineTemplate,
    /:class="linePlaybackEnabled \? 'cursor-pointer' : ''"/,
    '原文行只在可试听时才显示手型'
  );
  assert.match(sourceLineTemplate, /:role="linePlaybackEnabled \? 'button' : undefined"/);
  assert.match(sourceLineTemplate, /:tabindex="linePlaybackEnabled \? 0 : undefined"/);
  assert.match(sourceLineTemplate, /@click="playSourceLine\(line\.lineId, \$event\)"/);
  assert.match(sourceLineTemplate, /@keydown\.enter\.prevent="playSourceLine\(line\.lineId\)"/);
  assert.match(sourceLineTemplate, /@keydown\.space\.prevent="playSourceLine\(line\.lineId\)"/);
  assert.match(
    detailSource,
    /selection\.isCollapsed[\s\S]*?target\.contains\(selection\.anchorNode\)/,
    '拖选文本不得误触原文行试听'
  );
  assert.match(detailSource, /pendingLineId: string \| null/, '行级 pending 必须能钉住被点击的行');
  assert.match(
    detailSource,
    /if \(pendingLineId && sourceLinesByTime\.value\.some\(\(line\) => line\.lineId === pendingLineId\)\)/,
    'pending 时优先显示被点击的行，而不是块首行'
  );
  assert.match(
    detailSource,
    /linePlaybackEnabled = computed\(\(\) => !props\.previewDisabled\)/,
    '无效区间不得获得行级试听'
  );
  assert.doesNotMatch(
    detailSource,
    /aria-expanded|detailsExpanded|metadataExpanded|v-show|展开语法|收起语法|popover|line-clamp|truncate|max-h-/,
    '详情不得复用 disclosure/内层裁切模型'
  );
  assert.equal((detailTemplate.match(/overflow-y-auto/g) ?? []).length, 1, '详情只允许一个外层纵向滚动正文');
  assert.match(
    detailTemplate,
    /class="[^"]*min-w-0[^"]*max-w-full[^"]*whitespace-pre-wrap[^"]*\[overflow-wrap:anywhere\]"/
  );
  assert.match(detailTemplate, /\[overflow-wrap:anywhere\]/);
  assert.equal(
    (detailTemplate.match(/\[overflow-wrap:anywhere\]/g) ?? []).length >= 8,
    true,
    '原文、meaning、解释、替代理解与关系都必须显式允许任意断行'
  );
  assert.match(sidecarSource, /\.grammar-sidecar-panel\s*\{[\s\S]*?container-type:\s*inline-size/);
  assert.match(
    sidecarSource,
    /@play-line="playBlockLine\(selectedBlock\.block\.blockId, \$event\)"/,
    '详情行级试听必须接回 sidecar 的块级预览所有权'
  );
  assert.match(sidecarSource, /:pending-line-id="lastPreviewedLineId"/, '行级 pending 必须下发到详情');
  assert.match(sidecarSource, /const lastPreviewedLineId = ref<string \| null>\(null\)/);
  assert.match(sidecarSource, /lastPreviewedLineId\.value === lineId/, '再次点击正在试听的同一行必须停止');
  assert.match(
    sidecarSource,
    /if \(sameOwnedPreview\) \{\s*stopOwnedPreview\(\);\s*\}/,
    '同段另一行必须先停掉同 key 的试听，才能从新行重新起播'
  );
  assert.match(
    sidecarSource,
    /getGrammarLinePreviewRange\(block\.block, block\.sourceLines, lineId, props\.displayLines\)/
  );
  assert.match(detailSource, /\.grammar-reading-grid\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(detailSource, /@container \(min-width: 640px\)/);
  assert.match(
    detailSource,
    /grid-template-columns:\s*minmax\(0, 1\.1fr\) minmax\(0, 0\.9fr\)/,
    '宽容器中原文与整段意思必须并排且轨道可收缩'
  );
  assert.match(detailSource, /heading\.value\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(detailSource, /scrollBody\.value\.scrollTop = 0/);
  assert.ok(
    detailTemplate.indexOf('返回段落') < detailTemplate.indexOf('{{ title }}'),
    '返回控件在 DOM 顺序中先于标题'
  );
  assert.doesNotMatch(detailSource, /\bconfidence\b/, '详情不得泄漏置信度');
  assert.doesNotMatch(detailSource, /#[0-9a-fA-F]{3,8}\b/, '颜色必须走 --ok-* token');
  assert.doesNotMatch(detailTemplate, /border-l-[2-9]/, '详情不得用彩色侧边条代替分组');
});

test('详情固定层级：品牌标题/类型、主文 surface、解释 secondary，不使用大块品牌面', () => {
  const detailSource = readRendererSource('components', 'GrammarBlockDetailPanel.vue');
  const [detailTemplate] = detailSource.split('<script setup');

  function openingTagBefore(tagName, needle) {
    const needleAt = detailTemplate.indexOf(needle);
    assert.ok(needleAt >= 0, `缺少模板片段：${needle}`);
    const tagAt = detailTemplate.lastIndexOf(`<${tagName}`, needleAt);
    const tagEnd = detailTemplate.indexOf('>', tagAt);
    assert.ok(tagAt >= 0 && tagEnd > tagAt);
    return detailTemplate.slice(tagAt, tagEnd + 1);
  }

  for (const headingId of [
    'grammar-source-heading',
    'grammar-meaning-heading',
    'grammar-structure-heading',
    'grammar-notes-heading',
    'grammar-context-heading'
  ]) {
    assert.match(
      openingTagBefore('h3', `id="${headingId}"`),
      /text-\[var\(--ok-brand-text\)\]/,
      `${headingId} 必须使用品牌文本色`
    );
  }

  const phraseKindTag = openingTagBefore('span', '{{ grammarPhraseKindLabel(phrase.phrase.kind) }}');
  assert.match(phraseKindTag, /bg-\[var\(--ok-brand-subtle\)\]/);
  assert.match(phraseKindTag, /text-\[var\(--ok-brand-text\)\]/);
  assert.match(phraseKindTag, /rounded-md/);
  assert.equal(
    (detailTemplate.match(/bg-\[var\(--ok-brand-subtle\)\]/g) ?? []).length,
    1,
    '品牌洗层只允许用于紧凑 phrase-kind chip'
  );
  assert.doesNotMatch(
    detailTemplate,
    /<(?:section|div)[^>]*bg-\[var\(--ok-brand-subtle\)\]/,
    '详情阅读区/分组不得出现大块品牌色表面'
  );
  const phraseSurfaceTag = openingTagBefore('p', 'phraseIsActive(phrase)');
  assert.match(phraseSurfaceTag, /text-\[var\(--ok-text-primary\)\]/, '短语本体保持主文层级');
  assert.match(phraseSurfaceTag, /text-\[var\(--ok-brand-text\)\]/, '活动短语仍保留品牌状态线索');

  for (const bodyNeedle of ['{{ phrase.phrase.explanation }}', '{{ note.explanation }}', '{{ uncertainty.message }}']) {
    const bodyTag = openingTagBefore('p', bodyNeedle);
    assert.match(bodyTag, /text-\[var\(--ok-text-secondary\)\]/, `${bodyNeedle} 必须降为 secondary`);
    assert.doesNotMatch(bodyTag, /text-\[var\(--ok-text-primary\)\]/, `${bodyNeedle} 不得与主文同色`);
  }

  assert.match(
    openingTagBefore('p', '{{ block.block.meaning }}'),
    /text-\[var\(--ok-text-secondary\)\]/,
    '整段意思正文是解释层级'
  );
});

test('头部状态使用固定槽位：当前段/试听之间切换不得改变标题区域高度', () => {
  const detailSource = readRendererSource('components', 'GrammarBlockDetailPanel.vue');
  const [detailTemplate] = detailSource.split('<script setup');

  assert.doesNotMatch(detailSource, /hasStatusCues/);
  assert.match(
    detailTemplate,
    /w-\[76px\] shrink-0[\s\S]*?justify-end[\s\S]*?aria-live="polite"/,
    '动态状态必须放在固定宽高槽位'
  );
  const titleBlockAt = detailTemplate.indexOf('class="min-w-[min(160px,100%)] flex-1"');
  const statusRailAt = detailTemplate.indexOf('aria-live="polite"');
  assert.ok(titleBlockAt >= 0 && statusRailAt > titleBlockAt, '状态槽应位于标题块之后、听本段动作区');
  assert.match(
    detailTemplate,
    /h-8 w-\[88px\] shrink-0[\s\S]*?justify-center/,
    '听本段按钮必须固定宽度，避免“听本段/停止试听”切换推动状态槽'
  );
  assert.match(detailTemplate, /id="grammar-source-heading"[\s\S]*?grid-cols-\[minmax\(0,1fr\)_56px\]/);
});

test('块试听逐行同步：shadowPlaybackTime 驱动右侧当前句与 phrase，同一行解析器贯穿接线', () => {
  const detailSource = readRendererSource('components', 'GrammarBlockDetailPanel.vue');
  const panelSource = readRendererSource('components', 'GrammarSidecarPanel.vue');
  const overlaySource = readRendererSource('components', 'NowPlayingOverlay.vue');
  const appSource = readRendererSource('App.vue');
  const [detailTemplate] = detailSource.split('<script setup');

  assert.match(detailSource, /import \{ findLineIndexAtOrBefore \} from '\.\.\/utils\/lyricLines\.js'/);
  assert.match(detailSource, /shadowPlaybackTime: number \| null/);
  assert.match(
    detailSource,
    /const previewTime = props\.isPreviewing \? props\.shadowPlaybackTime : props\.pinnedPreviewLineTime/,
    '预览当前行必须由播放时间或清理后的钉住行驱动'
  );
  assert.match(
    detailSource,
    /findLineIndexAtOrBefore\(sourceLinesByTime\.value, previewTime\)/,
    '预览当前行必须由共享行解析器按播放时间计算'
  );
  assert.match(detailSource, /if \(props\.isPreviewPending\) \{[\s\S]*?sourceLinesByTime\.value\[0\]/);
  assert.match(detailSource, /currentLineId = computed/);
  assert.match(detailTemplate, /:aria-current="currentLineId === line\.lineId \? 'true' : undefined"/);
  assert.match(detailTemplate, /v-if="currentLineId === line\.lineId"/);
  assert.match(detailTemplate, /phraseIsActive\(phrase\)/);
  assert.match(detailSource, /phrase\.phrase\.sourceSegments\.some/);
  assert.equal(
    (detailSource.match(/phrase\.sourceSegments/g) ?? []).length,
    (detailSource.match(/phrase\.phrase\.sourceSegments/g) ?? []).length,
    '所有 sourceSegments 访问都必须经 phrase.phrase，不能读取 presentation 直挂字段'
  );

  assert.match(panelSource, /shadowPlaybackTime: number \| null/);
  assert.match(panelSource, /:shadow-playback-time="shadowPlaybackTime"/);
  assert.match(panelSource, /:pinned-preview-line-time="previewPinnedLineTime"/);
  assert.match(overlaySource, /shadowPlaybackTime: number \| null/);
  assert.match(overlaySource, /:shadow-playback-time="shadowPlaybackTime"/);
  assert.match(overlaySource, /:pinned-preview-line-time="tokenizationPinnedLineTime"/);
  assert.match(appSource, /shadowPlaybackTime: shadow\.shadowPlaybackTime/);
  assert.match(appSource, /const grammarShadowPlaybackTime = computed\(/);
  assert.match(appSource, /:shadow-playback-time="grammarShadowPlaybackTime"/);
  assert.match(appSource, /const tokenizationPinnedLineTime = tokenizationSync\.metadataPinnedTokenLineTime/);
  assert.match(appSource, /:tokenization-pinned-line-time="tokenizationPinnedLineTime"/);
  assert.doesNotMatch(appSource, /:tokenization-pinned-line-time="tokenizationSync\.metadataPinnedTokenLineTime"/);
});

test('静态自动跟随：仅全部 active 块离屏时最小滚动，1500ms 手动窗内等待', () => {
  const listSource = readRendererSource('components', 'GrammarBlockListPanel.vue');
  assert.match(listSource, /const MANUAL_SCROLL_WINDOW_MS = 1500/);
  assert.match(listSource, /const ALIGN_ATTEMPT_DELAYS_MS = \[0, 140, 380\]/);
  assert.match(listSource, /cancelSmoothScroll/);
  assert.match(listSource, /smoothScrollTo/);
  assert.doesNotMatch(listSource, /scrollIntoView/, '不得使用 scrollIntoView 牵动祖先容器');
  assert.match(listSource, /rect\.bottom > containerRect\.top && rect\.top < containerRect\.bottom/);
  assert.match(listSource, /activeElements\.some\(/, '任一 active 块可见时不滚动');
  assert.match(listSource, /const firstActiveElement = activeElements\[0\]/);
  assert.match(listSource, /nearestBlockScrollTop/, '使用 nearest/minimal 几何而非居中');
  assert.match(listSource, /prefers-reduced-motion: reduce/, 'reduced-motion 下不得强行播放平滑滚动');
  assert.match(listSource, /container\.scrollTop = Math\.min/, 'reduced-motion 应直接最小定位');
  assert.match(listSource, /const fits = blockRect\.height <= containerRect\.height - inset \* 2/);
  assert.match(listSource, /blockRect\.bottom - containerRect\.bottom/, '短块可在不居中的前提下完整带入视口');
  assert.match(listSource, /@wheel\.passive="markManualScrollIntent"/);
  assert.match(listSource, /@pointerdown="markManualScrollIntent"/);
  assert.match(listSource, /@touchstart\.passive="markManualScrollIntent"/);
  assert.match(listSource, /Date\.now\(\) >= manualScrollUntil/, '程序化 scroll 不得续期自身');
  assert.match(listSource, /if \(!props\.followEnabled \|\| props\.activeBlockIds\.length === 0\)/);

  const watchStart = listSource.indexOf('watch(\n  () => props.activeBlockIds.join');
  assert.ok(watchStart >= 0);
  const watchEnd = listSource.indexOf('{ immediate: true }', watchStart);
  assert.ok(watchEnd > watchStart);
  assert.doesNotMatch(
    listSource.slice(watchStart, watchEnd),
    /clearManualScrollIntent/,
    '播放变化不得清除手动滚动窗口'
  );
});

test('详情自动跟随与切回对齐：播放跨块或切回详情时同步当前播放段，手动打开才抢焦点', () => {
  const panelSource = readRendererSource('components', 'GrammarSidecarPanel.vue');
  const detailSource = readRendererSource('components', 'GrammarBlockDetailPanel.vue');
  const [detailTemplate] = detailSource.split('<script setup');

  assert.match(panelSource, /resolvePlaybackFollowedBlockId/);
  assert.match(
    panelSource,
    /function syncDetailToActivePlaybackBlock\(\)[\s\S]*?view\.value !== 'detail'[\s\S]*?resolvePlaybackFollowedBlockId\(/,
    '自动切换只能在 detail 内对齐到当前 active 块'
  );
  assert.match(
    panelSource,
    /watch\(\s*\(\) => activeSectionBlockIds\.value\.join\('\\0'\),[\s\S]*?syncDetailToActivePlaybackBlock\(\)/,
    '播放进度跨段时自动对齐'
  );
  assert.match(
    panelSource,
    /if \(pendingRestorePlaybackSync\.value && sections\.value\.length > 0\)[\s\S]*?syncDetailToActivePlaybackBlock\(\)/,
    '重新挂载恢复到 detail 时立即对齐当前播放段'
  );
  assert.match(
    panelSource,
    /watch\(\s*\(\) => sections\.value\.length,[\s\S]*?pendingRestorePlaybackSync\.value[\s\S]*?syncDetailToActivePlaybackBlock\(\)/,
    '分析数据异步到达时补齐对齐'
  );
  assert.match(panelSource, /focusDetailHeadingOnMount\.value = true/, '手动打开详情时抢焦点');
  assert.match(
    panelSource,
    /focusDetailHeadingOnMount\.value = false;[\s\S]*?selectedBlockId\.value = targetBlockId/,
    '自动跨块时不得抢走键盘焦点'
  );
  assert.match(panelSource, /:focus-on-mount="focusDetailHeadingOnMount"/);
  assert.match(detailSource, /focusOnMount: boolean/);
  assert.match(
    detailSource,
    /if \(props\.focusOnMount\) \{\s*heading\.value\?\.focus\(\{ preventScroll: true \}\);\s*\}/,
    '自动切换仍回正文顶部，但只在手动打开时聚焦标题'
  );
  assert.match(
    detailTemplate,
    /class="min-w-\[min\(160px,100%\)\] flex-1" aria-live="polite"/,
    '标题块保留可收缩下限，共享提示换行时不得与动作区重叠'
  );
});

test('详情顶部间距收紧与上/下一段快捷切换契约', () => {
  const overlaySource = readRendererSource('components', 'NowPlayingOverlay.vue');
  const panelSource = readRendererSource('components', 'GrammarSidecarPanel.vue');
  const detailSource = readRendererSource('components', 'GrammarBlockDetailPanel.vue');

  assert.match(
    overlaySource,
    /:class="rightTab === 'grammar' \? 'flex flex-col' : rightTab === 'metadata' \? 'px-4 py-2' : 'p-4'"/,
    '段落解析与元信息页签不再叠加外层 p-4 留白'
  );
  assert.match(detailSource, /min-h-\[48px\][\s\S]*?px-4 py-2/, '详情头部收紧高度与上下内边距');
  assert.match(detailSource, /previous: \[\];\s*next: \[\];/);
  assert.match(detailSource, /:disabled="!hasPrevious"/);
  assert.match(detailSource, /:disabled="!hasNext"/);
  assert.match(detailSource, /watch\(\s*\(\) => props\.block\.block\.blockId,[\s\S]*?scrollBody\.value\.scrollTop = 0/);

  assert.doesNotMatch(panelSource, /:key="selectedBlock\.block\.blockId"/, '上/下一段切换不得重建组件丢焦点');
  assert.match(panelSource, /@previous="navigateSelectedBlock\(-1\)"/);
  assert.match(panelSource, /@next="navigateSelectedBlock\(1\)"/);
  assert.match(
    panelSource,
    /function navigateSelectedBlock\(delta: -1 \| 1\)[\s\S]*?stopOwnedPreview\(\)[\s\S]*?selectedBlockId\.value = target\.block\.block\.blockId/
  );
});

test('导航与 preview ownership：总览保持挂载，返回/重置/卸载均停止本面板试听', () => {
  const panelSource = readRendererSource('components', 'GrammarSidecarPanel.vue');
  assert.match(panelSource, /const GRAMMAR_BLOCK_PREVIEW_PREFIX = 'grammar-block:'/);
  assert.match(panelSource, /const GRAMMAR_PREVIEW_PROBE_TIMEOUT_MS = 5_000/);
  assert.match(panelSource, /const pendingPreviewKey = ref<string \| null>\(null\)/);
  assert.match(panelSource, /shadowPendingKey: string/);
  assert.match(panelSource, /if \(props\.shadowPendingKey\) \{/, '公开 pending 必须优先于本地陈旧 key');
  assert.match(panelSource, /pendingPreviewKey\.value\?\.startsWith\(GRAMMAR_BLOCK_PREVIEW_PREFIX\)/);
  assert.match(
    panelSource,
    /\[\(\) => props\.shadowPendingKey, \(\) => props\.shadowActiveKey, \(\) => props\.isShadowPlaying\]/,
    '失败或提交必须从公开 pending/committed 状态收敛本地所有权'
  );

  const toggleStart = panelSource.indexOf('function toggleBlockPreview(');
  const watchStart = panelSource.indexOf('watch(', toggleStart);
  assert.ok(toggleStart >= 0 && watchStart > toggleStart);
  const toggleSource = panelSource.slice(toggleStart, watchStart);
  const markRequestAt = toggleSource.indexOf('pendingPreviewKey.value = key');
  const playRequestAt = toggleSource.indexOf('props.playSingleLine');
  assert.ok(markRequestAt >= 0 && playRequestAt > markRequestAt, '登记在途所有权必须早于影子起播');
  assert.match(
    panelSource,
    /getGrammarBlockPreviewRange\(\s*selectedBlock\.value\.block,\s*\{\s*sourceLines: selectedBlock\.value\.sourceLines,\s*displayLines: props\.displayLines/,
    '详情页可用性判定必须与试听同一份终点口径'
  );
  assert.match(
    toggleSource,
    /getGrammarBlockPreviewRange\(block\.block, \{\s*sourceLines: block\.sourceLines,\s*displayLines: props\.displayLines/
  );
  assert.match(toggleSource, /pendingPreviewKey\.value === key \|\| props\.shadowPendingKey === key/);
  assert.match(toggleSource, /samePendingPreview \|\| sameActivePreview/);

  const stopStart = panelSource.indexOf('function stopOwnedPreview()');
  const toggleFunctionStart = panelSource.indexOf('function toggleBlockPreview(');
  const stopSource = panelSource.slice(stopStart, toggleFunctionStart);
  assert.match(stopSource, /clearPendingPreviewOwnership\(\)/);
  assert.match(stopSource, /props\.stopShadowReading\(\)/);
  assert.match(
    panelSource,
    /if \(stillOurs\) \{[\s\S]*props\.stopShadowReading\(\)/,
    '停滞的 metadata probe 必须有界取消且主播放不受影响'
  );
  assert.match(panelSource, /watch\(analysisIdentity, applyIdentityView\)/);
  assert.match(panelSource, /readGrammarPanelView\(identity\)/, '身份变化必须按快照恢复（同分析保留详情）');
  assert.match(
    panelSource,
    /writeGrammarPanelView\(identity, view\.value, selectedBlockId\.value\)/,
    '浏览位置变化必须写入快照'
  );
  assert.doesNotMatch(
    panelSource,
    /watch\(analysisIdentity, resetToOverview\)/,
    '页签卸载 / 重新打开不得无条件回到一级列表'
  );
  assert.match(panelSource, /watch\(analysis, \(nextAnalysis, previousAnalysis\)[\s\S]*resetToOverview\(\)/);
  assert.match(panelSource, /watch\(panelState, \(nextState\)[\s\S]*nextState !== 'ready'[\s\S]*resetToOverview\(\)/);
  assert.match(
    panelSource,
    /function returnToOverview\(\) \{[\s\S]*stopOwnedPreview\(\);[\s\S]*view\.value = 'overview';[\s\S]*focusBlock\(returnBlockId\)/,
    '返回必须先停止试听，再切回仍挂载的总览并恢复焦点'
  );
  assert.match(
    panelSource,
    /function resetToOverview\(\) \{[\s\S]*stopOwnedPreview\(\);[\s\S]*selectedBlockId\.value = null/,
    '歌曲/分析/状态变化必须回到 overview 并清空选择'
  );
  assert.doesNotMatch(panelSource, /analysisRevision|detailsExpanded|\bGrammarBlockSection\b/);
  assert.doesNotMatch(
    panelSource,
    /watch\(\s*\(\) => presentation\.value\?\.activeBlockIds/,
    '播放 active 变化不得驱动详情导航状态'
  );
  assert.match(panelSource, /onBeforeUnmount\(stopOwnedPreview\)/);
});

test('grammarTabGuard：sidecar 重取在途（result 暂为 null）时保持段落解析页签', async () => {
  const analysis = analysisFixture();
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  globalThis.fetch = async () => {
    await gate;
    return new Response(
      JSON.stringify({
        status: 'ready',
        contentHash: analysis.source.contentHash,
        alignment: 'full',
        matchedLineCount: 3,
        totalLineCount: 3,
        unmatchedLineCount: 0,
        analysis
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const songId = ref('song/gate');
  const scope = effectScope();
  const sidecar = scope.run(() => useGrammarSidecar({ songId }));

  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(sidecar.result.value, null);
  assert.equal(sidecar.isLoading.value, true);
  assert.equal(
    shouldResetGrammarTab({
      result: sidecar.result.value,
      isLoading: sidecar.isLoading.value,
      error: sidecar.error.value
    }),
    false
  );

  release();
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline && sidecar.result.value?.status !== 'ready') {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(sidecar.result.value?.status, 'ready');
  scope.stop();
});

test('App composable ordering：grammar sidecar 常驻本地音频，打开面板时静默重验外部 JSON', () => {
  const appSource = readRendererSource('App.vue');
  const grammarStart = appSource.indexOf('const grammarSidecar = useGrammarSidecar({');
  const grammarEnd = appSource.indexOf('});', grammarStart);
  const grammarCall = appSource.slice(grammarStart, grammarEnd);
  assert.ok(grammarStart >= 0);
  assert.match(grammarCall, /disabled:\s*computed\(\(\) => currentMediaIsVideo\.value\)/);
  assert.match(appSource, /panels\.isNowPlayingOpen\.value[\s\S]{0,120}grammarSidecar\.refresh\(\)/);
});

test('refresh 在保留现有结果的同时绕过缓存重验，disabled 时仍立即清空', async () => {
  const requests = [];
  let currentStatus = 'ready';
  globalThis.fetch = async (input) => {
    requests.push(String(input));
    const body =
      currentStatus === 'ready'
        ? {
            status: 'ready',
            contentHash: analysisFixture().source.contentHash,
            alignment: 'full',
            matchedLineCount: 3,
            totalLineCount: 3,
            unmatchedLineCount: 0,
            analysis: analysisFixture()
          }
        : { status: 'missing', contentHash: analysisFixture().source.contentHash };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const songId = ref('song/a');
  const isVideo = ref(false);
  const scope = effectScope();
  const sidecar = scope.run(() =>
    useGrammarSidecar({
      songId,
      disabled: computed(() => isVideo.value)
    })
  );
  const waitForStatus = async (status) => {
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline) {
      if (sidecar.result.value?.status === status) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail(`等待语法分析状态 ${status} 超时`);
  };

  await waitForStatus('ready');
  currentStatus = 'missing';
  const requestsBeforeRefresh = requests.length;
  const refreshPromise = sidecar.refresh();
  assert.equal(sidecar.result.value?.status, 'ready', '静默重验在途时不得清空已有结果');
  assert.equal(sidecar.isLoading.value, false, '静默重验不得闪出 loading 态');
  await refreshPromise;
  assert.ok(requests.length > requestsBeforeRefresh, 'refresh 必须向后端重新校验外部文件');
  assert.equal(sidecar.result.value?.status, 'missing');

  isVideo.value = true;
  assert.equal(sidecar.result.value, null, '切到视频后立即清空结果');
  scope.stop();
});

test('progress segment markers：过滤界外点、相同起点去重与 6px 吸附命中', () => {
  const analysis = analysisFixture({
    lines: [
      line('l_0', 0, 0, '前奏句'),
      line('l_1', 1, 10000, '第一句'),
      line('l_2', 2, 25000, '第二句'),
      line('l_3', 3, 25000, '重叠第二句'),
      line('l_4', 4, 60000, '超出时长句')
    ],
    blocks: [
      block('b_intro', ['l_0'], 0, 5000, '前奏'),
      block('b_one', ['l_1'], 10000, 20000, '第一段'),
      block('b_two', ['l_2'], 25000, 40000, '第二段'),
      block('b_overlap', ['l_3'], 25000, 35000, '重叠段'),
      block('b_out', ['l_4'], 60000, 65000, '界外段')
    ],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  const ready = {
    status: 'ready',
    contentHash: analysis.source.contentHash,
    alignment: 'full',
    matchedLineCount: 5,
    totalLineCount: 5,
    unmatchedLineCount: 0,
    analysis
  };
  const sampleDisplay = [
    { time: 0, rawText: '前奏句', endTime: null },
    { time: 10, rawText: '第一句', endTime: null },
    { time: 25, rawText: '第二句', endTime: null },
    { time: 25, rawText: '重叠第二句', endTime: null },
    { time: 60, rawText: '超出时长句', endTime: null }
  ];

  assert.deepEqual(buildProgressSegmentMarkers(null, sampleDisplay), []);
  assert.deepEqual(buildProgressSegmentMarkers({ status: 'missing', contentHash: 'x' }, sampleDisplay), []);

  const markers = buildProgressSegmentMarkers(ready, sampleDisplay);
  assert.deepEqual(
    markers.map((item) => [item.ordinal, item.blockId, item.startSec]),
    [
      [1, 'b_intro', 0],
      [2, 'b_one', 10],
      [3, 'b_two', 25],
      [4, 'b_overlap', 25],
      [5, 'b_out', 60]
    ]
  );

  const visible = resolveVisibleProgressMarkers(markers, 50);
  assert.deepEqual(
    visible.map((item) => [item.ordinal, item.startSec, item.percent]),
    [
      [2, 10, 20],
      [3, 25, 50]
    ],
    '0 秒与 >= duration 的点跳过，相同起点的第 3/4 段只保留靠前的第 3 段'
  );
  assert.deepEqual(resolveVisibleProgressMarkers(markers, 0), []);

  assert.equal(findProgressSegmentAtTime(markers, 15)?.ordinal, 2);
  assert.equal(findProgressSegmentAtTime(markers, 25)?.ordinal, 3, '重叠段取靠前段号');
  assert.equal(findProgressSegmentAtTime(markers, 48), null, '未覆盖间奏返回 null');

  // trackWidth = 1000px: 第 2 段在 200px，第 3 段在 500px
  assert.equal(findNearestProgressMarkerWithinPx(visible, 205, 1000, 6)?.ordinal, 2);
  assert.equal(findNearestProgressMarkerWithinPx(visible, 207, 1000, 6), null);
  assert.equal(findNearestProgressMarkerWithinPx(visible, 496, 1000, 6)?.ordinal, 3);
});

test('song switching isolation / corpus revision：切歌不串分析，换库后缓存作废并重取', async () => {
  const rows = new Map([
    ['song/a', 'A 的分析'],
    ['song/b', 'B 的分析']
  ]);
  const requests = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    assert.match(url, /\/api\/lyric-grammar\?songId=/);
    const songId = new URL(url).searchParams.get('songId');
    requests.push(songId);
    const analysis = analysisFixture({
      blocks: [block('b_cache', ['l_line_one'], 1000, 2000, rows.get(songId))],
      phrases: [],
      relations: [],
      grammarNotes: [],
      uncertainties: []
    });
    return new Response(
      JSON.stringify({
        status: 'ready',
        contentHash: analysis.source.contentHash,
        alignment: 'full',
        matchedLineCount: 3,
        totalLineCount: 3,
        unmatchedLineCount: 0,
        analysis
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  {
    const next = getCorpusRevision() + 1;
    applyLibraryUpdatedPayload({ revision: next, tokenRevision: next, reason: 'rebuild', impact: 'catalog' });
  }
  const songId = ref('song/a');
  const scope = effectScope();
  const sidecar = scope.run(() => useGrammarSidecar({ songId }));
  const waitForMeaning = async (meaning) => {
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline) {
      if (sidecar.result.value?.status === 'ready' && sidecar.result.value.analysis.meaningUnits[0]?.text === meaning) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail(`等待语法分析「${meaning}」超时`);
  };

  await waitForMeaning('A 的分析');
  assert.equal(requests.at(-1), 'song/a');

  songId.value = 'song/b';
  assert.equal(sidecar.result.value, null, '切歌后旧分析必须立刻清屏');
  await waitForMeaning('B 的分析');
  assert.equal(requests.at(-1), 'song/b');

  const requestsBeforeCacheHit = requests.length;
  songId.value = 'song/a';
  await waitForMeaning('A 的分析');
  assert.equal(requests.length, requestsBeforeCacheHit, '同曲库同 songId 应命中缓存');

  rows.set('song/a', 'A 的新库分析');
  {
    const next = getCorpusRevision() + 1;
    applyLibraryUpdatedPayload({ revision: next, tokenRevision: next, reason: 'rebuild', impact: 'catalog' });
  }
  await waitForMeaning('A 的新库分析');
  assert.ok(requests.length > requestsBeforeCacheHit, '曲库版本前进后旧缓存不得复用');
  scope.stop();
});

test('跨曲切换停留在详情态时优先对齐目标曲目当前播放段，而非硬编码回第 1 段', () => {
  const panelSource = readRendererSource('components', 'GrammarSidecarPanel.vue');
  assert.match(
    panelSource,
    /function resolveDetailEntryBlockId\(\): string \| null \{[\s\S]*?resolvePlaybackFollowedBlockId\(activeSectionBlockIds\.value, null, sectionIds\) \?\? sectionIds\[0\]/,
    '详情态入口块计算应先按当前播放句匹配 active 段，无匹配时才回落第 1 段'
  );
  assert.match(
    panelSource,
    /function applyIdentityView\([\s\S]*?pendingRestorePlaybackSync\.value = sections\.value\.length === 0;[\s\S]*?const targetBlockId = resolveDetailEntryBlockId\(\)/,
    '身份切换（切歌）进入详情态时应调用 resolveDetailEntryBlockId 并保留异步 sections 到达后的补齐标记'
  );
  assert.match(
    panelSource,
    /watch\(analysis, \(nextAnalysis, previousAnalysis\) => \{[\s\S]*?const targetBlockId = resolveDetailEntryBlockId\(\);[\s\S]*?selectedBlockId\.value = targetBlockId;/,
    'analysis 切换且停留在详情态时应直接对齐当前播放段'
  );
});
