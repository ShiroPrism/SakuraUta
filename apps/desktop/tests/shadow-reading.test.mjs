/**
 * 缺陷 B —— 影子播放「先探测、后提交」（design §3.2 八步）的机械断言。
 *
 * 真因（修复前必然假死）：`startPlayback` 同步地「先 pauseMainAudio()、先 stopOtherPlayback()、
 * 再设 src」，而 `if (!url) return` 守卫恒不触发（resolveAudioUrl 是模板字符串拼接，恒非空）——
 * 任何取不到的源都会留下"音乐被暂停且没别的东西在响"。本版把副作用压到就绪探测之后：
 * **能保证出声的路可以提前认领互斥；可能不出声的路必须把副作用压到确认出声为止。**
 *
 * **环境无关**：import composable 之前给 `globalThis` 装假 `Audio` 类（可派发
 * loadedmetadata / error、记账 src/volume/play/pause、readyState 可控、监听器真实增删），
 * 不连 dev 实例、不碰真实曲库、不依赖运行中的应用。
 * 运行：`pnpm check:renderer`（根入口）或 `pnpm --filter @okashi/desktop test:renderer`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectScope, ref, watch } from 'vue';

// ---------------------------------------------------------------- 假 Audio（必须在 import 组合式函数之前装好）

/** 全局事件次序日志：B-2 用**调用序号**证明 pauseMainAudio 晚于 loadedmetadata。 */
const events = [];

class FakeAudio {
  static instances = [];

  constructor() {
    FakeAudio.instances.push(this);
    this._listeners = new Map();
    this._src = '';
    this.volume = 1;
    this.currentTime = 0;
    this.readyState = 0;
    this.error = null;
    this.paused = true;
    this.playCalls = 0;
    this.pauseCalls = 0;
    this.loadCalls = 0;
    this.srcAssignments = [];
  }

  get src() {
    return this._src;
  }

  set src(value) {
    this._src = value;
    this.srcAssignments.push(value);
    events.push('set-src');
    // 浏览器行为：载入新源即清空已就绪的元数据（探测必须重新等事件）。
    this.readyState = 0;
  }

  addEventListener(type, fn, options) {
    const list = this._listeners.get(type) ?? [];
    list.push({ fn, once: Boolean(options?.once) });
    this._listeners.set(type, list);
  }

  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (!list) return;
    this._listeners.set(
      type,
      list.filter((entry) => entry.fn !== fn)
    );
  }

  /** 手动触发口：测试显式派发（once 监听器先摘除后回调，与 DOM 一致）。 */
  emit(type) {
    const list = this._listeners.get(type) ?? [];
    const fired = list.slice();
    this._listeners.set(
      type,
      list.filter((entry) => !entry.once)
    );
    for (const { fn } of fired) fn();
  }

  fireLoadedMetadata() {
    events.push('loadedmetadata');
    this.readyState = 1;
    this.emit('loadedmetadata');
  }

  fireError() {
    events.push('error');
    this.error = { code: 4 };
    this.emit('error');
  }

  load() {
    this.loadCalls += 1;
    this.readyState = 0;
    this.error = null;
    events.push('load');
  }

  async play() {
    this.playCalls += 1;
    this.paused = false;
  }

  pause() {
    this.pauseCalls += 1;
    this.paused = true;
  }
}

globalThis.Audio = FakeAudio;

const { useShadowReading } = await import('../src/renderer/composables/useShadowReading.ts');
const { useTokenizationSync } = await import('../src/renderer/composables/useTokenizationSync.ts');
const { buildSelectedLineSegments } = await import('../src/renderer/utils/lyricLines.ts');

// ---------------------------------------------------------------- 夹具

