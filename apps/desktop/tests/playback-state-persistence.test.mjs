import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computed, nextTick, ref } from 'vue';
import {
  PLAYBACK_STATE_STORAGE_KEY,
  parsePlaybackState,
  sliceQueueForQuota,
  usePlaybackStatePersistence,
  writePlaybackStateToStorage
} from '../src/renderer/composables/usePlaybackStatePersistence.ts';
import { useAudioPlayer } from '../src/renderer/composables/useAudioPlayer.ts';
import { usePlaybackQueue } from '../src/renderer/composables/usePlaybackQueue.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');

function installMockLocalStorage() {
  const original = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    key(index) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key) {
      store.delete(key);
    },
    setItem(key, value) {
      store.set(key, String(value));
    }
  };
  return {
    store,
    restore() {
      if (original === undefined) {
        delete globalThis.localStorage;
      } else {
        globalThis.localStorage = original;
      }
    }
  };
}

function makeHitQueue(count = 3) {
  return {
    mode: 'hits',
    source: { kind: 'search', label: '搜索结果 · 桜' },
    entries: Array.from({ length: count }, (_, idx) => ({
      mode: 'hits',
      songId: `Artist - Song ${idx}`,
      songTitle: `Song ${idx}`,
      time: 10 + idx * 5,
      rawText: `桜ライン ${idx}`,
      mediaKind: 'audio',
      audioSource: idx === 0 ? 'youtube' : 'local',
      tokens: [{ surface: '桜', base: '桜', reading: 'さくら', pos: '名詞', lang: 'ja', matched: true }]
    })),
    pager: {
      word: '桜',
      mode: 'vocabulary',
      mediaFilter: 'all',
      nextCursor: 'cursor-2',
      hasMore: true,
      totalHits: 50,
      revision: 12
    }
  };
}

test('parsePlaybackState 与 writePlaybackStateToStorage：完整往返与合法范围钳位', () => {
  const state = {
    version: 1,
    volume: 0,
    playbackRate: 1.5,
    currentMedia: {
      mediaKind: 'audio',
      songId: 'Artist - Song 1',
      hitTime: 15,
      currentTime: 42.75,
      duration: 210
    },
    queue: makeHitQueue(2),
    currentQueueIndex: 1
  };

  let written = '';
  const ok = writePlaybackStateToStorage(
    {
      setItem: (_k, value) => {
        written = value;
      }
    },
    state
  );
  assert.equal(ok, true);

  const parsed = parsePlaybackState(written);
  assert.deepEqual(parsed, state);

  // 边界与非法输入防护
  assert.equal(parsePlaybackState(null), null);
  assert.equal(parsePlaybackState('{bad json'), null);
  assert.equal(parsePlaybackState(JSON.stringify({ version: 2 })), null);

  const clamped = parsePlaybackState(
    JSON.stringify({
      version: 1,
      volume: 2.5,
      playbackRate: 4.2,
      currentMedia: {
        mediaKind: 'video',
        songId: 'video:demo.mp4',
        hitTime: -3,
        currentTime: 12,
        duration: 100
      },
      queue: {
        mode: 'tracks',
        source: { kind: 'library', label: '歌曲 · 整个曲库' },
        entries: [
          {
            mode: 'tracks',
            songId: 'video:demo.mp4',
            title: 'demo',
            artist: '',
            album: '',
            durationSec: 100,
            playable: true
          }
        ]
      },
      currentQueueIndex: 99
    })
  );
  assert.equal(clamped?.volume, 1);
  assert.equal(clamped?.playbackRate, 2);
  assert.equal(clamped?.currentMedia?.mediaKind, 'video');
  assert.equal(clamped?.currentMedia?.hitTime, 0);
  assert.equal(clamped?.currentQueueIndex, -1);
});

