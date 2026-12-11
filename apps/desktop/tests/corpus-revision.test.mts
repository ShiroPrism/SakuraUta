/**
 * ADR-0018 行为实测：曲库版本变更后，派生缓存必须作废。
 *
 * 用假后端（stub `globalThis.fetch`；0.37.0 C3 起业务走 HTTP，见 ADR-0038 决策 3）驱动
 * 真实 composable（不替换 composable 内部实现），完整复现用户报的场景：
 * 音乐库路径 D:\Music\jp → F:\music\jp 重建后，查询参数（scope=library&pos=content）
 * 一字未变，统计页是否还会拿到旧库词条。
 *
 * ⚠️ 历史注记：原实现 stub 的是 `window.okashi` 桥；C3（HTTP-first）后该桥的业务方法已删，
 * stub 失效导致断言全挂。本文件已改为 stub fetch —— 断言与场景一字未改。
 *
 * 运行：pnpm check:corpus-revision
 *   （或 node node_modules/tsx/dist/cli.mjs apps/desktop/tests/corpus-revision.test.mts）
 */
import assert from 'node:assert/strict';
import { createRenderer, defineComponent, effectScope, h, ref } from 'vue';

import { setUiLocale } from '../src/renderer/i18n/index.ts';

setUiLocale('zh-CN');

interface Entry {
  word: string;
  reading: string;
  romaji: string;
  pos: string;
  songCount: number;
  tokenCount: number;
  percentage: number;
}

interface Payload {
  entries: Entry[];
  totalSongs: number;
  totalCount: number;
  totalWords: number;
  matchedWords?: number;
}

interface SongLineFixture {
  time: number;
  rawText: string;
  endTime: number | null;
}

/** 假后端：当前"库里"的词条。换库 = 换掉这个变量。 */
let libraryPayload: Payload = makeLibrary('D:/Music/jp', ['君', '夢']);
/** 假主进程的曲库版本（只有事件或探测才会同步到 renderer）。 */
let backendRevision = 0;
/** 假主进程的 token 版本（探测时与 catalog 分开收敛）。 */
let backendTokenRevision = 0;
/** wordStats 请求计数（命中缓存则不计）。 */
let statsRequests = 0;
/** line-tokens 请求计数（命中 tokensCache 则不计；场景 7 用）。 */
let lineTokenRequests = 0;
/** song-lines 请求计数（命中版本化缓存则不计；场景 12–14 用）。 */
let songLineRequests = 0;
/** 让指定 songId 的 `/api/song-lines` 返回 500；场景 15 用。 */
const failingSongLineIds = new Set<string>();
/** 用于制造"拉取期间曲库又变了"的门闸。 */
let fetchGate: Promise<void> | null = null;
/** 歌词元信息假后端：按 songId 返回内容，场景 10/11 互不串数据。 */
const lyricsMetadataPayloads = new Map<string, ReturnType<typeof makeLyricsMetadata>>([
  ['song/a', makeLyricsMetadata('song/a', '旧库元信息')]
]);
let gatedLyricsMetadataSongId: string | null = null;
let lyricsMetadataRequests = 0;
/** 让指定 songId 的 `/api/lyrics-metadata` 前 N 次请求永远挂起（超时/重发测试用）。 */
const hangingLyricsMetadataIds = new Map<string, number>();
/** 让指定 songId 的 `/api/lyrics-metadata` 返回 500（HTTP 错误不重发测试用）。 */
const failingLyricsMetadataIds = new Set<string>();
/** 语法 sidecar 请求计数（场景 16/17 用）。 */
let grammarRequests = 0;
let releaseLyricsMetadata: (() => void) | null = null;
let waitForLyricsMetadataStart: (() => void) | null = null;
/** 歌词行假后端：按 songId 返回内容，场景 12–14 互不串数据。 */
const songLinesPayloads = new Map<string, SongLineFixture[]>();

interface SongLinesGate {
  songId: string;
  started: Promise<void>;
  markStarted: () => void;
  release: () => void;
  waitForRelease: () => Promise<void>;
}

/** 只拦截下一次指定 songId 的 `/api/song-lines`；响应载荷在进入门闸前捕获。 */
const songLinesGates: SongLinesGate[] = [];

function createSongLinesGate(songId: string): SongLinesGate {
  let markStarted: () => void = () => {};
  let releasePending: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const released = new Promise<void>((resolve) => {
    releasePending = resolve;
  });
  const gate = {
    songId,
    started,
    markStarted,
    release: () => {
      releasePending();
    },
    waitForRelease: () => released
  };
  songLinesGates.push(gate);
  return gate;
}

function makeLyricsMetadata(songId: string, rawText: string) {
  return {
    sourcePath: `/fixtures/${songId}.lrc`,
    tags: [],
    entries: [{ time: 12, timestampLabel: '00:12.000', rawText }]
  };
}

function makeLibrary(path: string, words: string[]): Payload {
  const entries: Entry[] = words.map((word, index) => ({
    word,
    reading: word === '君' ? 'きみ' : word === '夢' ? 'ゆめ' : word,
    romaji: '',
    pos: '名詞-一般',
    songCount: Math.max(1, 2 - index),
    tokenCount: 100 - index,
    percentage: 0.5
  }));
  return {
    entries,
    totalSongs: 2,
    totalCount: 100,
    totalWords: entries.length,
    matchedWords: entries.length,
    pathOf: path
  } as Payload;
}

const libraryPathOf = (payload: unknown): string => (payload as { pathOf?: string }).pathOf ?? '';

/** 最小 window stub：不驱动数据（数据走 fetch），只为事件订阅类代码的可选链留一个对象。 */
(globalThis as unknown as { window: { okashi: Record<string, unknown> } }).window = { okashi: {} };

const jsonResponse = (data: unknown): Response =>
  new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