/** 冲完所有微任务续段（含 Vue watcher 的 pre-flush 与 play() 的 await 链）。 */
const flush = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const setup = (volumeInit = 0.4) => {
  events.length = 0;
  FakeAudio.instances.length = 0;
  const volume = ref(volumeInit);
  const calls = { pauseMainAudio: 0, stopOtherPlayback: 0 };
  const requestedAtResolve = [];
  let shadow;
  shadow = useShadowReading({
    resolveAudioUrl: (songId) => {
      requestedAtResolve.push(shadow.shadowRequestedSegmentStart.value);
      return `http://127.0.0.1:3001/api/audio-file?songId=${encodeURIComponent(songId)}`;
    },
    volume,
    pauseMainAudio: () => {
      calls.pauseMainAudio += 1;
      events.push('pauseMainAudio');
    },
    stopOtherPlayback: () => {
      calls.stopOtherPlayback += 1;
      events.push('stopOtherPlayback');
    }
  });
  const element = FakeAudio.instances[0];
  assert.ok(element, 'useShadowReading 构造时即创建自己的 <audio>（每个实例一个）');
  return { shadow, volume, calls, element, requestedAtResolve };
};

const attachTokenizationSync = (shadow, times) => {
  const publishedTimes = [];
  const scope = effectScope();
  const sync = scope.run(() => {
    const instance = useTokenizationSync({
      playingSongId: ref('song.flac'),
      isPlaying: ref(false),
      isNowPlayingOpen: ref(true),
      nowPlayingLeftTab: ref('tokenization'),
      lyricPanelMode: ref('timeline'),
      displayedSongLines: ref(times.map((time) => ({ time }))),
      shadowPlaybackTime: shadow.shadowPlaybackTime,
      shadowRequestedSegmentStart: shadow.shadowRequestedSegmentStart,
      shadowCurrentSegmentStart: shadow.shadowCurrentSegmentStart
    });
    watch(
      shadow.shadowPlaybackTime,
      (value) => {
        if (value !== null) {
          publishedTimes.push(value);
        }
      },
      { flush: 'sync' }
    );
    return instance;
  });
  assert.ok(sync);
  return { sync, publishedTimes, scope };
};

// ---------------------------------------------------------------- B-1 本版核心

test('B-1（核心）: 派发 error ⇒ pauseMainAudio/stopOtherPlayback 零调用、不置任何播放状态', async () => {
  const { shadow, calls, element } = setup();
  shadow.playSingleLine(1, 3, 's1@1', 'missing.wav');
  // 探测段只动自己：src 已设、别路一根手指都没碰
  assert.ok(element.src.includes('missing.wav'), 'src 已指向目标（探测在途）');
  assert.equal(shadow.shadowPendingKey.value, 's1@1', '在途身份必须发布给 UI ownership');
  assert.equal(shadow.shadowRequestedSegmentStart.value, 1, '请求起点必须在 metadata probe 前发布');
  assert.equal(shadow.shadowPlaybackTime.value, null, '尚未 seek 时没有播放时间');
  assert.equal(calls.pauseMainAudio, 0, '就绪之前绝不暂停主音频');
  assert.equal(calls.stopOtherPlayback, 0, '就绪之前绝不静默另一路影子');

  element.fireError();
  await flush();

  assert.equal(calls.pauseMainAudio, 0, '失败后依然零暂停 —— "音乐被无故暂停"的假死被消灭');
  assert.equal(calls.stopOtherPlayback, 0);
  assert.equal(shadow.isShadowPlaying.value, false);
  assert.equal(shadow.shadowActiveKey.value, '');
  assert.equal(shadow.shadowPendingKey.value, '', '探测失败必须清掉公开的在途身份');
  assert.equal(shadow.shadowRequestedSegmentStart.value, null, '探测失败必须清掉请求起点');
  assert.equal(shadow.shadowPlaybackTime.value, null);
  assert.equal(element.playCalls, 0, 'play() 从未被调用');

  // 失败不留残留：在途身份已清 —— 再点同一行能重新起探测，就绪后正常提交
  shadow.playSingleLine(1, 3, 's1@1', 'missing.wav');
  assert.equal(element.loadCalls, 1, '同一 src 的错误终态必须显式 load 才能真的重试');
  element.fireLoadedMetadata();
  await flush();
  assert.equal(shadow.isShadowPlaying.value, true);
  assert.equal(calls.pauseMainAudio, 1);
});

// ---------------------------------------------------------------- B-2 次序

