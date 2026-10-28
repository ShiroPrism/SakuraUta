/**
 * 分词同步的优先级与“最近阅读行”生命周期。
 *
 * 这些断言刻意在 ref 更新后立刻读取，不使用 flush：请求起点必须同步钉住，
 * 否则 metadata probe 很快失败/被取消时，Vue 的 pre-flush watcher 会吞掉中间值，
 * 左栏就会退回点击前的旧句。环境无关，不启动 Electron。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectScope, nextTick, ref } from 'vue';

import { useTokenizationSync } from '../src/renderer/composables/useTokenizationSync.ts';
import { findLineIndexAtOrBefore } from '../src/renderer/utils/lyricLines.ts';

function setup(overrides = {}) {
  const playingSongId = overrides.playingSongId ?? ref('song-a');
  const isPlaying = overrides.isPlaying ?? ref(false);
  const isNowPlayingOpen = overrides.isNowPlayingOpen ?? ref(true);
  const nowPlayingLeftTab = overrides.nowPlayingLeftTab ?? ref('tokenization');
  const lyricPanelMode = overrides.lyricPanelMode ?? ref('timeline');
  const displayedSongLines =
    overrides.displayedSongLines ?? ref([0, 9, 12.5, 18.25, 21, 33, 60].map((time) => ({ time })));
  const shadowPlaybackTime = overrides.shadowPlaybackTime ?? ref(null);
  const shadowRequestedSegmentStart = overrides.shadowRequestedSegmentStart ?? ref(null);
  const shadowCurrentSegmentStart = overrides.shadowCurrentSegmentStart ?? ref(null);
  const scope = effectScope();
  const sync = scope.run(() =>
    useTokenizationSync({
      playingSongId,
      isPlaying,
      isNowPlayingOpen,
      nowPlayingLeftTab,
      lyricPanelMode,
      displayedSongLines,
      shadowPlaybackTime,
      shadowRequestedSegmentStart,
      shadowCurrentSegmentStart
    })
  );
  assert.ok(sync);
  return {
    sync,
    scope,
    playingSongId,
    isPlaying,
    isNowPlayingOpen,
    nowPlayingLeftTab,
    lyricPanelMode,
    displayedSongLines,
    shadowPlaybackTime,
    shadowRequestedSegmentStart,
    shadowCurrentSegmentStart
  };
}

test('行解析：按最后一个 time <= playbackTime 取行，早于首句落到首句', () => {
  const lines = [{ time: 1 }, { time: 3 }, { time: 5 }];
  assert.equal(findLineIndexAtOrBefore([], 3), -1);
  assert.equal(findLineIndexAtOrBefore(lines, 0), 0);
  assert.equal(findLineIndexAtOrBefore(lines, 1), 0);
  assert.equal(findLineIndexAtOrBefore(lines, 4.99), 1);
  assert.equal(findLineIndexAtOrBefore(lines, 5), 2);
  assert.equal(findLineIndexAtOrBefore(lines, 99), 2);
});

test('请求起点：同步可见，清除后由最近钉住行继续承载', () => {
  const { sync, scope, shadowRequestedSegmentStart } = setup();

  shadowRequestedSegmentStart.value = 12.5;
  assert.equal(sync.forcedLineTime.value, 12.5, '请求一发布就必须驱动分词，不等任何 await');

  shadowRequestedSegmentStart.value = null;
  assert.equal(sync.forcedLineTime.value, 12.5, 'probe 失败/停止后不得跳回点击前的旧句');
  scope.stop();
});

test('实时播放行：timeupdate 跨行推进，同一行内不重复钉住，结束后保留最后一句', () => {
  const { sync, scope, shadowPlaybackTime } = setup();

  shadowPlaybackTime.value = 12.51;
  assert.equal(sync.forcedLineTime.value, 12.5);
  shadowPlaybackTime.value = 12.9;
  assert.equal(sync.forcedLineTime.value, 12.5, '同一行内的 timeupdate 必须量化到行起点');

  shadowPlaybackTime.value = 18.3;
  assert.equal(sync.forcedLineTime.value, 18.25, '越过边界后切到下一句');

  shadowPlaybackTime.value = null;
  assert.equal(sync.forcedLineTime.value, 18.25, '影子结束后保留最后一句阅读上下文');
  scope.stop();
});

test('实际段起点优先于请求起点，并在请求清除后保持为最近钉住行', () => {
  const { sync, scope, shadowRequestedSegmentStart, shadowCurrentSegmentStart } = setup();

  shadowRequestedSegmentStart.value = 12.5;
  shadowCurrentSegmentStart.value = 18.25;
  assert.equal(sync.forcedLineTime.value, 18.25, '真正 seek 后实际段起点优先');

  shadowRequestedSegmentStart.value = null;
  assert.equal(sync.forcedLineTime.value, 18.25);
  shadowCurrentSegmentStart.value = null;
  assert.equal(sync.forcedLineTime.value, 18.25, '实际段结束后保留最近阅读上下文');
  scope.stop();
});

test('请求起点在主播放清除旧钉住后仍然优先，直到请求本身清除', async () => {
  const { sync, scope, isPlaying, shadowRequestedSegmentStart } = setup();

  shadowRequestedSegmentStart.value = 9;
  isPlaying.value = true;
  await nextTick();
  assert.equal(sync.forcedLineTime.value, 9, '非空请求不能被整曲播放状态吞掉');

  shadowRequestedSegmentStart.value = null;
  await nextTick();
  assert.equal(sync.forcedLineTime.value, null, '请求清除后即恢复整曲播放的时间轴行');
  scope.stop();
});

test('整曲在 timeline 模式开始播放时清除最近钉住行', async () => {
  const { sync, scope, isPlaying, shadowRequestedSegmentStart } = setup();

  shadowRequestedSegmentStart.value = 21;
  shadowRequestedSegmentStart.value = null;
  assert.equal(sync.forcedLineTime.value, 21);

  isPlaying.value = true;
  await nextTick();
  assert.equal(sync.forcedLineTime.value, null, '主播放重新推进必须接管 timeline 分词');
  scope.stop();
});

test('切歌清除最近钉住行', async () => {
  const { sync, scope, playingSongId, shadowRequestedSegmentStart } = setup();

  shadowRequestedSegmentStart.value = 33;
  shadowRequestedSegmentStart.value = null;
  assert.equal(sync.forcedLineTime.value, 33);

  playingSongId.value = 'song-b';
  await nextTick();
  assert.equal(sync.forcedLineTime.value, null, '切歌不得沿用上一首的钉住行');
  scope.stop();
});

test('分词面板可见性仍只由播放面板开关与左栏页签决定', () => {
  const requested = ref(null);
  const actual = ref(null);
  const playback = ref(null);
  const { sync, scope, isNowPlayingOpen, nowPlayingLeftTab } = setup({
    shadowPlaybackTime: playback,
    shadowRequestedSegmentStart: requested,
    shadowCurrentSegmentStart: actual
  });

  assert.equal(sync.isTokenizationPanelVisible.value, true);
  nowPlayingLeftTab.value = 'queue';
  assert.equal(sync.isTokenizationPanelVisible.value, false);
  isNowPlayingOpen.value = false;
  assert.equal(sync.isTokenizationPanelVisible.value, false);
  scope.stop();
});