// 假后端：桩掉 HTTP 业务通道（apiClient 走 fetch）。请求计数与门闸语义与原 window.okashi stub 一致。
(globalThis as unknown as { fetch: typeof fetch }).fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.includes('/api/word-stats')) {
    assert.equal(init?.method, 'POST');
    statsRequests += 1;
    if (fetchGate) {
      await fetchGate;
    }
    return jsonResponse(libraryPayload);
  }
  if (url.includes('/api/library-revision')) {
    return jsonResponse({ revision: backendRevision, tokenRevision: backendTokenRevision });
  }
  if (url.includes('/api/lyrics-metadata')) {
    lyricsMetadataRequests += 1;
    const songId = new URL(url).searchParams.get('songId') ?? '';
    if (failingLyricsMetadataIds.has(songId)) {
      return new Response(JSON.stringify({ error: 'boom' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    const remainingHangs = hangingLyricsMetadataIds.get(songId) ?? 0;
    if (remainingHangs > 0) {
      hangingLyricsMetadataIds.set(songId, remainingHangs - 1);
      await new Promise<void>(() => {});
    }
    if (songId === gatedLyricsMetadataSongId) {
      waitForLyricsMetadataStart?.();
      waitForLyricsMetadataStart = null;
      await new Promise<void>((resolve) => {
        releaseLyricsMetadata = resolve;
      });
    }
    return jsonResponse(lyricsMetadataPayloads.get(songId) ?? makeLyricsMetadata(songId, `元信息:${songId}`));
  }
  // 场景 16/17：语法 sidecar 最小 ready 形状（含一行、一个 block），够 useGrammarSidecar 入缓存。
  if (url.includes('/api/lyric-grammar')) {
    grammarRequests += 1;
    const contentHash = `sha256:${'1'.repeat(64)}`;
    return jsonResponse({
      status: 'ready',
      contentHash,
      alignment: 'full',
      matchedLineCount: 1,
      totalLineCount: 1,
      unmatchedLineCount: 0,
      analysis: {
        schema: 'sakurauta.lyrics-grammar-analysis',
        schemaVersion: 4,
        source: {
          sourceLanguages: ['ja'],
          lineCount: 1,
          contentHash
        },
        lines: [
          {
            lineId: 'l_001',
            sourceOrder: 0,
            timeMs: 12000,
            text: '歌を歌う',
            role: 'text',
            language: 'ja'
          }
        ],
        repetitionGroups: [],
        meaningUnits: [
          {
            meaningUnitId: 'mu_one',
            text: '唱歌',
            labels: [],
            confidence: 0.9,
            occurrences: [
              {
                occurrenceId: 'muo_one',
                blockId: 'b_one',
                sourceSegments: [{ lineId: 'l_001', start: 0, end: 4, text: '歌を歌う' }]
              }
            ]
          }
        ],
        blocks: [
          {
            blockId: 'b_one',
            lineIds: ['l_001'],
            startTimeMs: 12000,
            endTimeMs: 12000,
            meaning: { parts: [{ meaningUnitOccurrenceId: 'muo_one' }] },
            labels: [],
            confidence: 0.9
          }
        ],
        phrases: [],
        relations: [],
        grammarNotes: [],
        uncertainties: [],
        extensions: { learnerLanguage: 'zh-CN' }
      }
    });
  }
  if (url.includes('/api/song-lines')) {
    songLineRequests += 1;
    const songId = new URL(url).searchParams.get('songId') ?? '';
    const payload = songLinesPayloads.get(songId) ?? [];
    if (failingSongLineIds.has(songId)) {
      return new Response(JSON.stringify({ error: 'boom' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    const gateIndex = songLinesGates.findIndex((gate) => gate.songId === songId);
    if (gateIndex >= 0) {
      const [gate] = songLinesGates.splice(gateIndex, 1);
      gate.markStarted();
      await gate.waitForRelease();
    }
    return jsonResponse({ lines: payload });
  }
  // 场景 7（分词行缓存按版本作废）：最小 LineTokensResponse 形状，够 useTokenization 入缓存。
  if (url.includes('/api/line-tokens')) {
    lineTokenRequests += 1;
    const time = Number(new URL(url).searchParams.get('time') ?? 0);
    return jsonResponse({
      songId: 'song/a',
      time,
      rawText: '歌を歌う',
      tokens: [{ surface: '歌', base: '歌', reading: 'うた', pos: '名詞-一般', lang: 'ja' }]
    });
  }
  throw new Error(`unexpected fetch: ${url}`);
}) as typeof fetch;

const { useWordStats } = await import('../src/renderer/composables/useWordStats.js');
const { useTokenization } = await import('../src/renderer/composables/useTokenization.js');
const { useLyricsMetadata } = await import('../src/renderer/composables/useLyricsMetadata.js');
const { useSongLyrics } = await import('../src/renderer/composables/useSongLyrics.js');
const { useDerivedDataRefresh } = await import('../src/renderer/composables/useDerivedDataRefresh.js');
const { applyLibraryUpdatedPayload, getCorpusRevision, getTokenRevision, onCorpusChanged, syncCorpusRevision } =
  await import('../src/renderer/composables/useLibraryRevision.js');

const wordStats = useWordStats();
const firstWord = (): string => wordStats.stats.value[0]?.word ?? '(空)';
const wordStatsLoadOptions = (overrides: Partial<Parameters<typeof wordStats.loadStats>[0]> = {}) => ({
  scope: 'library' as const,
  language: 'ja' as const,
  pos: 'content' as const,
  sort: 'songCount' as const,
  initial: null,
  singleOnly: false,
  songIds: [] as string[],
  songId: '',
  ...overrides
});
const checkpoints: string[] = [];
const record = (label: string, detail: string): void => {
  checkpoints.push(`${label.padEnd(34)} ${detail}`);
  console.log(`  ${label.padEnd(34)} ${detail}`);
};
const waitForCondition = async (predicate: () => boolean, message: string, timeoutMs = 1000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !predicate()) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(predicate(), message);
};

// ── 场景 1：同库同参数重复进入页面 → 命中缓存，不重复请求 ──────────────────────
console.log('\n== 场景 1：同参数重复进入（曲库版本未变）==');
await wordStats.loadStats(wordStatsLoadOptions());
let requestsAfterFirstLoad = statsRequests;
await wordStats.loadStats(wordStatsLoadOptions());
assert.equal(statsRequests, requestsAfterFirstLoad, '版本未变时应命中缓存，不重复请求');
assert.equal(firstWord(), '君');
record('首次加载 / 二次加载', `请求 ${requestsAfterFirstLoad} 次 / 仍 ${requestsAfterFirstLoad} 次 → 命中缓存`);

// ── 场景 1b：媒体范围缓存按 mediaSongId 归属，切歌清空旧结果并在新请求前清屏 ─────────
console.log('\n== 场景 1b：当前歌曲范围缓存按媒体身份归属 ==');
let mediaResponseSongId = '';
const originalFetch = globalThis.fetch;
(globalThis as unknown as { fetch: typeof fetch }).fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (!url.includes('/api/word-stats')) {
    return originalFetch(input);
  }
  assert.equal(init?.method, 'POST');
  statsRequests += 1;
  const body = init?.body ? (JSON.parse(String(init.body)) as { songId?: string }) : {};
  mediaResponseSongId = body.songId ?? '';
  if (fetchGate) {
    await fetchGate;
  }
  return jsonResponse(makeLibrary('F:/music/jp', [mediaResponseSongId || '無']));
}) as typeof fetch;

await wordStats.loadStats(wordStatsLoadOptions({ scope: 'media', sort: 'tokenCount', songId: 'song/a' }));
assert.equal(mediaResponseSongId, 'song/a');
assert.equal(firstWord(), 'song/a');
const mediaRequestsAfterFirst = statsRequests;
await wordStats.loadStats(wordStatsLoadOptions({ scope: 'media', sort: 'tokenCount', songId: 'song/a' }));
assert.equal(statsRequests, mediaRequestsAfterFirst, '同一 mediaSongId 命中缓存');

wordStats.invalidateMediaCache();
let releaseMediaFetch: () => void = () => undefined;
fetchGate = new Promise<void>((resolve) => {
  releaseMediaFetch = resolve;
});
const staleMediaRequest = wordStats.loadStats(
  wordStatsLoadOptions({ scope: 'media', sort: 'tokenCount', songId: 'song/a' })
);
assert.equal(wordStats.stats.value.length, 0, '切到新媒体前，加载态不得保留上一首的词表');
const freshMediaRequest = wordStats.loadStats(
  wordStatsLoadOptions({ scope: 'media', sort: 'tokenCount', songId: 'song/b' })
);
assert.equal(wordStats.mediaSongId.value, 'song/b');
releaseMediaFetch();
await Promise.all([staleMediaRequest, freshMediaRequest]);
fetchGate = null;
assert.equal(wordStats.mediaSongId.value, 'song/b');
assert.equal(firstWord(), 'song/b', '旧媒体迟到响应不得覆盖当前媒体');
assert.equal(statsRequests, mediaRequestsAfterFirst + 2);
record('媒体缓存 / 切歌', `旧响应丢弃，当前媒体「${wordStats.mediaSongId.value}」`);

(globalThis as unknown as { fetch: typeof fetch }).fetch = originalFetch;
requestsAfterFirstLoad = statsRequests;

// ── 场景 2：控制组——只按参数签名判定时，缓存会一直复用旧库数据 ────────────────
// 这正是原 bug 的机制：主进程换了库（backendRevision 前进），但 renderer 既没收到
// 事件也没探测，签名相同 → 旧库数据被无限期沿用。
console.log('\n== 场景 2：控制组（只有参数签名，没有版本信号）==');
libraryPayload = makeLibrary('F:/music/jp', ['痛い', '星']);
backendRevision = 1;
backendTokenRevision = 1;
await wordStats.loadStats(wordStatsLoadOptions());
assert.equal(statsRequests, requestsAfterFirstLoad, '无版本信号时不会重新请求（复现原 bug）');
assert.equal(firstWord(), '君', '展示的仍是旧库 D:/Music/jp 的词条');
record('换库后再次进入', `请求仍 ${statsRequests} 次，榜首仍是旧库的「${firstWord()}」← 原 bug`);

// ── 场景 3：重建完成事件到达 → 缓存作废并取到新库数据 ─────────────────────────
console.log('\n== 场景 3：曲库变更事件到达（rebuild）==');
applyLibraryUpdatedPayload({
  revision: backendRevision,
  tokenRevision: backendTokenRevision,
  reason: 'rebuild',
  impact: 'catalog'
});
assert.equal(getCorpusRevision(), 1, '事件里的版本号被采纳');
await wordStats.loadStats(wordStatsLoadOptions());
assert.equal(statsRequests, requestsAfterFirstLoad + 1, '版本前进后必须重新请求');
assert.equal(firstWord(), '痛い', '展示新库 F:/music/jp 的词条');
record('事件后重新进入', `请求 ${statsRequests} 次，榜首「${firstWord()}」← 已切到新库`);

// ── 场景 4：事件丢失，靠进入页面时的主动探测兜底 ──────────────────────────────
console.log('\n== 场景 4：事件丢失 + 进入页面时主动探测 ==');
libraryPayload = makeLibrary('F:/music/jp', ['風']);
backendRevision = 2; // 主进程已前进，但 renderer 没收到事件
backendTokenRevision = 2;
const requestsBeforeProbe = statsRequests;
await wordStats.loadStats(wordStatsLoadOptions());
assert.equal(statsRequests, requestsBeforeProbe, '（探测前）事件丢失 → 仍命中缓存');
const moved = await syncCorpusRevision(); // App.vue 进入页面前调用
assert.equal(moved, true, '探测发现版本前进');
await wordStats.loadStats(wordStatsLoadOptions());
assert.equal(statsRequests, requestsBeforeProbe + 1, '探测后必须重新请求');
assert.equal(firstWord(), '風');
record('探测兜底', `探测前仍吃缓存 → 探测后请求 ${statsRequests} 次，榜首「${firstWord()}」`);

// ── 场景 5：拉取期间曲库又变了 → 半截响应不入缓存、不上屏 ─────────────────────
console.log('\n== 场景 5：拉取期间曲库再次变更 ==');
libraryPayload = makeLibrary('F:/music/jp', ['雪']);
let releaseFetch: () => void = () => undefined;
fetchGate = new Promise<void>((resolve) => {
  releaseFetch = resolve;
});
const inflight = wordStats.loadStats(wordStatsLoadOptions());
// 拉取途中 token 版本又前进（enrich 真实写入 token）——catalog 不动。
applyLibraryUpdatedPayload({ revision: 2, tokenRevision: 3, reason: 'enrich', impact: 'tokens' });
const requestsBeforeRelease = statsRequests;
releaseFetch();
await inflight;
fetchGate = null;
assert.equal(firstWord(), '風', '版本已变的半截响应不上屏');
await wordStats.loadStats(wordStatsLoadOptions());
assert.equal(statsRequests, requestsBeforeRelease + 1, '半截响应没有进缓存（否则这里不会再请求）');
assert.equal(firstWord(), '雪');
record('在途变更', `丢弃半截响应 → 重新请求 ${statsRequests} 次，榜首「${firstWord()}」`);

// ── 场景 6：迟到事件（版本号小于已知版本）不误作废缓存 ────────────────────────
console.log('\n== 场景 6：迟到事件不误作废 ==');
const requestsBeforeLateEvent = statsRequests;
applyLibraryUpdatedPayload({ revision: 2, tokenRevision: 3, reason: 'index', impact: 'catalog' });
assert.equal(getCorpusRevision(), 2, '版本不回退');
assert.equal(getTokenRevision(), 3, 'token 版本不回退');
await wordStats.loadStats(wordStatsLoadOptions());
assert.equal(statsRequests, requestsBeforeLateEvent, '迟到事件不应触发重新请求');
record('迟到事件', `请求仍 ${statsRequests} 次 → 命中缓存`);

// ── 场景 7：分词行缓存（另一类派生消费者）同样按版本作废 ────────────────────────
// ⚠️ 本场景原为「五十音单词全集」（0.52.0 该页随功能移除）。改写为 useTokenization 而不是删除：
// 它守的是 ADR-0018 的核心断言「**每个**派生消费者各自订阅 onCorpusChanged 并就地作废」——
// 只留 useWordStats 一个消费者会让这条覆盖面缩水。tokensCache 正是 ADR-0018 里「串味」
// （键为 songId:time，而 songId 是相对扫描根的路径）的那一处。
console.log('\n== 场景 7：分词行缓存 ==');
const tokenization = useTokenization({
  playingSongId: ref('song/a'),
  activeLyricIndex: ref(0),
  displayedSongLines: ref([{ time: 12, rawText: '歌を歌う' }]),
  isTokenizationPanelVisible: ref(true)
});
await tokenization.fetchLineTokens('song/a', 12);
const requestsAfterTokensFirst = lineTokenRequests;
await tokenization.fetchLineTokens('song/a', 12);
assert.equal(lineTokenRequests, requestsAfterTokensFirst, '同曲库同参数命中 tokensCache');
applyLibraryUpdatedPayload({ revision: 4, tokenRevision: 4, reason: 'rebuild', impact: 'catalog' });
await tokenization.fetchLineTokens('song/a', 12);
assert.equal(lineTokenRequests, requestsAfterTokensFirst + 1, '版本前进后必须重新请求分词行');
assert.equal(tokenization.lineTokens.value?.tokens[0]?.base, '歌');
record(
  '分词行缓存',
  `版本前进 → 请求 ${lineTokenRequests} 次，首词「${tokenization.lineTokens.value?.tokens[0]?.base}」`
);

// ── 场景 8：版本单调性 ────────────────────────────────────────────────────────
console.log('\n== 场景 8：版本单调性 ==');
assert.equal(getCorpusRevision(), 4, '前置场景已推进到版本 4');
applyLibraryUpdatedPayload({ revision: 4, tokenRevision: 4, reason: 'index', impact: 'catalog' });
assert.equal(getCorpusRevision(), 4, '相同版本保持不变');
applyLibraryUpdatedPayload({ revision: 1, tokenRevision: 1, reason: 'index', impact: 'catalog' });
assert.equal(getCorpusRevision(), 4, '更小版本不回退');
applyLibraryUpdatedPayload({ revision: 9, tokenRevision: 9, reason: 'index', impact: 'catalog' });
assert.equal(getCorpusRevision(), 9, '更大版本被采纳');
record('单调性', `当前版本 ${getCorpusRevision()}（4/1 被忽略，9 被采纳）`);

// ── 场景 9：主进程侧契约（libraryEvents）────────────────────────────────────────
console.log('\n== 场景 9：主进程事件契约 ==');
const libraryEvents = await import('../src/main/services/libraryEvents.js');
const received: Array<{ revision: number; tokenRevision: number; reason: string; impact: string }> = [];
const unsubscribe = libraryEvents.onLibraryUpdated((payload) => {
  received.push({
    revision: payload.revision,
    tokenRevision: payload.tokenRevision,
    reason: payload.reason,
    impact: payload.impact
  });
});
assert.equal(libraryEvents.getLibraryRevision(), 0, '初始版本为 0');
libraryEvents.emitLibraryUpdated('rebuild');
libraryEvents.emitLibraryUpdated('enrich');
libraryEvents.emitLibraryUpdated('metadata');
unsubscribe();
libraryEvents.emitLibraryUpdated('index'); // 退订后不再收到
assert.deepEqual(received, [
  { revision: 1, tokenRevision: 1, reason: 'rebuild', impact: 'catalog' },
  { revision: 1, tokenRevision: 2, reason: 'enrich', impact: 'tokens' },
  { revision: 1, tokenRevision: 2, reason: 'metadata', impact: 'view' }
]);
// 退订后那次 index 仍是 catalog 事件：catalog 1 → 2、token 2 → 3（只是没人收到）。
assert.equal(libraryEvents.getLibraryRevision(), 2, 'enrich / metadata 不推进 catalog 版本');
assert.equal(libraryEvents.getLibraryRevisionSnapshot().tokenRevision, 3, 'enrich 推进 token 版本');
record(
  '主进程事件',
  `catalog ${libraryEvents.getLibraryRevision()} / token ${libraryEvents.getLibraryRevisionSnapshot().tokenRevision}`
);
const beforeWebDavDelete = libraryEvents.getLibraryRevisionSnapshot();
libraryEvents.emitLibraryUpdated('webdav-delete');
const afterWebDavDelete = libraryEvents.getLibraryRevisionSnapshot();
assert.equal(afterWebDavDelete.revision, beforeWebDavDelete.revision + 1, 'WebDAV 连接删除必须推进 catalog 版本');
assert.equal(
  afterWebDavDelete.tokenRevision,
  beforeWebDavDelete.tokenRevision + 1,
  'catalog 变化必须同时推进 token 版本'
);
record('WebDAV 删除事件', `catalog ${afterWebDavDelete.revision} / token ${afterWebDavDelete.tokenRevision}`);

// ── 场景 9b：主进程纯判定（零变化不广播）──────────────────────────────────────
console.log('\n== 场景 9b：零变化判定 ==');
assert.equal(libraryEvents.hasIndexContentChange({ indexedSongs: 0, removedSongs: 0 }), false);
assert.equal(libraryEvents.hasIndexContentChange({ indexedSongs: 1, removedSongs: 0 }), true);
assert.equal(libraryEvents.hasIndexContentChange({ indexedSongs: 0, removedSongs: 2 }), true);
assert.equal(libraryEvents.hasIndexContentChange(null), false);
assert.equal(libraryEvents.hasBackfillChange({ filled: 0 }), false);
assert.equal(libraryEvents.hasBackfillChange({ filled: 3 }), true);
assert.equal(libraryEvents.hasBackfillChange(null), false);
assert.equal(libraryEvents.hasEnrichChange({ enriched: 0 }), false);
assert.equal(libraryEvents.hasEnrichChange({ enriched: 7 }), true);
assert.equal(libraryEvents.hasEnrichChange(null), false);
record('零变化判定', 'index/backfill/enrich 的零值均不广播，有实际变化才广播');

// ── 场景 10：歌词元信息缓存挂曲库版本；换库后自动重取 primarySongId ─────────────
console.log('\n== 场景 10：歌词元信息版本化缓存 ==');
lyricsMetadataPayloads.set('song/a', makeLyricsMetadata('song/a', '旧库元信息'));
const primarySongId = ref('song/a');
const lyricsMetadataScope = effectScope();
const lyricsMetadata = lyricsMetadataScope.run(() => useLyricsMetadata({ primarySongId }))!;
assert.ok(
  await (async () => {
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline && lyricsMetadataRequests === 0) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return lyricsMetadataRequests > 0;
  })(),
  'initial primary song metadata request should start'
);
assert.ok(
  await (async () => {
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline && lyricsMetadata.getLyricsMetadata('song/a') === null) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return lyricsMetadata.getLyricsMetadata('song/a') !== null;
  })(),
  'initial metadata should be cached'
);
assert.equal(lyricsMetadata.getLyricsMetadata('song/a')?.entries[0]?.rawText, '旧库元信息');

const requestsBeforeCorpusChange = lyricsMetadataRequests;
lyricsMetadataPayloads.set('song/a', makeLyricsMetadata('song/a', '新库元信息'));
applyLibraryUpdatedPayload({ revision: 10, tokenRevision: 10, reason: 'rebuild', impact: 'catalog' });
assert.equal(lyricsMetadata.getLyricsMetadata('song/a'), null, '版本前进后旧缓存立即清空');
assert.ok(
  await (async () => {
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline && lyricsMetadata.getLyricsMetadata('song/a')?.entries[0]?.rawText !== '新库元信息') {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return lyricsMetadata.getLyricsMetadata('song/a')?.entries[0]?.rawText === '新库元信息';
  })(),
  '版本前进后 primarySongId 应自动重取新元信息'
);
assert.ok(lyricsMetadataRequests > requestsBeforeCorpusChange, '换库后必须重新请求歌词元信息');
record('歌词元信息换库', `请求 ${lyricsMetadataRequests} 次，显示「新库元信息」`);
lyricsMetadataScope.stop();

// ── 场景 11：版本变化后才返回的旧请求，不得写入缓存 ────────────────────────────
console.log('\n== 场景 11：歌词元信息旧版本在途响应被丢弃 ==');
const stalePrimarySongId = ref('');
const staleMetadataScope = effectScope();
const staleStore = staleMetadataScope.run(() => useLyricsMetadata({ primarySongId: stalePrimarySongId }))!;
lyricsMetadataPayloads.set('song/stale', makeLyricsMetadata('song/stale', '旧库迟到响应'));
gatedLyricsMetadataSongId = 'song/stale';
const started = new Promise<void>((resolve) => {
  waitForLyricsMetadataStart = resolve;
});
const staleRequest = staleStore.ensureLyricsMetadata('song/stale');
assert.ok(
  await Promise.race([started.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 1000))]),
  'stale metadata request should be in flight'
);
applyLibraryUpdatedPayload({ revision: 11, tokenRevision: 11, reason: 'rebuild', impact: 'catalog' });
releaseLyricsMetadata?.();
gatedLyricsMetadataSongId = null;
assert.equal(await staleRequest, null, '旧 epoch 响应必须返回 null');
assert.equal(staleStore.getLyricsMetadata('song/stale'), null, '旧 epoch 响应不得写入缓存');
staleMetadataScope.stop();