test('B-2: 成功路径 —— pauseMainAudio 的调用序号晚于 loadedmetadata，stopOtherPlayback 紧随其后', async () => {
  const { shadow, calls, element } = setup();
  shadow.playSingleLine(1, 3, 's1@1', 'song.flac');
  assert.equal(shadow.shadowPendingKey.value, 's1@1');
  assert.equal(shadow.shadowRequestedSegmentStart.value, 1);
  assert.equal(shadow.shadowCurrentSegmentStart.value, null, '实际段起点只能在实际 seek 后写入');
  assert.equal(calls.pauseMainAudio, 0);

  element.fireLoadedMetadata();
  await flush();

  assert.equal(calls.pauseMainAudio, 1);
  assert.equal(calls.stopOtherPlayback, 1);
  const iSrc = events.indexOf('set-src');
  const iMeta = events.indexOf('loadedmetadata');
  const iPause = events.indexOf('pauseMainAudio');
  const iStop = events.indexOf('stopOtherPlayback');
  assert.ok(iSrc >= 0 && iSrc < iMeta, 'src 排在就绪之前');
  assert.ok(iMeta < iPause, '静默别路发生在元数据就绪之后（先探测、后提交）');
  assert.equal(iStop, iPause + 1, 'stopOtherPlayback 紧跟 pauseMainAudio —— ADR-0026 决策 1 的相邻关系');
  assert.equal(shadow.isShadowPlaying.value, true);
  assert.equal(shadow.shadowActiveKey.value, 's1@1');
  assert.equal(shadow.shadowPendingKey.value, '', '提交后由 active key 接棒');

  await flush(); // playSegment 的微任务续段
  assert.equal(element.playCalls, 1);
  assert.equal(element.currentTime, 1, '就绪后才 seek');
  assert.equal(shadow.shadowCurrentSegmentStart.value, 1);
  assert.equal(shadow.shadowPlaybackTime.value, 1);
});

test('B-2b: 句尾自停、结束后不自动恢复音乐（R5 既有语义不回归）', async () => {
  const { shadow, calls, element } = setup();
  shadow.playSingleLine(1, 3, 's1@1', 'song.flac');
  element.fireLoadedMetadata();
  await flush();
  assert.equal(shadow.isShadowPlaying.value, true);

  element.currentTime = 2.4;
  element.emit('timeupdate');
  assert.equal(shadow.shadowPlaybackTime.value, 2.4, 'timeupdate 必须发布当前歌唱时间');

  // 推进到句尾（end=3）：timeupdate 越过 endTime → cleanup，且本模块没有任何"恢复主音频"的动作
  element.currentTime = 3.05;
  element.emit('timeupdate');
  assert.equal(shadow.isShadowPlaying.value, false, '句尾自停');
  assert.equal(shadow.shadowActiveKey.value, '');
  assert.equal(shadow.shadowRequestedSegmentStart.value, null, '自然结束的 cleanup 必须清掉请求起点');
  assert.equal(shadow.shadowCurrentSegmentStart.value, null);
  assert.equal(shadow.shadowPlaybackTime.value, null);
  assert.ok(element.paused);
  await flush();
  assert.equal(calls.pauseMainAudio, 1, '启动暂停一次、结束绝不恢复（恢复不是本 bug 的解法）');
});

// ---------------------------------------------------------------- B-3 / B-4 在途点击语义（R4）

