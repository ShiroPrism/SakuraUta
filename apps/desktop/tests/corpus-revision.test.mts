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
import { effectScope, ref } from 'vue';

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
  return { entries, totalSongs: 2, totalCount: 100, totalWords: entries.length, pathOf: path } as Payload;
}

const libraryPathOf = (payload: unknown): string => (payload as { pathOf?: string }).pathOf ?? '';

/** 最小 window stub：不驱动数据（数据走 fetch），只为事件订阅类代码的可选链留一个对象。 */
(globalThis as unknown as { window: { okashi: Record<string, unknown> } }).window = { okashi: {} };

const jsonResponse = (data: unknown): Response =>
  new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

// 假后端：桩掉 HTTP 业务通道（apiClient 走 fetch）。请求计数与门闸语义与原 window.okashi stub 一致。
(globalThis as unknown as { fetch: typeof fetch }).fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes('/api/word-stats')) {
    statsRequests += 1;
    if (fetchGate) {
      await fetchGate;
    }
    return jsonResponse(libraryPayload);
  }
  if (url.includes('/api/library-revision')) {
    return jsonResponse({ revision: backendRevision });
  }
  if (url.includes('/api/lyrics-metadata')) {
    lyricsMetadataRequests += 1;
    const songId = new URL(url).searchParams.get('songId') ?? '';
    if (songId === gatedLyricsMetadataSongId) {
      waitForLyricsMetadataStart?.();
      waitForLyricsMetadataStart = null;
      await new Promise<void>((resolve) => {
        releaseLyricsMetadata = resolve;
      });
    }
    return jsonResponse(lyricsMetadataPayloads.get(songId) ?? makeLyricsMetadata(songId, `元信息:${songId}`));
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
const { applyCorpusRevision, applyLibraryUpdatedPayload, getCorpusRevision, syncCorpusRevision } =
  await import('../src/renderer/composables/useLibraryRevision.js');

const wordStats = useWordStats();
const firstWord = (): string => wordStats.stats.value[0]?.word ?? '(空)';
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
await wordStats.loadStats('library', 'content');
let requestsAfterFirstLoad = statsRequests;
await wordStats.loadStats('library', 'content');
assert.equal(statsRequests, requestsAfterFirstLoad, '版本未变时应命中缓存，不重复请求');
assert.equal(firstWord(), '君');
record('首次加载 / 二次加载', `请求 ${requestsAfterFirstLoad} 次 / 仍 ${requestsAfterFirstLoad} 次 → 命中缓存`);

// ── 场景 1b：媒体范围缓存按 mediaSongId 归属，切歌清空旧结果并在新请求前清屏 ─────────
console.log('\n== 场景 1b：当前歌曲范围缓存按媒体身份归属 ==');
let mediaResponseSongId = '';
const originalFetch = globalThis.fetch;
(globalThis as unknown as { fetch: typeof fetch }).fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (!url.includes('/api/word-stats')) {
    return originalFetch(input);
  }
  statsRequests += 1;
  mediaResponseSongId = new URL(url).searchParams.get('songId') ?? '';
  if (fetchGate) {
    await fetchGate;
  }
  return jsonResponse(makeLibrary('F:/music/jp', [mediaResponseSongId || '無']));
}) as typeof fetch;

await wordStats.loadStats('media', 'content', undefined, 'tokenCount', 'song/a');
assert.equal(mediaResponseSongId, 'song/a');
assert.equal(firstWord(), 'song/a');
const mediaRequestsAfterFirst = statsRequests;
await wordStats.loadStats('media', 'content', undefined, 'tokenCount', 'song/a');
assert.equal(statsRequests, mediaRequestsAfterFirst, '同一 mediaSongId 命中缓存');

wordStats.invalidateMediaCache();
let releaseMediaFetch: () => void = () => undefined;
fetchGate = new Promise<void>((resolve) => {
  releaseMediaFetch = resolve;
});
const staleMediaRequest = wordStats.loadStats('media', 'content', undefined, 'tokenCount', 'song/a');
assert.equal(wordStats.stats.value.length, 0, '切到新媒体前，加载态不得保留上一首的词表');
const freshMediaRequest = wordStats.loadStats('media', 'content', undefined, 'tokenCount', 'song/b');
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
await wordStats.loadStats('library', 'content');
assert.equal(statsRequests, requestsAfterFirstLoad, '无版本信号时不会重新请求（复现原 bug）');
assert.equal(firstWord(), '君', '展示的仍是旧库 D:/Music/jp 的词条');
record('换库后再次进入', `请求仍 ${statsRequests} 次，榜首仍是旧库的「${firstWord()}」← 原 bug`);

// ── 场景 3：重建完成事件到达 → 缓存作废并取到新库数据 ─────────────────────────
console.log('\n== 场景 3：曲库变更事件到达（rebuild）==');
applyLibraryUpdatedPayload({ revision: backendRevision, reason: 'rebuild' });
assert.equal(getCorpusRevision(), 1, '事件里的版本号被采纳');
await wordStats.loadStats('library', 'content');
assert.equal(statsRequests, requestsAfterFirstLoad + 1, '版本前进后必须重新请求');
assert.equal(firstWord(), '痛い', '展示新库 F:/music/jp 的词条');
record('事件后重新进入', `请求 ${statsRequests} 次，榜首「${firstWord()}」← 已切到新库`);