// ── 场景 12：同曲库同 songId 重复 ensure → 命中缓存，不重复请求 ─────────────────
console.log('\n== 场景 12：歌词行版本化缓存（同版本命中）==');
songLinesPayloads.set('song/lyrics-cache', [{ time: 1, rawText: '同库缓存行', endTime: null }]);
const cachedPrimarySongId = ref('song/lyrics-cache');
const cachedLyricsScope = effectScope();
const cachedLyrics = cachedLyricsScope.run(() => useSongLyrics({ primarySongId: cachedPrimarySongId }))!;
const songLineRequestsBeforeCache = songLineRequests;
const firstCachedLines = await cachedLyrics.ensureSongLines('song/lyrics-cache');
assert.equal(firstCachedLines[0]?.rawText, '同库缓存行');
assert.equal(songLineRequests, songLineRequestsBeforeCache + 1, '首次 ensure 应请求一次');
const requestsAfterFirstCachedLoad = songLineRequests;
const secondCachedLines = await cachedLyrics.ensureSongLines('song/lyrics-cache');
assert.equal(secondCachedLines[0]?.rawText, '同库缓存行');
assert.equal(songLineRequests, requestsAfterFirstCachedLoad, '版本未变时应命中缓存，不重复请求');
assert.equal(cachedLyrics.getSongLines('song/lyrics-cache')[0]?.rawText, '同库缓存行');
record('歌词行同版本缓存', `请求 ${requestsAfterFirstCachedLoad} 次 / 仍 ${songLineRequests} 次 → 命中缓存`);
cachedLyricsScope.stop();