test('B-3: 探测在途再点同一行 = 作废在途起播（零暂停、零副作用、在途身份清空）', async () => {
  const { shadow, calls, element } = setup();
  shadow.playSingleLine(1, 3, 's1@1', 'song.flac');
  assert.equal(shadow.shadowPendingKey.value, 's1@1');
  // 在途期间同 key 再点：不得被误判成"切换目标"而再起一次探测
  shadow.playSingleLine(1, 3, 's1@1', 'song.flac');
  assert.equal(shadow.shadowPendingKey.value, '', '取消在途请求必须同拍清掉公开身份');
  assert.equal(shadow.shadowRequestedSegmentStart.value, null, '取消在途请求必须同拍清掉请求起点');
  assert.equal(calls.pauseMainAudio, 0);

  element.fireLoadedMetadata(); // 迟到的就绪：已作废的探测不许提交
  await flush();
  assert.equal(calls.pauseMainAudio, 0, '被作废的探测即使成功也不提交');
  assert.equal(calls.stopOtherPlayback, 0);
  assert.equal(shadow.isShadowPlaying.value, false);
  assert.equal(shadow.shadowActiveKey.value, '');

  // shadowPendingKey 已清：第三次点击是全新探测，就绪后正常提交
  shadow.playSingleLine(1, 3, 's1@1', 'song.flac');
  await flush(); // readyState 已为 1（上一步派发过），ensureShadowReady 直接放行
  assert.equal(shadow.isShadowPlaying.value, true);
  assert.equal(calls.pauseMainAudio, 1);
});

test('B-4: 探测在途点另一行 = 后到者赢 —— 只有一次提交、pauseMainAudio 恰好一次', async () => {
  const { shadow, calls, element } = setup();
  shadow.playSingleLine(1, 3, 'a@1', 'song-a.flac');
  shadow.playSingleLine(5, 8, 'a@5', 'song-b.flac');
  assert.equal(shadow.shadowPendingKey.value, 'a@5', '后到者获得在途身份');
  assert.equal(shadow.shadowRequestedSegmentStart.value, 5, '后到者必须同步替换请求起点');
  assert.ok(element.src.includes('song-b.flac'), '后一次点击改写 src');

  // 一次派发同时 resolve 两次在途探测：旧世代自查失效直接放弃，只有最新世代提交
  element.fireLoadedMetadata();
  await flush();
  assert.equal(calls.pauseMainAudio, 1, '被顶掉的探测不得提交副作用 —— 最终只有一路在响');
  assert.equal(calls.stopOtherPlayback, 1);
  assert.equal(shadow.shadowActiveKey.value, 'a@5');
  assert.equal(shadow.isShadowPlaying.value, true);
  assert.equal(shadow.shadowIsLooping.value, false);
});

// ---------------------------------------------------------------- B-5 音量注入（ADR-0040 不变量）

test('B-5: 音量在探测之前就设到 options.volume（composed 电平原样写入）；ref 变化仍同步元素', async () => {
  const { shadow, volume, element } = setup(0.4);
  assert.equal(element.volume, 0.4, 'watch immediate 在构造时同步');

  shadow.playSingleLine(1, 3, 's1@1', 'song.flac');
  assert.equal(element.volume, 0.4, '探测段写入元素音量 = 注入值，不再乘第二次');

  volume.value = 0.6;
  await flush();
  assert.equal(element.volume, 0.6, 'volume 变化仍同步到元素（既有 watcher 通路不丢）');

  // 再次起探测：元素音量与注入 ref 逐位相等（composed 单份真相的反证锚点）
  shadow.playSingleLine(9, 12, 's1@9', 'song.flac');
  assert.equal(element.volume, volume.value);
});

// ---------------------------------------------------------------- B-6 既有停止语义

test('B-6: 同 key 正在播再点 = 停止（既有语义，零回归）', async () => {
  const { shadow, calls, element } = setup();
  shadow.playSingleLine(1, 3, 's1@1', 'song.flac');
  element.fireLoadedMetadata();
  await flush();
  assert.equal(shadow.isShadowPlaying.value, true);

  shadow.playSingleLine(1, 3, 's1@1', 'song.flac');
  assert.equal(shadow.isShadowPlaying.value, false, '同 key 再点 = 停止（在任何 await 之前判定）');
  assert.equal(shadow.shadowActiveKey.value, '');
  assert.equal(shadow.shadowRequestedSegmentStart.value, null);
  assert.ok(element.paused, 'cleanup 停掉的是自己的元素');

  await flush();
  assert.equal(calls.pauseMainAudio, 1, '停止分支不再碰别路：计数仍停在启动时的那一次');
  assert.equal(calls.stopOtherPlayback, 1);
});