test('writePlaybackStateToStorage：遇到 QuotaExceededError 时按窗口切片再退化保底', () => {
  const bigQueue = makeHitQueue(20);
  const fullState = {
    version: 1,
    volume: 0.6,
    playbackRate: 1.2,
    currentMedia: {
      mediaKind: 'audio',
      songId: 'Artist - Song 10',
      hitTime: 60,
      currentTime: 63.5,
      duration: 200
    },
    queue: bigQueue,
    currentQueueIndex: 10
  };

  const sliced = sliceQueueForQuota(bigQueue, 10, 6);
  assert.equal(sliced.queue.entries.length, 6);
  assert.equal(sliced.queue.entries[sliced.currentQueueIndex]?.songId, 'Artist - Song 10');
  assert.equal(sliced.queue.mode === 'hits' ? sliced.queue.pager?.nextCursor : null, 'cursor-2');

  // 第一次失败，第二次（切片后）成功
  let attempts = 0;
  let saved = '';
  const okSliced = writePlaybackStateToStorage(
    {
      setItem: (_k, value) => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('QuotaExceededError');
        }
        saved = value;
      }
    },
    fullState,
    6
  );
  assert.equal(okSliced, true);
  assert.equal(attempts, 2);
  const parsedSliced = parsePlaybackState(saved);
  assert.equal(parsedSliced?.queue?.entries.length, 6);
  assert.equal(parsedSliced?.queue?.entries[parsedSliced.currentQueueIndex]?.songId, 'Artist - Song 10');

  // 前两次均失败，退化为仅保留当前媒体与输出设置
  let fallbackSaved = '';
  const okMinimal = writePlaybackStateToStorage(
    {
      setItem: (_k, value) => {
        const parsed = JSON.parse(value);
        if (parsed.queue !== null) {
          throw new Error('QuotaExceededError');
        }
        fallbackSaved = value;
      }
    },
    fullState,
    6
  );
  assert.equal(okMinimal, true);
  const parsedMinimal = parsePlaybackState(fallbackSaved);
  assert.equal(parsedMinimal?.queue, null);
  assert.equal(parsedMinimal?.currentMedia?.songId, 'Artist - Song 10');
  assert.equal(parsedMinimal?.volume, 0.6);
  assert.equal(parsedMinimal?.playbackRate, 1.2);
});