// ── 场景 13：版本前进 → 旧行立即不可读，当前播放歌曲自动重取 ───────────────────
console.log('\n== 场景 13：歌词行换库自动重取 ==');
songLinesPayloads.set('song/lyrics-refetch', [{ time: 2, rawText: '旧库歌词行', endTime: null }]);
const refetchPrimarySongId = ref('song/lyrics-refetch');
const refetchLyricsScope = effectScope();
const refetchLyrics = refetchLyricsScope.run(() => useSongLyrics({ primarySongId: refetchPrimarySongId }))!;
await refetchLyrics.ensureSongLines('song/lyrics-refetch');
assert.equal(refetchLyrics.getSongLines('song/lyrics-refetch')[0]?.rawText, '旧库歌词行');
const requestsBeforeLyricsRevision = songLineRequests;
songLinesPayloads.set('song/lyrics-refetch', [{ time: 3, rawText: '新库歌词行', endTime: null }]);
applyLibraryUpdatedPayload({ revision: 12, tokenRevision: 12, reason: 'rebuild', impact: 'catalog' });
assert.deepEqual(refetchLyrics.getSongLines('song/lyrics-refetch'), [], '版本前进后旧歌词行立即不可读');
await waitForCondition(
  () => refetchLyrics.getSongLines('song/lyrics-refetch')[0]?.rawText === '新库歌词行',
  '版本前进后 primarySongId 应自动重取新歌词行'
);
assert.equal(songLineRequests, requestsBeforeLyricsRevision + 1, '换库后应为当前播放歌曲重新请求一次');
record('歌词行换库', `请求 ${songLineRequests} 次，显示「新库歌词行」`);
refetchLyricsScope.stop();

