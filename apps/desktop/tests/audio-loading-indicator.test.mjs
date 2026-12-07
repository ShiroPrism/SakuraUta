import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextTick, ref } from 'vue';
import { shouldShowAudioLoadingIndicator } from '../src/renderer/composables/usePlaybackDisplayProjection.ts';
import { useNowPlaying } from '../src/renderer/composables/useNowPlaying.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');

test('shouldShowAudioLoadingIndicator：仅外链/在线音频显示加载中，本地音频与视频不显示', () => {
  assert.equal(
    shouldShowAudioLoadingIndicator({
      isVideo: false,
      isAudioLoading: true,
      songId: 'Artist - Local Song',
      audioSource: 'local'
    }),
    false
  );
  assert.equal(
    shouldShowAudioLoadingIndicator({
      isVideo: false,
      isAudioLoading: true,
      songId: 'Artist - Uncached Local Song',
      audioSource: undefined
    }),
    false,
    '元信息未返回前若无外链标识，默认按本地音频不显示加载动画'
  );
  assert.equal(
    shouldShowAudioLoadingIndicator({
      isVideo: true,
      isAudioLoading: true,
      songId: 'remote:netease:12345',
      audioSource: 'youtube'
    }),
    false
  );
  assert.equal(
    shouldShowAudioLoadingIndicator({
      isVideo: false,
      isAudioLoading: false,
      songId: 'Artist - YT Song',
      audioSource: 'youtube'
    }),
    false
  );
  assert.equal(
    shouldShowAudioLoadingIndicator({
      isVideo: false,
      isAudioLoading: true,
      songId: 'Artist - YT Song',
      audioSource: 'youtube'
    }),
    true
  );
  assert.equal(
    shouldShowAudioLoadingIndicator({
      isVideo: false,
      isAudioLoading: true,
      songId: 'Artist - Netease Song',
      audioSource: 'netease'
    }),
    true
  );
  assert.equal(
    shouldShowAudioLoadingIndicator({
      isVideo: false,
      isAudioLoading: true,
      songId: 'Artist - Multi Song',
      audioSource: 'external'
    }),
    true
  );
  assert.equal(
    shouldShowAudioLoadingIndicator({
      isVideo: false,
      isAudioLoading: true,
      songId: 'remote:netease:12345',
      audioSource: undefined
    }),
    true
  );
});

test('useNowPlaying：从外链切到本地曲目时不泄漏上一首的 audioSource', async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  let resolveLocalMeta;

  globalThis.window = { okashi: {} };
  globalThis.fetch = (url) => {
    const songId = new URL(String(url)).searchParams.get('songId');
    if (songId === 'ext-song') {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          songId: 'ext-song',
          title: 'External Song',
          artist: 'Artist',
          album: '',
          hasCover: true,
          audioSource: 'youtube'
        })
      });
    }
    return new Promise((resolve) => {
      resolveLocalMeta = () =>
        resolve({
          ok: true,
          status: 200,
          json: async () => ({
            songId: 'local-song',
            title: 'Local Song',
            artist: 'Artist',
            album: '',
            hasCover: false,
            audioSource: 'local'
          })
        });
    });
  };

  try {
    const playingSongId = ref('ext-song');
    const nowPlaying = useNowPlaying({ playingSongId });
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(nowPlaying.currentAudioSource.value, 'youtube');

    // 同步切换 playingSongId（在 watch 尚未或刚清空前检查）
    playingSongId.value = 'local-song';
    assert.equal(nowPlaying.currentAudioSource.value, undefined, '切到本地曲目瞬间不得残留上一首的外链 audioSource');

    await nextTick();
    assert.equal(nowPlaying.currentAudioSource.value, undefined);

    resolveLocalMeta?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(nowPlaying.currentAudioSource.value, 'local');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  }
});

test('App.vue 将 queue.currentEntry 传给 usePlaybackDisplayProjection', () => {
  const appSource = fs.readFileSync(path.join(renderer, 'App.vue'), 'utf8');
  assert.match(appSource, /currentQueueEntry:\s*queue\.currentEntry/);
});
