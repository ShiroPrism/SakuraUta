/**
 * 分词面板的可见内容归属：切歌 / 回到首句之前必须立即失效；
 * 旧歌的迟到响应不得回写。环境无关，不启动 Electron。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectScope, nextTick, ref } from 'vue';
import { useTokenization } from '../src/renderer/composables/useTokenization.ts';
import { resolveTokenizationEmptyState } from '../src/renderer/utils/tokenizationEmptyState.ts';

globalThis.window = { okashi: {} };

const gates = new Map();

function makeGate(key) {
  let markStarted = () => {};
  let release = () => {};
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  gates.set(key, { markStarted, wait });
  return { started, release };
}

const jsonResponse = (data) =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });

const makeLineTokens = (songId, time) => ({
  songId,
  time,
  rawText: `${songId}@${time}`,
  language: 'ja',
  tokens: [{ surface: '歌', base: '歌', reading: 'うた', pos: '名詞', lang: 'ja' }]
});

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  assert.equal(url.pathname, '/api/line-tokens');
  const songId = url.searchParams.get('songId') ?? '';
  const time = Number(url.searchParams.get('time'));
  const gate = gates.get(`${songId}@${time}`);
  if (gate) {
    gate.markStarted();
    await gate.wait;
    gates.delete(`${songId}@${time}`);
  }
  return jsonResponse(makeLineTokens(songId, time));
};

async function waitFor(predicate, message) {
  const deadline = Date.now() + 1500;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error(message);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function setup({ songId, activeIndex, lines, forcedLineTime = null }) {
  const playingSongId = ref(songId);
  const activeLyricIndex = ref(activeIndex);
  const displayedSongLines = ref(lines);
  const forcedLineTimeRef = ref(forcedLineTime);
  const scope = effectScope();
  const tokenization = scope.run(() =>
    useTokenization({
      playingSongId,
      activeLyricIndex,
      displayedSongLines,
      forcedLineTime: forcedLineTimeRef,
      isTokenizationPanelVisible: ref(true)
    })
  );
  assert.ok(tokenization);
  return {
    scope,
    tokenization,
    playingSongId,
    activeLyricIndex,
    displayedSongLines,
    forcedLineTime: forcedLineTimeRef
  };
}

test('切歌到前奏立即清空；旧歌迟到响应不得覆盖新歌空态', async () => {
  const state = setup({
    songId: 'song/a',
    activeIndex: 0,
    lines: [{ time: 12, rawText: 'A' }]
  });
  await waitFor(() => state.tokenization.lineTokens.value?.songId === 'song/a', '首行分词应就绪');

  state.displayedSongLines.value = [
    { time: 12, rawText: 'A' },
    { time: 20, rawText: 'B' }
  ];
  const gate = makeGate('song/a@20');
  state.activeLyricIndex.value = 1;
  await gate.started;

  state.playingSongId.value = 'song/b';
  state.activeLyricIndex.value = -1;
  await nextTick();
  assert.equal(state.tokenization.lineTokens.value, null, '新歌前奏必须立即清空旧分词');
  assert.equal(state.tokenization.isLoadingTokens.value, false, '前奏空态不得保留加载态');

  gate.release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(state.tokenization.lineTokens.value, null, '旧歌迟到响应不得回写');
  state.scope.stop();
});

test('同一首歌 seek 回首句之前也清空；影子钉住行仍可继续显示', async () => {
  const state = setup({
    songId: 'song/a',
    activeIndex: 0,
    lines: [{ time: 12, rawText: 'A' }]
  });
  await waitFor(() => state.tokenization.lineTokens.value?.songId === 'song/a', '首行分词应就绪');

  state.activeLyricIndex.value = -1;
  await nextTick();
  assert.equal(state.tokenization.lineTokens.value, null, '无当前句不得保留上一句');

  state.forcedLineTime.value = 12;
  await waitFor(() => state.tokenization.lineTokens.value?.time === 12, '影子钉住行应恢复显示');

  state.forcedLineTime.value = null;
  await nextTick();
  assert.equal(state.tokenization.lineTokens.value, null, '解除钉住且无当前句时再次清空');
  state.scope.stop();
});

test('空态原因按播放 / 歌词加载 / 当前句依次收敛', () => {
  assert.equal(
    resolveTokenizationEmptyState({
      hasPlayingSong: false,
      isLyricsLoading: false,
      hasLyrics: false,
      hasCurrentLine: false
    }),
    'no-song'
  );
  assert.equal(
    resolveTokenizationEmptyState({
      hasPlayingSong: true,
      isLyricsLoading: true,
      hasLyrics: false,
      hasCurrentLine: false
    }),
    'lyrics-loading'
  );
  assert.equal(
    resolveTokenizationEmptyState({
      hasPlayingSong: true,
      isLyricsLoading: false,
      hasLyrics: false,
      hasCurrentLine: false
    }),
    'no-lyrics'
  );
  assert.equal(
    resolveTokenizationEmptyState({
      hasPlayingSong: true,
      isLyricsLoading: false,
      hasLyrics: true,
      hasCurrentLine: false
    }),
    'waiting-line'
  );
  assert.equal(
    resolveTokenizationEmptyState({
      hasPlayingSong: true,
      isLyricsLoading: false,
      hasLyrics: true,
      hasCurrentLine: true
    }),
    'no-tokens'
  );
});