test('B-7: stopShadowReading 作废在途探测并清在途身份（再点同一行仍可播）', async () => {
  const { shadow, calls, element } = setup();
  shadow.playSingleLine(1, 3, 's1@1', 'song.flac');
  shadow.stopShadowReading();

  element.fireLoadedMetadata(); // 迟到的就绪不得把声音放起来
  await flush();
  assert.equal(calls.pauseMainAudio, 0);
  assert.equal(shadow.isShadowPlaying.value, false);
  assert.equal(shadow.shadowRequestedSegmentStart.value, null);

  // shadowPendingKey 与世代自增同拍清空：若没清，这一下会被误判成"取消在途"、永远播不起来
  shadow.playSingleLine(1, 3, 's1@1', 'song.flac');
  await flush();
  assert.equal(shadow.isShadowPlaying.value, true);
  assert.equal(shadow.shadowActiveKey.value, 's1@1');
});

test('B-8: 所有影子入口都在取源前同步发布第一段请求起点', () => {
  const entries = [
    ['playSingleLine', (shadow) => shadow.playSingleLine(7, 9, 'single', 'song.flac')],
    ['loopSingleLine', (shadow) => shadow.loopSingleLine(7, 9, 'loop', 'song.flac')],
    [
      'playMultipleSegments',
      (shadow) =>
        shadow.playMultipleSegments(
          [
            { start: 7, end: 8 },
            { start: 12, end: 13 }
          ],
          'segments',
          'song.flac'
        )
    ],
    [
      'loopMultipleSegments',
      (shadow) =>
        shadow.loopMultipleSegments(
          [
            { start: 15, end: 16 },
            { start: 20, end: 21 }
          ],
          'loop-segments',
          'song.flac'
        )
    ]
  ];

  for (const [name, invoke] of entries) {
    const { shadow, requestedAtResolve } = setup();
    invoke(shadow);
    const expectedStart = name === 'loopMultipleSegments' ? 15 : 7;
    assert.equal(requestedAtResolve.at(-1), expectedStart, `${name}: resolveAudioUrl 执行时请求起点必须已经可见`);
    assert.equal(shadow.shadowRequestedSegmentStart.value, expectedStart, `${name}: 调用后立即可见`);
    assert.equal(shadow.shadowCurrentSegmentStart.value, null, `${name}: 尚未 seek，不是实际段起点`);
    shadow.stopShadowReading();
  }
});

// ---------------------------------------------------------------- B-9 / B-10 片段尾部歌词定位

test('B-9: 单句终点等于下一句时间时，只发布终点前的播放时间并钉住当前句', async () => {
  const { shadow, element } = setup();
  const { sync, publishedTimes, scope } = attachTokenizationSync(shadow, [0, 7, 8, 12]);
  try {
    shadow.playSingleLine(7, 8, 'tail-single', 'song.flac');
    element.fireLoadedMetadata();
    await flush();
    assert.equal(sync.forcedLineTime.value, 7);

    element.currentTime = 8;
    element.emit('timeupdate');

    const publishedAtEnd = publishedTimes.at(-1);
    assert.ok(publishedAtEnd < 8, '片段终点前的发布值必须严格早于下一句时间');
    assert.ok(publishedAtEnd >= 7, '钳制不得回退到片段起点之前');
    assert.equal(publishedAtEnd, 7.999, '发布值应为终点减 1ms');
    assert.notEqual(publishedAtEnd, 8, '不得把下一句的时间发布给歌词消费者');
    assert.equal(sync.forcedLineTime.value, 7, '分词同步必须保留本段最后实际听到的歌词行');
    assert.equal(shadow.isShadowPlaying.value, false, '真实时间越过终点后仍按既有语义自停');
    assert.equal(shadow.shadowPlaybackTime.value, null, 'cleanup 仍清空播放时间');
    assert.equal(shadow.shadowRequestedSegmentStart.value, null);
    assert.equal(shadow.shadowCurrentSegmentStart.value, null);
    assert.equal(element.currentTime, 8, '真实媒体 currentTime 不得被改写');
  } finally {
    scope.stop();
  }
});