// ── 场景 14：旧版本在途响应返回 []、不写缓存，且旧收尾不删新请求 ───────────────
console.log('\n== 场景 14：歌词行旧版本在途响应被丢弃 ==');
songLinesPayloads.set('song/lyrics-stale', [{ time: 4, rawText: '旧库迟到歌词行', endTime: null }]);
const staleLyricsPrimarySongId = ref('');
const staleLyricsScope = effectScope();
const staleLyrics = staleLyricsScope.run(() => useSongLyrics({ primarySongId: staleLyricsPrimarySongId }))!;
const oldLyricsGate = createSongLinesGate('song/lyrics-stale');
const staleLyricsRequest = staleLyrics.ensureSongLines('song/lyrics-stale');
assert.ok(
  await Promise.race([
    oldLyricsGate.started.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 1000))
  ]),
  '旧版本歌词行请求应已进入门闸'
);

applyLibraryUpdatedPayload({ revision: 13, tokenRevision: 13, reason: 'rebuild', impact: 'catalog' });
songLinesPayloads.set('song/lyrics-stale', [{ time: 5, rawText: '新库歌词行', endTime: null }]);
const newLyricsGate = createSongLinesGate('song/lyrics-stale');
const newLyricsRequest = staleLyrics.ensureSongLines('song/lyrics-stale');
assert.ok(
  await Promise.race([
    newLyricsGate.started.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 1000))
  ]),
  '版本变化后同一 songId 应能启动新请求'
);
const requestsWithBothInFlight = songLineRequests;
const joinedLyricsRequest = staleLyrics.ensureSongLines('song/lyrics-stale');
assert.equal(songLineRequests, requestsWithBothInFlight, '同一 songId 的新在途请求仍应合并');

oldLyricsGate.release();
assert.deepEqual(await staleLyricsRequest, [], '旧版本响应必须返回 []');
assert.deepEqual(staleLyrics.getSongLines('song/lyrics-stale'), [], '旧版本响应不得写入缓存');
const rejoinedLyricsRequest = staleLyrics.ensureSongLines('song/lyrics-stale');
assert.equal(songLineRequests, requestsWithBothInFlight, '旧请求收尾不得删掉新请求的登记');

newLyricsGate.release();
assert.equal((await newLyricsRequest)[0]?.rawText, '新库歌词行');
assert.equal((await joinedLyricsRequest)[0]?.rawText, '新库歌词行');
assert.equal((await rejoinedLyricsRequest)[0]?.rawText, '新库歌词行');
assert.equal(staleLyrics.getSongLines('song/lyrics-stale')[0]?.rawText, '新库歌词行');
record('歌词行旧响应', `旧请求返回 []，新请求仍合并为 ${songLineRequests} 次`);
staleLyricsScope.stop();

// ── 场景 15：曲库变更后的后台自动重取失败，不得产生未处理 rejection ─────────────
console.log('\n== 场景 15：歌词行后台重取失败静默 ==');
const rejectedUnhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => rejectedUnhandled.push(reason);
process.on('unhandledRejection', onUnhandled);
songLinesPayloads.set('song/lyrics-refetch-fail', [{ time: 6, rawText: '旧行', endTime: null }]);
failingSongLineIds.add('song/lyrics-refetch-fail');
const failPrimarySongId = ref('song/lyrics-refetch-fail');
const failLyricsScope = effectScope();
const failLyrics = failLyricsScope.run(() => useSongLyrics({ primarySongId: failPrimarySongId }))!;
applyLibraryUpdatedPayload({ revision: 14, tokenRevision: 14, reason: 'rebuild', impact: 'catalog' });
await new Promise((resolve) => setTimeout(resolve, 300));
process.off('unhandledRejection', onUnhandled);
assert.deepEqual(rejectedUnhandled, [], '后台自动重取失败不得变成未处理 rejection');
assert.deepEqual(failLyrics.getSongLines('song/lyrics-refetch-fail'), [], '失败时不得写缓存');
record('歌词行后台重取失败', '无未处理 rejection，缓存保持空');
failingSongLineIds.delete('song/lyrics-refetch-fail');
failLyricsScope.stop();