test('usePlaybackQueue.restoreQueue 与 useAudioPlayer.restorePausedAudio：延迟拉流并支持恢复后续播', async () => {
  const storage = installMockLocalStorage();
  const originalWindow = globalThis.window;
  globalThis.window = { okashi: {} };

  try {
    const queue = usePlaybackQueue({
      getPlayingHit: () => null,
      playEntry: async () => {},
      playTrackEntry: async () => {},
      fetchHitPage: async () => ({
        results: [
          {
            songId: 'Artist - Page 2',
            mediaKind: 'audio',
            origin: 'local',
            hits: [{ songId: 'Artist - Page 2', time: 5, rawText: '次行', mediaKind: 'audio', tokens: [] }]
          }
        ],
        page: { totalHits: 50, totalGroups: 2, nextCursor: null, hasMore: false }
      })
    });

    const ensuredLyrics = [];
    const audio = useAudioPlayer({
      currentQueueIndex: queue.currentQueueIndex,
      songVolumeTrimDb: ref(0),
      ensureSongLines: async (songId) => {
        ensuredLyrics.push(songId);
      },
      findQueueIndex: queue.findQueueIndex,
      consumePlaybackTargetTrackIndex: queue.consumePlaybackTargetTrackIndex,
      clearPlaybackTargetTrackIndex: queue.clearPlaybackTargetTrackIndex,
      getEffectiveLyricTime: (t) => t,
      onBeforeSwitchSong: () => {},
      stopOtherPlayback: () => {},
      setError: () => {},
      clearError: () => {}
    });

    const videoCurrentTime = ref(0);
    const videoDuration = ref(0);
    const isVideoPlaying = ref(false);
    const currentVideoHit = ref(null);
    const currentMediaIsVideo = computed(() => !audio.currentPlayingHit.value && Boolean(currentVideoHit.value));

    const persistence = usePlaybackStatePersistence({
      audio,
      video: {
        currentVideoHit,
        videoCurrentTime,
        videoDuration,
        isVideoPlaying,
        restorePausedVideo: () => {}
      },
      queue,
      currentMediaIsVideo
    });

    // 写入持久化快照（包含静音 0%、倍速 1.4x、搜词命中队列与断点进度）
    const hitQueue = makeHitQueue(3);
    globalThis.localStorage.setItem(
      PLAYBACK_STATE_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        volume: 0,
        playbackRate: 1.4,
        currentMedia: {
          mediaKind: 'audio',
          songId: 'Artist - Song 1',
          hitTime: 15,
          currentTime: 38.5,
          duration: 185
        },
        queue: hitQueue,
        currentQueueIndex: 1
      })
    );

    const restored = persistence.restorePlaybackState();
    assert.equal(restored, true);
    assert.equal(audio.volume.value, 0, '静音音量 0 应原样恢复');
    assert.equal(audio.playbackRate.value, 1.4, '倍速应原样恢复');
    assert.equal(audio.activeAudioUrl.value, '', '启动恢复时不得提前设置 src 拉取音频流');
    assert.equal(audio.playingSongId.value, 'Artist - Song 1');
    assert.equal(audio.currentPlayingHit.value?.time, 15);
    assert.equal(audio.currentPlayTime.value, 38.5);
    assert.equal(audio.duration.value, 185);
    assert.equal(audio.isPlaying.value, false);
    assert.deepEqual(ensuredLyrics, ['Artist - Song 1']);

    assert.equal(queue.queueMode.value, 'hits');
    assert.equal(queue.playbackQueue.value.length, 3);
    assert.equal(queue.currentQueueIndex.value, 1);
    assert.equal(queue.hitQueueHasMore.value, true);
    assert.equal(queue.canPlayNext.value, true);

    // 未加载流时拖动进度条只更新展示进度，不加载 src
    audio.onSeek({ target: { value: '50' } });
    assert.equal(audio.currentPlayTime.value, 50);
    assert.equal(audio.activeAudioUrl.value, '');

    // 假 <audio> 元素验证用户点击播放后才延迟挂载 src 并定位到 50s 续播
    let loadedCalled = 0;
    let playCalled = 0;
    const fakeAudio = {
      readyState: 1,
      currentTime: 0,
      volume: 1,
      playbackRate: 1,
      paused: true,
      load() {
        loadedCalled += 1;
      },
      async play() {
        playCalled += 1;
        this.paused = false;
      },
      addEventListener() {},
      removeEventListener() {}
    };
    audio.audioPlayer.value = fakeAudio;

    await audio.togglePlay();
    await nextTick();
    assert.equal(loadedCalled, 1);
    assert.equal(playCalled, 1);
    assert.ok(audio.activeAudioUrl.value.includes('Artist%20-%20Song%201'));
    assert.equal(fakeAudio.currentTime, 50);
    assert.equal(audio.currentPlayingHit.value?.time, 15, '恢复后起播仍保留原命中时间以对齐队列游标');
    assert.equal(queue.currentQueueIndex.value, 1);

    // 搜词队列重启后仍可续页
    const nextIdx = await queue.loadNextHitPage();
    assert.equal(nextIdx, 3);
    assert.equal(queue.playbackQueue.value.length, 4);
    assert.equal(queue.playbackQueue.value[3]?.songId, 'Artist - Page 2');
  } finally {
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
    storage.restore();
  }
});

test('App.vue 接入 usePlaybackStatePersistence 并在挂载恢复与卸载刷盘', () => {
  const appSource = fs.readFileSync(path.join(renderer, 'App.vue'), 'utf8');
  assert.match(appSource, /usePlaybackStatePersistence/);
  assert.match(appSource, /playbackPersistence\.restorePlaybackState\(\)/);
  assert.match(appSource, /playbackPersistence\.flushPlaybackState\(\)/);
});