test('B-10: 多段内部正常推进，末段尾部同样钳制并保留最后一句', async () => {
  const { shadow, element } = setup();
  const { sync, publishedTimes, scope } = attachTokenizationSync(shadow, [0, 7, 8, 12, 13]);
  try {
    shadow.playMultipleSegments(
      [
        { start: 7, end: 8 },
        { start: 12, end: 13 }
      ],
      'tail-multi',
      'song.flac'
    );
    element.fireLoadedMetadata();
    await flush();

    element.currentTime = 7.5;
    element.emit('timeupdate');
    assert.equal(shadow.shadowPlaybackTime.value, 7.5);
    assert.equal(sync.forcedLineTime.value, 7);

    element.currentTime = 8.001;
    element.emit('timeupdate');
    await flush();
    assert.ok(
      publishedTimes.some((value) => value < 8 && value >= 7),
      '第一段尾部也必须发布终点前的时间'
    );
    assert.equal(shadow.isShadowPlaying.value, true, '第一段结束后应继续播放下一段');
    assert.equal(shadow.shadowCurrentSegmentStart.value, 12);
    assert.equal(shadow.shadowPlaybackTime.value, 12);
    assert.equal(sync.forcedLineTime.value, 12, '多段内部仍应推进到下一段歌词行');

    element.currentTime = 13.001;
    element.emit('timeupdate');

    const publishedAtFinalEnd = publishedTimes.at(-1);
    assert.ok(publishedAtFinalEnd < 13, '末段终点前的发布值必须严格早于下一句时间');
    assert.ok(publishedAtFinalEnd >= 12, '末段钳制不得回退到末段起点之前');
    assert.equal(publishedAtFinalEnd, 12.999, '末段发布值应为终点减 1ms');
    assert.notEqual(publishedAtFinalEnd, 13, '不得把末段后的下一句时间发布给歌词消费者');
    assert.equal(sync.forcedLineTime.value, 12, '末段结束后保留最后实际听到的歌词行');
    assert.equal(shadow.isShadowPlaying.value, false);
    assert.equal(shadow.shadowPlaybackTime.value, null);
    assert.equal(element.currentTime, 13.001, '真实媒体 currentTime 不得被改写');
  } finally {
    scope.stop();
  }
});

test('B-10b: 连续多选合并成单段后只起播一次，不在句边界逐句 seek', async () => {
  const { shadow, element } = setup();
  const segments = buildSelectedLineSegments([{ time: 10 }, { time: 13 }, { time: 16 }, { time: 20 }], [0, 1, 2]);
  assert.deepEqual(segments, [{ start: 10, end: 20 }], '连续所选必须先合并成单段');

  shadow.playMultipleSegments(segments, 'contiguous-multi', 'song.flac');
  element.fireLoadedMetadata();
  await flush();
  assert.equal(element.playCalls, 1, '整段只允许一次 play()');

  element.currentTime = 13.001;
  element.emit('timeupdate');
  await flush();
  element.currentTime = 16.001;
  element.emit('timeupdate');
  await flush();
  assert.equal(element.playCalls, 1, '越过中间句边界不得再 pause/seek/play');
  assert.equal(shadow.isShadowPlaying.value, true, '连续段内部持续播放');

  element.currentTime = 20.001;
  element.emit('timeupdate');
  assert.equal(shadow.isShadowPlaying.value, false, '到末句下一句开始处才自停');
});