// ── 场景 16：按影响类型失效（catalog / tokens / view）────────────────────────────
console.log('\n== 场景 16：按影响类型失效 ==');
const { useGrammarSidecar } = await import('../src/renderer/composables/useGrammarSidecar.js');

/** 记录每次缓存广播的域，用于断言「一次事件只广播一次、只作废该域」。 */
const broadcasts: Array<{ catalog: boolean; tokens: boolean }> = [];
const stopBroadcastRecorder = onCorpusChanged((change) => {
  broadcasts.push({ catalog: change.catalogChanged, tokens: change.tokensChanged });
});

const domainSongId = ref('song/domain');
songLinesPayloads.set('song/domain', [{ time: 12, rawText: '领域测试行', endTime: null }]);
const domainScope = effectScope();
const domain = domainScope.run(() => ({
  lyrics: useSongLyrics({ primarySongId: domainSongId }),
  metadata: useLyricsMetadata({ primarySongId: domainSongId }),
  grammar: useGrammarSidecar({ songId: domainSongId }),
  tokenization: useTokenization({
    playingSongId: ref('song/domain'),
    activeLyricIndex: ref(0),
    displayedSongLines: ref([{ time: 12, rawText: '领域测试行' }]),
    isTokenizationPanelVisible: ref(true)
  })
}))!;

await domain.lyrics.ensureSongLines('song/domain');
await domain.metadata.ensureLyricsMetadata('song/domain');
await domain.tokenization.fetchLineTokens('song/domain', 12);
await waitForCondition(() => domain.grammar.result.value?.status === 'ready', '语法结果应先就绪');
const linesBeforeTokens = songLineRequests;
const metadataBeforeTokens = lyricsMetadataRequests;
const grammarBeforeTokens = grammarRequests;
const tokensBeforeTokens = lineTokenRequests;
const tokenBeforeTokens = domain.tokenization.lineTokens.value?.tokens[0]?.base;

// tokens 事件（enrich 真实写入）：分词失效，歌词 / 元信息 / 语法保持可见且不重取。
applyLibraryUpdatedPayload({
  revision: getCorpusRevision(),
  tokenRevision: getTokenRevision() + 1,
  reason: 'enrich',
  impact: 'tokens'
});
assert.deepEqual(broadcasts.at(-1), { catalog: false, tokens: true }, 'tokens 事件只广播 token 域');
assert.equal(domain.lyrics.getSongLines('song/domain')[0]?.rawText, '领域测试行', 'tokens 事件不得清空歌词行');
assert.equal(
  domain.metadata.getLyricsMetadata('song/domain')?.entries[0]?.rawText,
  '元信息:song/domain',
  'tokens 事件不得清空歌词元信息'
);
assert.equal(domain.grammar.result.value?.status, 'ready', 'tokens 事件不得清空语法结果');
assert.equal(songLineRequests, linesBeforeTokens, 'tokens 事件不重取歌词行');
assert.equal(lyricsMetadataRequests, metadataBeforeTokens, 'tokens 事件不重取元信息');
assert.equal(grammarRequests, grammarBeforeTokens, 'tokens 事件不重取语法');
assert.equal(domain.tokenization.lineTokens.value?.tokens[0]?.base, tokenBeforeTokens, '可见分词内容不得清空');
await waitForCondition(() => lineTokenRequests > tokensBeforeTokens, 'tokens 事件后当前行分词应静默重取');
record('tokens 事件', `分词静默重取 ${lineTokenRequests - tokensBeforeTokens} 次，歌词/语法保持可见`);

// view 事件（时长 / metadata）：不推版本、不广播、不动任何缓存。
const revisionsBeforeView = { catalog: getCorpusRevision(), tokens: getTokenRevision() };
const broadcastsBeforeView = broadcasts.length;
const requestsBeforeView = {
  lines: songLineRequests,
  metadata: lyricsMetadataRequests,
  grammar: grammarRequests,
  tokens: lineTokenRequests
};
applyLibraryUpdatedPayload({
  revision: revisionsBeforeView.catalog,
  tokenRevision: revisionsBeforeView.tokens,
  reason: 'backfill-durations',
  impact: 'view'
});
assert.equal(broadcasts.length, broadcastsBeforeView, 'view 事件不得广播缓存失效');
assert.equal(getCorpusRevision(), revisionsBeforeView.catalog, 'view 事件不推进 catalog 版本');
assert.equal(getTokenRevision(), revisionsBeforeView.tokens, 'view 事件不推进 token 版本');
assert.equal(domain.lyrics.getSongLines('song/domain').length, 1, 'view 事件不作废歌词');
assert.equal(domain.grammar.result.value?.status, 'ready', 'view 事件不作废语法');
assert.equal(songLineRequests, requestsBeforeView.lines);
assert.equal(lyricsMetadataRequests, requestsBeforeView.metadata);
assert.equal(grammarRequests, requestsBeforeView.grammar);
assert.equal(lineTokenRequests, requestsBeforeView.tokens);
record('view 事件', '零广播、零版本推进、零重取');

// catalog 事件：两域一起推进，歌词 / 元信息 / 语法 / 分词全部失效（跨库硬失效不动摇）。
songLinesPayloads.set('song/domain', [{ time: 12, rawText: '新库领域行', endTime: null }]);
const requestsBeforeCatalog = {
  lines: songLineRequests,
  metadata: lyricsMetadataRequests,
  grammar: grammarRequests
};
const nextCatalog = getCorpusRevision() + 1;
const nextTokens = getTokenRevision() + 1;
applyLibraryUpdatedPayload({
  revision: nextCatalog,
  tokenRevision: nextTokens,
  reason: 'rebuild',
  impact: 'catalog'
});
assert.deepEqual(broadcasts.at(-1), { catalog: true, tokens: true }, 'catalog 事件同时广播两域');
assert.equal(
  domain.tokenization.lineTokens.value,
  null,
  'catalog 事件必须立即清掉可见分词，避免把旧歌词的分词贴到新投影上'
);
assert.equal(getCorpusRevision(), nextCatalog);
assert.equal(getTokenRevision(), nextTokens, 'catalog 必须同时推进 token 版本（否则分词串库）');
assert.deepEqual(domain.lyrics.getSongLines('song/domain'), [], 'catalog 事件必须硬失效旧歌词');
assert.equal(domain.metadata.getLyricsMetadata('song/domain'), null, 'catalog 事件必须硬失效旧元信息');
await waitForCondition(() => domain.grammar.result.value?.status === 'ready', 'catalog 事件后语法应重取完成');
assert.ok(grammarRequests > requestsBeforeCatalog.grammar, 'catalog 事件必须重取语法');
await waitForCondition(
  () => domain.lyrics.getSongLines('song/domain')[0]?.rawText === '新库领域行',
  'catalog 事件后当前歌曲歌词应自动重取'
);
assert.ok(songLineRequests > requestsBeforeCatalog.lines);
record('catalog 事件', `两域推进（${nextCatalog}/${nextTokens}），歌词/元信息/语法全部重取`);