// ── 场景 4：事件丢失，靠进入页面时的主动探测兜底 ──────────────────────────────
console.log('\n== 场景 4：事件丢失 + 进入页面时主动探测 ==');
libraryPayload = makeLibrary('F:/music/jp', ['風']);
backendRevision = 2; // 主进程已前进，但 renderer 没收到事件
const requestsBeforeProbe = statsRequests;
await wordStats.loadStats('library', 'content');
assert.equal(statsRequests, requestsBeforeProbe, '（探测前）事件丢失 → 仍命中缓存');
const moved = await syncCorpusRevision(); // App.vue 进入页面前调用
assert.equal(moved, true, '探测发现版本前进');
await wordStats.loadStats('library', 'content');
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
const inflight = wordStats.loadStats('library', 'content');
applyLibraryUpdatedPayload({ revision: 3, reason: 'enrich' }); // 拉取途中版本又前进
const requestsBeforeRelease = statsRequests;
releaseFetch();
await inflight;
fetchGate = null;
assert.equal(firstWord(), '風', '版本已变的半截响应不上屏');
await wordStats.loadStats('library', 'content');
assert.equal(statsRequests, requestsBeforeRelease + 1, '半截响应没有进缓存（否则这里不会再请求）');
assert.equal(firstWord(), '雪');
record('在途变更', `丢弃半截响应 → 重新请求 ${statsRequests} 次，榜首「${firstWord()}」`);

// ── 场景 6：迟到事件（版本号小于已知版本）不误作废缓存 ────────────────────────
console.log('\n== 场景 6：迟到事件不误作废 ==');
const requestsBeforeLateEvent = statsRequests;
applyLibraryUpdatedPayload({ revision: 2, reason: 'index' });
assert.equal(getCorpusRevision(), 3, '版本不回退');
await wordStats.loadStats('library', 'content');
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
applyLibraryUpdatedPayload({ revision: 4, reason: 'rebuild' });
await tokenization.fetchLineTokens('song/a', 12);
assert.equal(lineTokenRequests, requestsAfterTokensFirst + 1, '版本前进后必须重新请求分词行');
assert.equal(tokenization.lineTokens.value?.tokens[0]?.base, '歌');
record(
  '分词行缓存',
  `版本前进 → 请求 ${lineTokenRequests} 次，首词「${tokenization.lineTokens.value?.tokens[0]?.base}」`
);

// ── 场景 8：版本单调性 ────────────────────────────────────────────────────────
console.log('\n== 场景 8：版本单调性 ==');
assert.equal(applyCorpusRevision(4), false, '相同版本不触发作废');
assert.equal(applyCorpusRevision(1), false, '更小版本不回退');
assert.equal(applyCorpusRevision(9), true, '更大版本被采纳');
record('单调性', `当前版本 ${getCorpusRevision()}（4/1 被忽略，9 被采纳）`);

// ── 场景 9：主进程侧契约（libraryEvents）────────────────────────────────────────
console.log('\n== 场景 9：主进程事件契约 ==');
const libraryEvents = await import('../src/main/services/libraryEvents.js');
const received: Array<{ revision: number; reason: string }> = [];
const unsubscribe = libraryEvents.onLibraryUpdated((payload) => {
  received.push({ revision: payload.revision, reason: payload.reason });
});
assert.equal(libraryEvents.getLibraryRevision(), 0, '初始版本为 0');
libraryEvents.emitLibraryUpdated('rebuild');
libraryEvents.emitLibraryUpdated('enrich');
unsubscribe();
libraryEvents.emitLibraryUpdated('index'); // 退订后不再收到
assert.deepEqual(received, [
  { revision: 1, reason: 'rebuild' },
  { revision: 2, reason: 'enrich' }
]);
assert.equal(libraryEvents.getLibraryRevision(), 3, '版本随事件单调递增');
record('主进程事件', `revision 0→3，载荷 reason 透传（rebuild/enrich/index）`);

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
applyLibraryUpdatedPayload({ revision: 10, reason: 'rebuild' });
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
applyLibraryUpdatedPayload({ revision: 11, reason: 'rebuild' });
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
applyLibraryUpdatedPayload({ revision: 12, reason: 'rebuild' });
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

applyLibraryUpdatedPayload({ revision: 13, reason: 'rebuild' });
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
applyLibraryUpdatedPayload({ revision: 14, reason: 'rebuild' });
await new Promise((resolve) => setTimeout(resolve, 300));
process.off('unhandledRejection', onUnhandled);
assert.deepEqual(rejectedUnhandled, [], '后台自动重取失败不得变成未处理 rejection');
assert.deepEqual(failLyrics.getSongLines('song/lyrics-refetch-fail'), [], '失败时不得写缓存');
record('歌词行后台重取失败', '无未处理 rejection，缓存保持空');
failingSongLineIds.delete('song/lyrics-refetch-fail');
failLyricsScope.stop();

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