test('useAudioPlayer.playResult：切歌时乐观同步目标时间并在同源错误重试时重新加载', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = { okashi: {} };

  try {
    const queue = usePlaybackQueue({
      getPlayingHit: () => null,
      playEntry: async () => {},
      playTrackEntry: async () => {},
      fetchHitPage: async () => ({
        results: [],
        page: { totalHits: 0, totalGroups: 0, nextCursor: null, hasMore: false }
      })
    });

    const errors = [];
    const audio = useAudioPlayer({
      currentQueueIndex: queue.currentQueueIndex,
      songVolumeTrimDb: ref(0),
      ensureSongLines: async () => {},
      findQueueIndex: () => -1,
      getEffectiveLyricTime: (t) => t,
      onBeforeSwitchSong: () => {},
      stopOtherPlayback: () => {},
      setError: (msg) => errors.push(msg),
      clearError: () => {}
    });

    let loadCalls = 0;
    let shouldFailPlay = false;
    let releasePlay = null;
    let sawOptimisticTimeDuringLoad = false;
    let keptOptimisticTimeOnResetTimeUpdate = false;
    const fakeAudio = {
      readyState: 1,
      currentTime: 0,
      volume: 1,
      playbackRate: 1,
      paused: true,
      error: null,
      load() {
        loadCalls += 1;
        this.error = null;
        sawOptimisticTimeDuringLoad = audio.currentPlayTime.value === 104;
        // 模拟 Chromium load() 将元素 currentTime 归零并触发 timeupdate
        this.currentTime = 0;
        audio.handleAudioTimeUpdate();
        keptOptimisticTimeOnResetTimeUpdate = audio.currentPlayTime.value === 104;
      },
      async play() {
        if (shouldFailPlay) {
          throw new Error('decode failed');
        }
        if (releasePlay) {
          await releasePlay;
        }
        this.paused = false;
      },
      addEventListener() {},
      removeEventListener() {}
    };
    audio.audioPlayer.value = fakeAudio;

    // 1. 切歌期间：乐观推进 currentPlayTime，并在 pendingLoadGeneration !== 0 时忽略 load 归零产生的 timeupdate
    let resolvePlayGate;
    releasePlay = new Promise((resolve) => {
      resolvePlayGate = resolve;
    });
    const playPromise = audio.playResult({
      songId: 'Artist - Song A',
      time: 104,
      rawText: 'line',
      mediaKind: 'audio',
      tokens: []
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(sawOptimisticTimeDuringLoad, true, '切歌瞬间应先于 load() 将进度投影到目标句时间');
    assert.equal(keptOptimisticTimeOnResetTimeUpdate, true, '加载窗口内不得被重置后的 audio.currentTime=0 覆盖');
    resolvePlayGate();
    releasePlay = null;
    await playPromise;
    assert.equal(loadCalls, 1);
    assert.equal(fakeAudio.currentTime, 104);

    // 2. 切歌失败回滚 currentPlayTime
    shouldFailPlay = true;
    await audio.playResult({
      songId: 'Artist - Song B',
      time: 99,
      rawText: 'line b',
      mediaKind: 'audio',
      tokens: []
    });
    assert.equal(audio.playingSongId.value, 'Artist - Song A');
    assert.equal(audio.currentPlayTime.value, 104, '切歌失败时应回滚到上一首位置');
    assert.equal(errors.length, 1);

    // 3. 同源 error != null 重试时必须调用 audio.load()
    shouldFailPlay = false;
    fakeAudio.error = { code: 2 };
    fakeAudio.readyState = 1;
    await audio.playResult({
      songId: 'Artist - Song A',
      time: 42,
      rawText: 'line retry',
      mediaKind: 'audio',
      tokens: []
    });
    assert.equal(loadCalls, 3, '同 URL 在 error 状态重试时应重新触发 load()');
    assert.equal(fakeAudio.currentTime, 42);
  } finally {
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  }
});