// 同一事件只广播一次：相同 revision 的重复载荷不再触发缓存作废。
const broadcastsBeforeDuplicate = broadcasts.length;
applyLibraryUpdatedPayload({
  revision: nextCatalog,
  tokenRevision: nextTokens,
  reason: 'rebuild',
  impact: 'catalog'
});
assert.equal(broadcasts.length, broadcastsBeforeDuplicate, '相同版本的重复事件不得再广播');
record('重复事件', '相同 revision/tokenRevision 不再广播');

domainScope.stop();

// ── 场景 17：探测同时收敛两域（事件丢失）──────────────────────────────────────
console.log('\n== 场景 17：探测分别收敛两域 ==');
const catalogBeforeProbe = getCorpusRevision();
backendRevision = catalogBeforeProbe;
backendTokenRevision = getTokenRevision() + 5; // 只丢了 token 事件
const broadcastsBeforeProbe = broadcasts.length;
assert.equal(await syncCorpusRevision(), true, '探测应发现 token 版本前进');
assert.deepEqual(broadcasts.at(-1), { catalog: false, tokens: true }, '只广播实际前进的域');
assert.equal(getCorpusRevision(), catalogBeforeProbe, 'catalog 未前进不得误作废歌词');
assert.equal(getTokenRevision(), backendTokenRevision);
assert.equal(broadcasts.length, broadcastsBeforeProbe + 1);

// 再来一次 catalog 前进：主进程在 catalog 事件里两域一起推进（与 libraryEvents 一致）。
backendRevision = catalogBeforeProbe + 2;
backendTokenRevision = getTokenRevision() + 2;
assert.equal(await syncCorpusRevision(), true, '探测应发现 catalog 版本前进');
assert.deepEqual(broadcasts.at(-1), { catalog: true, tokens: true }, 'catalog 前进同时收敛两域');
assert.equal(getCorpusRevision(), backendRevision);
assert.equal(getTokenRevision(), backendTokenRevision, 'token 版本不得因 catalog 前进被压低');
assert.equal(await syncCorpusRevision(), false, '版本未变时探测不广播');
record('探测双域', `catalog ${getCorpusRevision()} / token ${getTokenRevision()}，版本未变不广播`);
stopBroadcastRecorder();

// ── 场景 18：useDerivedDataRefresh 事件接线（view 只刷列表、catalog/tokens 才重取派生页）──
console.log('\n== 场景 18：事件接线按影响类型分流 ==');
let derivedListener: ((payload: LibraryUpdatedPayloadLike) => void) | null = null;
interface LibraryUpdatedPayloadLike {
  revision: number;
  tokenRevision?: number;
  reason: string;
  impact?: 'catalog' | 'tokens' | 'view';
}
globalThis.window = {
  okashi: {
    onLibraryUpdated(callback: (payload: LibraryUpdatedPayloadLike) => void) {
      derivedListener = callback;
      return () => undefined;
    }
  }
} as unknown as { okashi: Record<string, unknown> };

const derivedCalls = { refreshSongs: 0, loadWordStats: 0, refreshSearch: 0 };
const derivedRenderer = createRenderer({
  createElement: (type) => ({ type }),
  createText: (text) => ({ text }),
  createComment: (text) => ({ comment: text }),
  setText: () => {},
  setElementText: () => {},
  insert: () => {},
  remove: () => {},
  parentNode: () => null,
  nextSibling: () => null,
  patchProp: () => {},
  querySelector: () => null,
  setScopeId: () => {},
  cloneNode: (node) => node,
  insertStaticContent: () => null
});
const DerivedFixture = defineComponent({
  setup() {
    useDerivedDataRefresh({
      currentView: ref('word-stats'),
      isRebuilding: ref(false),
      playbackQueue: ref([]),
      wordStatsScope: ref('library'),
      wordStatsLanguage: ref('ja'),
      wordStatsPosFilter: ref('content'),
      wordStatsSort: ref('songCount'),
      wordStatsInitial: ref(null),
      wordStatsSingleOnly: ref(false),
      currentMediaSongId: ref(''),
      loadWordStats: () => {
        derivedCalls.loadWordStats += 1;
      },
      loadMoreWordStats: () => undefined,
      invalidatePlaylistWordStatsCache: () => undefined,
      invalidateMediaWordStatsCache: () => undefined,
      refreshSongs: () => {
        derivedCalls.refreshSongs += 1;
      },
      refreshSearchAfterRemoteDelete: () => {
        derivedCalls.refreshSearch += 1;
      }
    });
    return () => h('div');
  }
});
derivedRenderer.createApp(DerivedFixture).mount({});
assert.ok(derivedListener, '必须注册 onLibraryUpdated');

derivedListener({
  revision: getCorpusRevision(),
  tokenRevision: getTokenRevision(),
  reason: 'metadata',
  impact: 'view'
});
assert.equal(derivedCalls.refreshSongs, 1, 'view 事件仍刷新歌曲列表');
assert.equal(derivedCalls.loadWordStats, 0, 'view 事件不得重取词频统计');

derivedListener({
  revision: getCorpusRevision(),
  tokenRevision: getTokenRevision() + 1,
  reason: 'enrich',
  impact: 'tokens'
});
assert.equal(derivedCalls.refreshSongs, 2, 'tokens 事件也刷新歌曲列表');
assert.equal(derivedCalls.loadWordStats, 1, 'tokens 事件重取当前词频统计');

derivedListener({
  revision: getCorpusRevision() + 1,
  tokenRevision: getTokenRevision() + 1,
  reason: 'remote-delete',
  impact: 'catalog'
});
assert.equal(derivedCalls.refreshSongs, 3);
assert.equal(derivedCalls.loadWordStats, 2, 'catalog 事件重取当前词频统计');
assert.equal(derivedCalls.refreshSearch, 1, 'remote-delete 仍触发搜索刷新');
record('事件接线', `view 只刷列表；tokens/catalog 重取统计；remote-delete 刷新搜索`);

// ── 场景 19：歌词行请求超时 → 自动重发一次；两次超时才报错 ─────────────────────
console.log('\n== 场景 19：歌词行请求超时与重发 ==');
songLinesPayloads.set('song/lyrics-timeout-retry', [{ time: 20, rawText: '重发成功行', endTime: null }]);
const retryGate = createSongLinesGate('song/lyrics-timeout-retry');
const retryPrimary = ref('');
const retryScope = effectScope();
const retryLyrics = retryScope.run(() => useSongLyrics({ primarySongId: retryPrimary, timeoutMs: 20 }))!;
const songLineRequestsBeforeRetry = songLineRequests;
const retriedRequest = retryLyrics.ensureSongLines('song/lyrics-timeout-retry');
assert.ok(
  await Promise.race([
    retryGate.started.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 1000))
  ]),
  '首次歌词行请求应进入挂起门闸'
);
const retriedLines = await retriedRequest;
assert.equal(retriedLines[0]?.rawText, '重发成功行');
assert.equal(songLineRequests, songLineRequestsBeforeRetry + 2, '超时后应自动重发一次');
assert.equal(retryLyrics.getSongLinesError('song/lyrics-timeout-retry'), '', '重发成功后不得留错误');
assert.equal(retryLyrics.isLoadingSongLines('song/lyrics-timeout-retry'), false, '收尾后必须清加载态');
retryScope.stop();

