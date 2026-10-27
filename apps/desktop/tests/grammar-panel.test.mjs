/**
 * 歌词语法学习面板的纯投影回归。
 *
 * 不读真实曲库、不启动 Electron：analysis 是已通过 reader 校验后的形状，
 * display lines 是播放侧已有展示行。本测试只钉 renderer 的映射与安全降级。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computed, effectScope, ref } from 'vue';

import {
  buildGrammarPanelPresentation,
  buildSurfaceSegments,
  isGrammarPanelEntryVisible,
  mapDisplayLinesToGrammarLines,
  presentGrammarLabel,
  resolveActiveGrammarLineId,
  resolveGrammarPanelState,
  shouldResetGrammarTab
} from '../src/renderer/utils/grammarPanel.ts';
import { useGrammarSidecar } from '../src/renderer/composables/useGrammarSidecar.ts';
import { applyCorpusRevision, getCorpusRevision } from '../src/renderer/composables/useLibraryRevision.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');

function line(lineId, sourceOrder, timeMs, text) {
  return {
    lineId,
    sourceOrder,
    timeMs,
    text,
    fingerprint: `sha256:${'0'.repeat(64)}`,
    role: 'text',
    language: 'ja'
  };
}

function analysisFixture(overrides = {}) {
  const lines = [
    line('l_line_one', 0, 1000, '君を想う'),
    line('l_line_two', 1, 2000, '夜を越えて'),
    line('l_line_three', 2, 3000, '朝を待つ')
  ];
  return {
    schema: 'sakurauta.lyrics-grammar-analysis',
    schemaVersion: 1,
    source: {
      lrcFile: 'song.lrc',
      songId: 'song/a',
      sourceLanguages: ['ja'],
      lineCount: 3,
      lrcProjectionHash: `sha256:${'1'.repeat(64)}`
    },
    lines,
    blocks: [
      {
        blockId: 'b_late',
        lineIds: ['l_line_two', 'l_line_three'],
        startTimeMs: 2000,
        endTimeMs: 3000,
        meaning: '越过夜晚等待早晨',
        labels: [{ namespace: 'discourse', key: 'memory' }],
        confidence: 0.8
      },
      {
        blockId: 'b_first',
        lineIds: ['l_line_one', 'l_line_two'],
        startTimeMs: 1000,
        endTimeMs: 2000,
        meaning: '思念与跨越',
        labels: [],
        confidence: 0.9
      }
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
  };
}

const displayLines = [
  { time: 1, rawText: '君を想う', endTime: null },
  { time: 2, rawText: '夜を越えて', endTime: null },
  { time: 3, rawText: '朝を待つ', endTime: null }
];

test('ready mapping：block 按 startTimeMs + 文档顺序，phrase 按首个 source order', () => {
  const presentation = buildGrammarPanelPresentation(analysisFixture(), displayLines, -1);

  assert.deepEqual(
    presentation.blocks.map((block) => block.block.blockId),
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
  assert.equal(presentation.relations[0].fromSurface, '君を');
  assert.equal(presentation.relations[0].toSurface, '夜を越えて朝を');
});

test('overlapping blocks：同一播放行同时高亮所有包含它的 block 和 phrase', () => {
  const analysis = analysisFixture({
    blocks: [
      {
        blockId: 'b_one',
        lineIds: ['l_line_one', 'l_line_two'],
        startTimeMs: 1000,
        endTimeMs: 2000,
        meaning: '第一块',
        labels: [],
        confidence: 0.9
      },
      {
        blockId: 'b_two',
        lineIds: ['l_line_two', 'l_line_three'],
        startTimeMs: 2000,
        endTimeMs: 3000,
        meaning: '第二块',
        labels: [],
        confidence: 0.9
      }
    ],
    phrases: [
      {
        phraseId: 'p_one',
        blockIds: ['b_one'],
        kind: 'phrase',
        sourceSegments: [{ lineId: 'l_line_two', start: 0, end: 2, text: '夜を' }],
        surface: '夜を',
        role: '宾语',
        labels: [],
        explanation: '第一块短语',
        confidence: 0.8
      },
      {
        phraseId: 'p_two',
        blockIds: ['b_two'],
        kind: 'phrase',
        sourceSegments: [{ lineId: 'l_line_two', start: 0, end: 2, text: '夜を' }],
        surface: '夜を',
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
  assert.ok(presentation.blocks.every((block) => block.active));
  assert.ok(presentation.blocks.every((block) => block.phrases.every((phrase) => phrase.active)));
});

test('cross-line phrase spans：保留多行来源并把当前 segment 定位到整条短语', () => {
  const analysis = analysisFixture({
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  const presentation = buildGrammarPanelPresentation(analysis, displayLines, 2);
  const phrase = presentation.blocks[1].phrases[0];

  assert.equal(presentation.activeLineIds[0], 'l_line_three');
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

test('unknown labels：原样展示，不抛错；常见标签有小幅中文映射', () => {
  assert.deepEqual(presentGrammarLabel({ namespace: 'vendor', key: 'mystery-tag' }), {
    raw: 'vendor:mystery-tag',
    text: 'vendor:mystery-tag'
  });
  assert.deepEqual(presentGrammarLabel({ namespace: 'vendor', key: 'mystery-tag', display: '自定义标签' }), {
    raw: '自定义标签',
    text: '自定义标签'
  });
  assert.equal(presentGrammarLabel({ namespace: 'grammar', key: 'particle' }).text, '助词');
});

test('status：ready/missing/unsupported/invalid/stale 的状态投影与入口规则', () => {
  assert.equal(resolveGrammarPanelState({ status: 'missing', projectionHash: 'x' }, false, ''), 'missing');
  assert.equal(resolveGrammarPanelState({ status: 'unsupported', reason: 'video' }, false, ''), 'unsupported');
  assert.equal(
    resolveGrammarPanelState({ status: 'invalid', code: 'schema-invalid', message: '无效' }, false, ''),
    'invalid'
  );
  assert.equal(resolveGrammarPanelState({ status: 'stale', expected: 'a', actual: 'b' }, false, ''), 'stale');
  assert.equal(
    resolveGrammarPanelState({ status: 'ready', projectionHash: 'x', analysis: analysisFixture() }, false, ''),
    'ready'
  );

  assert.equal(isGrammarPanelEntryVisible({ status: 'missing', projectionHash: 'x' }), false);
  assert.equal(isGrammarPanelEntryVisible({ status: 'unsupported', reason: 'video' }), false);
  assert.equal(isGrammarPanelEntryVisible({ status: 'invalid', code: 'schema-invalid', message: '无效' }), true);
  assert.equal(isGrammarPanelEntryVisible({ status: 'stale', expected: 'a', actual: 'b' }), true);
  assert.equal(isGrammarPanelEntryVisible(null), false);
});

test('HTML-looking strings：投影保留为文本值，模板中不用 v-html/自动链接', () => {
  const analysis = analysisFixture({
    blocks: [
      {
        blockId: 'b_html',
        lineIds: ['l_line_one'],
        startTimeMs: 1000,
        endTimeMs: 1000,
        meaning: '<img src=x onerror=alert(1)>',
        labels: [{ namespace: 'vendor', key: 'mystery', display: '<script>alert(1)</script>' }],
        confidence: 0.5
      }
    ],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  const presentation = buildGrammarPanelPresentation(analysis, displayLines, 0);
  assert.equal(presentation.blocks[0].block.meaning, '<img src=x onerror=alert(1)>');
  assert.equal(presentation.blocks[0].labels[0].text, '<script>alert(1)</script>');

  const panelSource = fs.readFileSync(path.join(renderer, 'components', 'GrammarSidecarPanel.vue'), 'utf8');
  const [template] = panelSource.split('<script setup');
  assert.equal(/\bv-html\b/.test(template), false, 'sidecar 字段不得进入 v-html');
  assert.equal(/<a\b/i.test(template), false, '用户提供的标签/释义不得生成外链');
});

test('song switching / display mapping：同一 timeMs 必须正文精确且唯一命中稳定 lineId', () => {
  const analysis = analysisFixture();
  assert.equal(resolveActiveGrammarLineId(analysis, displayLines, 1), 'l_line_two');
  assert.equal(resolveActiveGrammarLineId(analysis, displayLines, 99), null);

  const mapped = mapDisplayLinesToGrammarLines(analysis, [displayLines[2], displayLines[0]]);
  assert.deepEqual(
    mapped.map((lineRecord) => lineRecord.lineId),
    ['l_line_three', 'l_line_one']
  );
});

test('same timestamp mismatch：展示行不是 sidecar 候选正文时不按顺序猜高亮', () => {
  const analysis = analysisFixture({
    lines: [
      line('l_original_a', 0, 1000, '原文 A'),
      line('l_original_b', 1, 1000, '原文 B'),
      line('l_third', 2, 2000, '第三句')
    ],
    blocks: [
      {
        blockId: 'b_a',
        lineIds: ['l_original_a'],
        startTimeMs: 1000,
        endTimeMs: 1000,
        meaning: 'A 的意义',
        labels: [],
        confidence: 0.8
      },
      {
        blockId: 'b_b',
        lineIds: ['l_original_b'],
        startTimeMs: 1000,
        endTimeMs: 1000,
        meaning: 'B 的意义',
        labels: [],
        confidence: 0.8
      },
      {
        blockId: 'b_third',
        lineIds: ['l_third'],
        startTimeMs: 2000,
        endTimeMs: 2000,
        meaning: '第三句的意义',
        labels: [],
        confidence: 0.8
      }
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

  assert.equal(resolveActiveGrammarLineId(analysis, mismatchedDisplayLines, 0), null);
  assert.equal(mapDisplayLinesToGrammarLines(analysis, mismatchedDisplayLines).length, 1);

  const mismatched = buildGrammarPanelPresentation(analysis, mismatchedDisplayLines, 0);
  assert.deepEqual(mismatched.activeLineIds, []);
  assert.deepEqual(mismatched.activeBlockIds, [], '时间相同但正文不同不得高亮第一个候选');

  const matched = buildGrammarPanelPresentation(analysis, mismatchedDisplayLines, 1);
  assert.deepEqual(matched.activeLineIds, ['l_third']);
  assert.deepEqual(matched.activeBlockIds, ['b_third']);

  const duplicateText = analysisFixture({
    lines: [line('l_duplicate_a', 0, 1000, '同じ文'), line('l_duplicate_b', 1, 1000, '同じ文')],
    blocks: [
      {
        blockId: 'b_duplicate_a',
        lineIds: ['l_duplicate_a'],
        startTimeMs: 1000,
        endTimeMs: 1000,
        meaning: '重复候选 A',
        labels: [],
        confidence: 0.8
      },
      {
        blockId: 'b_duplicate_b',
        lineIds: ['l_duplicate_b'],
        startTimeMs: 1000,
        endTimeMs: 1000,
        meaning: '重复候选 B',
        labels: [],
        confidence: 0.8
      }
    ],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: []
  });
  const duplicateDisplayLine = [{ time: 1, rawText: '同じ文', endTime: null }];
  assert.equal(resolveActiveGrammarLineId(duplicateText, duplicateDisplayLine, 0), null);
  assert.deepEqual(mapDisplayLinesToGrammarLines(duplicateText, duplicateDisplayLine), []);
  assert.deepEqual(buildGrammarPanelPresentation(duplicateText, duplicateDisplayLine, 0).activeBlockIds, []);
});

test('组件状态分支不把 missing/unsupported 做成错误横幅，unsupported 不渲染入口', () => {
  const overlaySource = fs.readFileSync(path.join(renderer, 'components', 'NowPlayingOverlay.vue'), 'utf8');
  assert.match(overlaySource, /isGrammarPanelEntryVisible/, '语法入口共用可见性判定');
  assert.match(overlaySource, /shouldResetGrammarTab/, '页签回退共用显式判定');
  assert.match(overlaySource, /currentMediaIsVideo/, '视频右栏保持整体替换');
  assert.match(overlaySource, /grammarError && rightTab !== 'grammar'/, '关闭面板后请求失败仍可见');

  const panelSource = fs.readFileSync(path.join(renderer, 'components', 'GrammarSidecarPanel.vue'), 'utf8');
  assert.match(panelSource, /panelState === 'error'/, '请求错误才显示错误态');
  assert.match(panelSource, /statusMessage\.tone === 'warning'/, 'invalid/stale 才显示警告色');
});

test('grammarTabGuard：只在明确不可用时回退，加载/错误/重取期间保持语法页签', async () => {
  const ready = { status: 'ready', projectionHash: 'x', analysis: analysisFixture() };
  const invalid = { status: 'invalid', code: 'schema-invalid', message: '无效' };
  const stale = { status: 'stale', expected: 'a', actual: 'b' };
  const missing = { status: 'missing', projectionHash: 'x' };
  const unsupported = { status: 'unsupported', reason: 'video' };

  // 加载中：即使结果为空（曲库事件重取的瞬间）也不得回退。
  assert.equal(shouldResetGrammarTab({ result: null, isLoading: true, error: '' }), false);
  assert.equal(shouldResetGrammarTab({ result: missing, isLoading: true, error: '' }), false);
  // 出错：保留页签，让面板自己显示错误。
  assert.equal(shouldResetGrammarTab({ result: null, isLoading: false, error: '请求失败' }), false);
  assert.equal(shouldResetGrammarTab({ result: unsupported, isLoading: false, error: '请求失败' }), false);
  // 明确没有入口：回退。
  assert.equal(shouldResetGrammarTab({ result: missing, isLoading: false, error: '' }), true);
  assert.equal(shouldResetGrammarTab({ result: unsupported, isLoading: false, error: '' }), true);
  // 关闭 / 未初始化：回退。
  assert.equal(shouldResetGrammarTab({ result: null, isLoading: false, error: '' }), true);
  // 有内容可看（含非阻断诊断）：保持。
  assert.equal(shouldResetGrammarTab({ result: ready, isLoading: false, error: '' }), false);
  assert.equal(shouldResetGrammarTab({ result: invalid, isLoading: false, error: '' }), false);
  assert.equal(shouldResetGrammarTab({ result: stale, isLoading: false, error: '' }), false);

  const overlaySource = fs.readFileSync(path.join(renderer, 'components', 'NowPlayingOverlay.vue'), 'utf8');
  assert.match(overlaySource, /grammarIsLoading/, 'watcher 必须同时监听加载态，否则重取时会回退');
  assert.match(overlaySource, /grammarError/, 'watcher 必须同时监听错误态');
});

test('grammarTabGuard：sidecar 重取在途（result 暂为 null）时判定保持语法页签', async () => {
  const analysis = analysisFixture();
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  globalThis.fetch = async () => {
    await gate;
    return new Response(
      JSON.stringify({ status: 'ready', projectionHash: analysis.source.lrcProjectionHash, analysis }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const songId = ref('song/gate');
  const scope = effectScope();
  const sidecar = scope.run(() => useGrammarSidecar({ songId }));

  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(sidecar.result.value, null, '重取期间结果本就为空');
  assert.equal(sidecar.isLoading.value, true);
  assert.equal(
    shouldResetGrammarTab({
      result: sidecar.result.value,
      isLoading: sidecar.isLoading.value,
      error: sidecar.error.value
    }),
    false,
    '重取期间不得回退语法页签'
  );

  release();
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline && sidecar.result.value?.status !== 'ready') {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(sidecar.result.value?.status, 'ready');
  assert.equal(
    shouldResetGrammarTab({
      result: sidecar.result.value,
      isLoading: sidecar.isLoading.value,
      error: sidecar.error.value
    }),
    false
  );
  scope.stop();
});

test('App composable ordering：grammar sidecar 只能读取已初始化的 panels 句柄', () => {
  const appSource = fs.readFileSync(path.join(renderer, 'App.vue'), 'utf8');
  const grammarStart = appSource.indexOf('const grammarSidecar = useGrammarSidecar({');
  const grammarEnd = appSource.indexOf('});', grammarStart);
  const grammarCall = appSource.slice(grammarStart, grammarEnd);
  assert.ok(grammarStart >= 0, 'App.vue must initialize useGrammarSidecar');
  assert.match(grammarCall, /!panels\.isNowPlayingOpen\.value/, 'use the initialized panels handle');
  assert.doesNotMatch(
    grammarCall,
    /!isNowPlayingOpen\.value/,
    'destructured panel refs are initialized later and trigger a first-render TDZ black screen'
  );
});

test('重新打开学习面板会重新读取外部 sidecar，不复用 missing/invalid 旧结果', async () => {
  const requests = [];
  let currentStatus = 'ready';
  globalThis.fetch = async (input) => {
    requests.push(String(input));
    const body =
      currentStatus === 'ready'
        ? {
            status: 'ready',
            projectionHash: analysisFixture().source.lrcProjectionHash,
            analysis: analysisFixture()
          }
        : { status: 'missing', projectionHash: analysisFixture().source.lrcProjectionHash };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const songId = ref('song/a');
  const overlayOpen = ref(true);
  const scope = effectScope();
  const sidecar = scope.run(() =>
    useGrammarSidecar({
      songId,
      disabled: computed(() => !overlayOpen.value)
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
  const requestsBeforeClose = requests.length;
  overlayOpen.value = false;
  assert.equal(sidecar.result.value, null, '关闭学习面板后不得保留旧 sidecar');
  const requestsBeforeReopen = requests.length;
  assert.equal(requestsBeforeReopen, requestsBeforeClose, '关闭本身不发请求');
  overlayOpen.value = true;
  await waitForStatus('missing');
  assert.ok(requests.length > requestsBeforeReopen, '重新打开必须重新校验外部文件');
  scope.stop();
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
      source: {
        ...analysisFixture().source,
        songId
      },
      blocks: [
        {
          blockId: 'b_cache',
          lineIds: ['l_line_one'],
          startTimeMs: 1000,
          endTimeMs: 1000,
          meaning: rows.get(songId),
          labels: [],
          confidence: 0.8
        }
      ],
      phrases: [],
      relations: [],
      grammarNotes: [],
      uncertainties: []
    });
    return new Response(
      JSON.stringify({ status: 'ready', projectionHash: analysis.source.lrcProjectionHash, analysis }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  applyCorpusRevision(getCorpusRevision() + 1);
  const songId = ref('song/a');
  const scope = effectScope();
  const sidecar = scope.run(() => useGrammarSidecar({ songId }));
  const waitForMeaning = async (meaning) => {
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline) {
      if (sidecar.result.value?.status === 'ready' && sidecar.result.value.analysis.blocks[0].meaning === meaning) {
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
  assert.notEqual(sidecar.result.value?.status === 'ready' && sidecar.result.value.analysis.source.songId, 'song/a');

  const requestsBeforeCacheHit = requests.length;
  songId.value = 'song/a';
  await waitForMeaning('A 的分析');
  assert.equal(requests.length, requestsBeforeCacheHit, '同曲库同 songId 应命中缓存');

  rows.set('song/a', 'A 的新库分析');
  applyCorpusRevision(getCorpusRevision() + 1);
  await waitForMeaning('A 的新库分析');
  assert.ok(requests.length > requestsBeforeCacheHit, '曲库版本前进后旧缓存不得复用');
  scope.stop();
});