test('B-11: 非有限/反向/零长度区间零副作用，极短正区间仍严格落在区间内', async () => {
  const invalidRanges = [
    { start: Number.NaN, end: 8, label: 'NaN start' },
    { start: 7, end: Number.POSITIVE_INFINITY, label: 'infinite end' },
    { start: 7, end: 7, label: 'zero length' },
    { start: 8, end: 7, label: 'reversed' },
    { start: -1, end: 1, label: 'negative start' },
    { start: Number.MAX_VALUE, end: null, label: 'fallback cannot advance' }
  ];

  for (const { start, end, label } of invalidRanges) {
    const { shadow, calls, element } = setup();
    shadow.playSingleLine(start, end, label, 'song.flac');
    assert.equal(element.srcAssignments.length, 0, `${label}: 无效区间不得设 src`);
    assert.equal(shadow.shadowPendingKey.value, '', `${label}: 不得发布在途身份`);
    assert.equal(shadow.shadowRequestedSegmentStart.value, null, `${label}: 不得发布请求起点`);
    assert.equal(calls.pauseMainAudio, 0, `${label}: 不得暂停主音频`);
    assert.equal(calls.stopOtherPlayback, 0, `${label}: 不得静默别路`);
  }

  const { shadow, element } = setup();
  shadow.playSingleLine(7, 7.0005, 'short', 'song.flac');
  element.fireLoadedMetadata();
  await flush();
  element.currentTime = 7.0005;
  element.emit('timeupdate');
  assert.equal(shadow.shadowPlaybackTime.value, null, '极短区间仍按真实终点清理');
  assert.equal(shadow.shadowCurrentSegmentStart.value, null);
  assert.equal(element.currentTime, 7.0005, '真实 currentTime 不被改写');
});

test('B-12: grammar-block 段尾清理后左侧钉住行与右侧 preview line 使用同一时间', async () => {
  const { shadow, element } = setup();
  const { sync, scope } = attachTokenizationSync(shadow, [0, 7, 8, 12]);
  try {
    shadow.playSingleLine(7, 8, 'grammar-block:b_one', 'song.flac');
    element.fireLoadedMetadata();
    await flush();
    element.currentTime = 8;
    element.emit('timeupdate');
    await flush();

    assert.equal(sync.forcedLineTime.value, 7, '左侧分词保留最后一句');
    assert.equal(sync.metadataPinnedTokenLineTime.value, 7, '右侧详情可复用同一份钉住行');
  } finally {
    scope.stop();
  }
});

test('B-13: fallback 终点与循环入口共用同一尾界发布规则，同 key 停止不被非法参数抢先', async () => {
  const fallback = setup();
  fallback.shadow.playSingleLine(7, null, 'fallback', 'song.flac');
  fallback.element.fireLoadedMetadata();
  await flush();
  fallback.element.currentTime = 12.001;
  fallback.element.emit('timeupdate');
  assert.equal(fallback.shadow.shadowPlaybackTime.value, null, 'fallback 终点仍按真实时间自停');
  assert.equal(fallback.element.currentTime, 12.001, 'fallback 路径不改真实 currentTime');

  const loop = setup();
  const { sync, publishedTimes, scope } = attachTokenizationSync(loop.shadow, [0, 7, 8, 12, 13]);
  try {
    loop.shadow.loopSingleLine(7, 8, 'loop-tail', 'song.flac');
    loop.element.fireLoadedMetadata();
    await flush();
    loop.element.currentTime = 8;
    loop.element.emit('timeupdate');
    assert.ok(publishedTimes.at(-1) < 8, '循环单句在尾界也只发布终点前时间');
    await flush();
    assert.equal(loop.shadow.isShadowPlaying.value, true, '循环单句继续播放');
    assert.equal(loop.shadow.shadowPlaybackTime.value, 7);
    assert.equal(sync.forcedLineTime.value, 7);

    loop.shadow.loopMultipleSegments(
      [
        { start: 7, end: 8 },
        { start: 12, end: 13 }
      ],
      'loop-multi-tail',
      'song.flac'
    );
    loop.element.currentTime = 13.001;
    loop.element.emit('timeupdate');
    assert.ok(publishedTimes.at(-1) < 13, '循环多段末段也只发布终点前时间');
    await flush();
    assert.equal(loop.shadow.isShadowPlaying.value, true);
    assert.equal(sync.forcedLineTime.value, 7, '循环多段回到首段时左侧同步到首句');

    // 已有 active playback 时，同 key 同模式即使带非法区间也应先走“停止”，而不是被校验短路。
    loop.shadow.loopMultipleSegments([{ start: Number.NaN, end: 8 }], 'loop-multi-tail', 'song.flac');
    assert.equal(loop.shadow.isShadowPlaying.value, false);
  } finally {
    scope.stop();
  }
});