const doubleGateOne = createSongLinesGate('song/lyrics-timeout-fail');
const doubleGateTwo = createSongLinesGate('song/lyrics-timeout-fail');
const doublePrimary = ref('');
const doubleScope = effectScope();
const doubleLyrics = doubleScope.run(() => useSongLyrics({ primarySongId: doublePrimary, timeoutMs: 20 }))!;
const requestsBeforeDoubleTimeout = songLineRequests;
const doubleTimeoutRequest = doubleLyrics.ensureSongLines('song/lyrics-timeout-fail');
assert.ok(
  await Promise.race([
    doubleGateOne.started.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 1000))
  ]),
  '首次请求应进入挂起门闸'
);
await assert.rejects(doubleTimeoutRequest, /加载歌词时间轴超时/);
assert.ok(
  await Promise.race([
    doubleGateTwo.started.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 1000))
  ]),
  '超时后必须真的发出第二次请求'
);
assert.equal(songLineRequests, requestsBeforeDoubleTimeout + 2, '只自动重发一次');
assert.equal(doubleLyrics.getSongLinesError('song/lyrics-timeout-fail'), '加载歌词时间轴超时');
assert.deepEqual(doubleLyrics.getSongLines('song/lyrics-timeout-fail'), [], '两次超时不得写缓存');
assert.equal(doubleLyrics.isLoadingSongLines('song/lyrics-timeout-fail'), false);

songLinesPayloads.set('song/lyrics-timeout-fail', [{ time: 21, rawText: '恢复行', endTime: null }]);
const recoveredLines = await doubleLyrics.ensureSongLines('song/lyrics-timeout-fail');
assert.equal(recoveredLines[0]?.rawText, '恢复行');
assert.equal(songLineRequests, requestsBeforeDoubleTimeout + 3, '失败后再次 ensure 必须发新请求（不被死登记钉住）');
assert.equal(doubleLyrics.getSongLinesError('song/lyrics-timeout-fail'), '', '成功重取后清掉错误');
doubleScope.stop();

failingSongLineIds.add('song/lyrics-http-500');
const httpFailPrimary = ref('');
const httpFailScope = effectScope();
const httpFailLyrics = httpFailScope.run(() => useSongLyrics({ primarySongId: httpFailPrimary, timeoutMs: 20 }))!;
const requestsBeforeHttpFail = songLineRequests;
await assert.rejects(httpFailLyrics.ensureSongLines('song/lyrics-http-500'), /加载歌词时间轴失败/);
assert.equal(songLineRequests, requestsBeforeHttpFail + 1, 'HTTP 错误不得自动重发');
assert.equal(httpFailLyrics.getSongLinesError('song/lyrics-http-500'), '加载歌词时间轴失败');
assert.equal(httpFailLyrics.isLoadingSongLines('song/lyrics-http-500'), false);
failingSongLineIds.delete('song/lyrics-http-500');
httpFailScope.stop();
record('歌词行超时', '首发挂起 → 重发成功；两次失败进错误态且可再次请求；HTTP 500 不重发');

// ── 场景 20：歌词元信息同形（超时重发 / 两次失败 / HTTP 错误不重发）─────────────
console.log('\n== 场景 20：歌词元信息超时与重发 ==');
hangingLyricsMetadataIds.set('song/meta-timeout-retry', 1);
lyricsMetadataPayloads.set('song/meta-timeout-retry', makeLyricsMetadata('song/meta-timeout-retry', '重发后的元信息'));
const metaRetryPrimary = ref('');
const metaRetryScope = effectScope();
const metaRetry = metaRetryScope.run(() => useLyricsMetadata({ primarySongId: metaRetryPrimary, timeoutMs: 20 }))!;
const metaRequestsBeforeRetry = lyricsMetadataRequests;
const metaRetried = await metaRetry.ensureLyricsMetadata('song/meta-timeout-retry');
assert.equal(metaRetried?.entries?.[0]?.rawText, '重发后的元信息');
assert.equal(lyricsMetadataRequests, metaRequestsBeforeRetry + 2, '元信息超时后也应自动重发一次');
assert.equal(metaRetry.getLyricsMetadataError('song/meta-timeout-retry'), '');
assert.equal(metaRetry.isLoadingLyricsMetadata('song/meta-timeout-retry'), false);
metaRetryScope.stop();

hangingLyricsMetadataIds.set('song/meta-timeout-fail', 2);
const metaFailPrimary = ref('');
const metaFailScope = effectScope();
const metaFail = metaFailScope.run(() => useLyricsMetadata({ primarySongId: metaFailPrimary, timeoutMs: 20 }))!;
const metaRequestsBeforeFail = lyricsMetadataRequests;
assert.equal(await metaFail.ensureLyricsMetadata('song/meta-timeout-fail'), null);
assert.equal(lyricsMetadataRequests, metaRequestsBeforeFail + 2, '元信息只自动重发一次');
assert.equal(metaFail.getLyricsMetadataError('song/meta-timeout-fail'), '加载歌词元信息超时');
assert.equal(metaFail.getLyricsMetadata('song/meta-timeout-fail'), null);
assert.equal(metaFail.isLoadingLyricsMetadata('song/meta-timeout-fail'), false);

const recoveredMetadata = await metaFail.ensureLyricsMetadata('song/meta-timeout-fail');
assert.equal(recoveredMetadata?.entries?.[0]?.rawText, '元信息:song/meta-timeout-fail');
assert.equal(lyricsMetadataRequests, metaRequestsBeforeFail + 3, '失败后再次 ensure 必须发新请求');
assert.equal(metaFail.getLyricsMetadataError('song/meta-timeout-fail'), '');
metaFailScope.stop();

failingLyricsMetadataIds.add('song/meta-http-500');
const httpMetaPrimary = ref('');
const httpMetaScope = effectScope();
const httpMeta = httpMetaScope.run(() => useLyricsMetadata({ primarySongId: httpMetaPrimary, timeoutMs: 20 }))!;
const metaRequestsBeforeHttpFail = lyricsMetadataRequests;
assert.equal(await httpMeta.ensureLyricsMetadata('song/meta-http-500'), null);
assert.equal(lyricsMetadataRequests, metaRequestsBeforeHttpFail + 1, '元信息 HTTP 错误不得重发');
assert.equal(httpMeta.getLyricsMetadataError('song/meta-http-500'), '加载歌词元信息失败');
failingLyricsMetadataIds.delete('song/meta-http-500');
httpMetaScope.stop();
record('元信息超时', '与歌词行对称：重发一次 / 失败可恢复 / HTTP 错误不重发');

console.log(
  '\n全部断言通过。曲库版本号最终为',
  getCorpusRevision(),
  '；假后端累计收到',
  statsRequests,
  '次统计请求、',
  songLineRequests,
  '次歌词行请求。'
);
void libraryPathOf;
