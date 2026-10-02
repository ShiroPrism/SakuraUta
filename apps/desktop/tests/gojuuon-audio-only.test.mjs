/**
 * 缺陷 A —— 五十音词面板只呈现**音频条目**（R1 / AC1）。
 *
 * 真因：`useGojuuon.fetchWordLyrics` 曾把 `/api/search` 返回的组**原样**用来并行发
 * `/api/song-lines`，其中混着视频条目，而 `/api/audio-file` 对视频条目按契约返回 404
 * （ADR-0027）—— 点它的行必然落进"什么都没播"的路径。本版在取数面按
 * `GroupedSearchResult.mediaKind` 过滤（口径与曲库列表 `WHERE media_kind='audio'` 一致）。
 *
 * **环境无关**：stub `globalThis.fetch`（夹具 `/api/search` + `/api/song-lines`），
 * 不连 dev 实例、不碰真实曲库。断言三件事：
 * ① 展开单词后 `groups` 只剩音频；② 对视频组**没有**发 `/api/song-lines`（省下的
 * 请求数本身就是断言）；③ 音频组照常拿到 lines。
 * 运行：`pnpm check:renderer`（根入口）或 `pnpm --filter @okashi/desktop test:renderer`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const AUDIO_1 = 'Artist One - Audio Song A.flac';
const AUDIO_2 = 'Artist Two - Audio Song B.mp3';
const VIDEO_1 = 'video:[SweetSub] Some Anime - 01.mkv';

const LINES_BY_SONG = {
  [AUDIO_1]: [
    { time: 12.5, rawText: 'さくら 咲いた' },
    { time: 16.2, rawText: 'かぐや姫の' }
  ],
  [AUDIO_2]: [{ time: 3.4, rawText: 'さくらの詩' }]
};

const hit = (songId, mediaKind, time) => ({
  songId,
  time,
  rawText: 'さくら',
  mediaKind,
  matched: true,
  surface: 'さくら',
  base: '桜',
  tokens: []
});

const MIXED_RESULTS = [
  { songId: AUDIO_1, mediaKind: 'audio', hits: [hit(AUDIO_1, 'audio', 12.5)] },
  { songId: VIDEO_1, mediaKind: 'video', hits: [hit(VIDEO_1, 'video', 30.0)] },
  { songId: AUDIO_2, mediaKind: 'audio', hits: [hit(AUDIO_2, 'audio', 3.4)] }
];

const VIDEO_ONLY_RESULTS = [{ songId: VIDEO_1, mediaKind: 'video', hits: [hit(VIDEO_1, 'video', 30.0)] }];

// ---------------------------------------------------------------- fetch 夹具（必须在 import composable 之前装好）

let searchResults = MIXED_RESULTS;
let searchRequests = 0;
let songLineRequests = [];

const jsonResponse = (payload) => ({
  ok: true,
  status: 200,
  json: async () => payload
});

globalThis.fetch = async (input) => {
  const url = String(input);
  if (url.includes('/api/search')) {
    searchRequests += 1;
    return jsonResponse({ results: searchResults });
  }
  if (url.includes('/api/song-lines')) {
    const songId = new URL(url).searchParams.get('songId');
    songLineRequests.push(songId);
    return jsonResponse({ lines: LINES_BY_SONG[songId] ?? [] });
  }
  throw new Error(`测试夹具未登记的端点: ${url}`);
};

const { useGojuuon } = await import('../src/renderer/composables/useGojuuon.ts');

/** 展开单词（toggleWord 是 fire-and-forget），等惰性加载落缓存。 */
const expandWord = async (word) => {
  searchRequests = 0;
  songLineRequests = [];
  const gojuuon = useGojuuon({ onStopPlayback: () => {} });
  gojuuon.toggleWord(word);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    const lyrics = gojuuon.getWordLyrics(word);
    if (lyrics) {
      return lyrics;
    }
    const error = gojuuon.lyricsErrors.value[word];
    if (error) {
      throw new Error(`夹具取数失败: ${error}`);
    }
  }
  throw new Error('等待歌词句加载超时');
};

// ---------------------------------------------------------------- AC1 三条

test('AC1-①: 展开单词后 groups 只剩音频条目（video: 组一个都不许有）', async () => {
  searchResults = MIXED_RESULTS;
  const lyrics = await expandWord('さくら');
  assert.deepEqual(
    lyrics.groups.map((group) => group.songId),
    [AUDIO_1, AUDIO_2],
    '顺序保持搜索结果原序，但视频组必须被滤掉'
  );
  assert.ok(
    !lyrics.groups.some((group) => group.mediaKind === 'video'),
    'groups 不得含任何 video 条目（GojuuonWordItem 直接 v-for 它）'
  );
});

test('AC1-②: 对视频组没有发 /api/song-lines 请求（省下的请求数即断言）', async () => {
  searchResults = MIXED_RESULTS;
  await expandWord('さくら');
  assert.equal(searchRequests, 1, '取数只有一次 /api/search（过滤是客户端做的，不加查询参数）');
  assert.ok(!songLineRequests.includes(VIDEO_1), `不得为视频组请求歌词行: ${songLineRequests.join(', ')}`);
  assert.equal(songLineRequests.length, 2, '2 个音频组 ⇒ 恰好 2 次 song-lines，视频组的 N 次被省掉');
  assert.deepEqual([...songLineRequests].sort(), [AUDIO_1, AUDIO_2].sort());
});

test('AC1-③: 音频组照常拿到歌词行；linesBySong 不含视频歌', async () => {
  searchResults = MIXED_RESULTS;
  const lyrics = await expandWord('さくら');
  assert.deepEqual(lyrics.linesBySong[AUDIO_1], LINES_BY_SONG[AUDIO_1]);
  assert.deepEqual(lyrics.linesBySong[AUDIO_2], LINES_BY_SONG[AUDIO_2]);
  assert.equal(lyrics.linesBySong[VIDEO_1], undefined);
});

test('AC1-④: 只含视频条目的词 —— groups 为空、零次 song-lines 请求、不报错', async () => {
  searchResults = VIDEO_ONLY_RESULTS;
  const lyrics = await expandWord('さくら');
  assert.deepEqual(lyrics.groups, []);
  assert.deepEqual(lyrics.linesBySong, {});
  assert.equal(songLineRequests.length, 0);
});
