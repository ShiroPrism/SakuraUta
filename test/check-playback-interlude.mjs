/**
 * 回归检查：释义弹窗的「插曲式暂停」契约（ADR-0034）。
 *
 * 用法：
 *   pnpm check:playback-interlude
 *   node node_modules/tsx/dist/cli.mjs --test "test/check-playback-interlude.mjs"
 *
 * 环境无关：全部夹具都在本文件里自造（假 lane），不需要运行中的应用、真实媒体或某个盘。
 * 它测的是**契约本身**（哪一路被暂停、何时恢复、何时放弃），不是浏览器里的元素状态 ——
 * 元素层（`<audio>.paused` / `<video>.paused` / `currentTime`）与 `.vue` 模板的验收
 * 仍需实机走一遍（见 AGENTS.md 的「释义弹窗的播放插曲」条款）。
 *
 * ⚠️ 为什么这些断言值得单独存在：ADR-0034 的四条约束里有三条**看不到、只能推**——
 * ①「作用范围 = 正在响的那一路」而不是白名单；②「未曾在播则不恢复」；
 * ③「收尾时别路在响就放弃恢复」。它们错了不会报错，只会安静地少暂停一路、
 * 或多拉起一路播放。把这三条钉进断言，是让它们不必靠人肉回归来守。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { usePlaybackInterlude } from '../apps/desktop/src/renderer/composables/usePlaybackInterlude.ts';
import { useWordDetailPopup } from '../apps/desktop/src/renderer/composables/useWordDetailPopup.ts';

/**
 * 夹具：假词卡点击事件。`openWordPopup` 只用到 `currentTarget.getBoundingClientRect()`，
 * 且必须在任何 `await` 之前读它（事件派发结束后该字段会被置空）。
 */
const makeClickEvent = () => ({
  currentTarget: { getBoundingClientRect: () => ({ left: 10, bottom: 20, top: 0, right: 0, width: 0, height: 0 }) }
});

const makeToken = (surface) => ({ surface, base: surface, reading: surface, lang: 'ja', pos: '名詞' });

/**
 * 假 lane —— 形状与 `InterludeLane` 一致。
 * `pause()` / `resume()` 会同步翻转 `sounding`，与真实实现（暂停后 `isSounding` 变 false）同形。
 */
const makeLane = (id, sounding = false) => {
  const lane = {
    id,
    sounding,
    pauseCalls: 0,
    resumeCalls: 0,
    isSounding: () => lane.sounding,
    pause: () => {
      lane.pauseCalls += 1;
      lane.sounding = false;
    },
    resume: () => {
      lane.resumeCalls += 1;
      lane.sounding = true;
    }
  };
  return lane;
};

/** 四路的标准夹具：主 audio / 影子一 / 影子二 / 视频。 */
const makeLanes = () => ({
  audio: makeLane('audio'),
  shadow: makeLane('shadow'),
  gojuuon: makeLane('gojuuon'),
  video: makeLane('video')
});

const interludeOf = (lanes) => usePlaybackInterlude({ lanes: Object.values(lanes) });

test('打开弹窗只暂停「正在响的那一路」，其余三路一个都不碰', () => {
  const lanes = makeLanes();
  lanes.video.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude();

  assert.equal(lanes.video.pauseCalls, 1, '视频在响 → 视频必须被暂停');
  assert.equal(interlude.interludeLaneId.value, 'video');
  for (const id of ['audio', 'shadow', 'gojuuon']) {
    assert.equal(lanes[id].pauseCalls, 0, `${id} 没在响，不该被碰`);
  }
});

test('作用范围不是白名单：影子在响时也会被暂停（面板打开并不停影子）', () => {
  const lanes = makeLanes();
  // 「搜索页点单句试听 → 打开播放面板」时在响的是影子一，而 openNowPlaying 不停它。
  lanes.shadow.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude();
  assert.equal(lanes.shadow.pauseCalls, 1);
  assert.equal(interlude.interludeLaneId.value, 'shadow');

  interlude.endInterlude();
  assert.equal(lanes.shadow.resumeCalls, 1, '关闭弹窗后影子要接着播');
});

test('关闭弹窗只恢复被本次暂停的那一路', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude();
  interlude.endInterlude();

  assert.equal(lanes.audio.resumeCalls, 1);
  assert.equal(interlude.interludeLaneId.value, null, '收尾后记录必须清空');
  for (const id of ['shadow', 'gojuuon', 'video']) {
    assert.equal(lanes[id].resumeCalls, 0, `${id} 不该被恢复`);
  }
});

test('打开前本来就没在播（用户手动暂停中）→ 关闭后保持暂停', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = false; // 用户手动暂停：pause 过，但仍"有目标"
  const interlude = interludeOf(lanes);

  interlude.beginInterlude();
  assert.equal(interlude.interludeLaneId.value, null, '没有在响的路 → 不记任何一路');
  interlude.endInterlude();

  for (const id of Object.keys(lanes)) {
    assert.equal(lanes[id].resumeCalls, 0, `${id} 不得被自作主张拉起来`);
  }
});

test('收尾时若已有另一路在响 → 放弃恢复，不打断新播放', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude();
  assert.equal(interlude.interludeLaneId.value, 'audio');

  // 用户在弹窗开着时点了别的（例如队列里另一首视频）→ 播放上下文已变。
  lanes.video.sounding = true;
  interlude.endInterlude();

  assert.equal(lanes.audio.resumeCalls, 0, '不能把原路拉起来');
  assert.equal(lanes.video.pauseCalls, 0, '更不能把新播放打断');
});

test('上下文把弹窗收走（切歌 / 关面板）→ 不恢复，且记录被清掉', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude();
  interlude.abandonInterlude();
  assert.equal(interlude.interludeLaneId.value, null);

  // 记录已清 → 紧接着的一次「用户关闭」不该恢复任何东西。
  interlude.endInterlude();
  assert.equal(lanes.audio.resumeCalls, 0, '残留记录不得在下一次关闭上误触发恢复');
});

test('换词（弹窗开着又点了另一个词卡）不重开插曲：记录保住，关窗仍恢复最初那一路', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude();
  assert.equal(interlude.interludeLaneId.value, 'audio');

  // 换词 = `openWordPopup` 被再调一次。此刻播放早已被暂停（audio.sounding 已是 false）。
  interlude.beginInterlude();
  interlude.beginInterlude();

  assert.equal(interlude.interludeLaneId.value, 'audio', '换词不得把记录清成 null');
  assert.equal(lanes.audio.pauseCalls, 1, '已经被暂停过的路不该被反复暂停');

  interlude.endInterlude();
  assert.equal(lanes.audio.resumeCalls, 1, '一次插曲只对应一次恢复，不叠不欠');
});

test('abandon 之后可以重新开始一次插曲（记录不会被上一条卡死）', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude();
  interlude.abandonInterlude();
  assert.equal(interlude.interludeLaneId.value, null);

  // 上下文变了：换成视频在响。
  lanes.audio.sounding = false;
  lanes.video.sounding = true;
  interlude.beginInterlude();
  assert.equal(interlude.interludeLaneId.value, 'video', '新一次插曲必须重新识别');

  interlude.endInterlude();
  assert.equal(lanes.video.resumeCalls, 1);
  assert.equal(lanes.audio.resumeCalls, 0);
});

test('弹窗只在「关闭 → 打开」这条边上通知一次：换词不重复通知', async () => {
  // `fetch` 打桩成必然失败：本文件要环境无关（不能真去请求 localhost:3001）。
  // `fetchWordDetail` 内部 `catch` 掉了失败，所以弹窗照常打开、断言依旧确定。
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.reject(new Error('stubbed: 本检查不发真实请求'));

  try {
    const opens = [];
    const popup = useWordDetailPopup({ onBeforeOpen: () => opens.push(popup.isWordPopupVisible.value) });

    await popup.openWordPopup(makeToken('心配'), makeClickEvent()); // 关闭 → 打开
    await popup.openWordPopup(makeToken('して'), makeClickEvent()); // 换词（仍开着）
    await popup.openWordPopup(makeToken('がっこう'), makeClickEvent()); // 换词

    assert.equal(opens.length, 1, '三次点词卡只应通知一次「弹窗开起来了」');
    assert.equal(opens[0], false, '通知发生在置为可见之前');

    popup.closeWordPopup();
    await popup.openWordPopup(makeToken('痛い'), makeClickEvent()); // 关掉后重开 = 新的边
    assert.equal(opens.length, 2, '关闭后重开必须再通知一次');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('closeWordPopup / dismissWordPopup 只在「当时真的开着」时才通知', () => {
  let closes = 0;
  let dismisses = 0;
  const popup = useWordDetailPopup({
    onAfterClose: () => {
      closes += 1;
    },
    onAfterDismiss: () => {
      dismisses += 1;
    }
  });

  // 没开就关：切歌等路径的重复调用不得触发一次不属于它的恢复。
  popup.closeWordPopup();
  popup.dismissWordPopup();
  assert.equal(closes, 0);
  assert.equal(dismisses, 0);
});

test('无 lane 在响 + 反复开合 = 恒等操作（弹窗与播放互不干扰的基线）', () => {
  const lanes = makeLanes();
  const interlude = interludeOf(lanes);

  for (let round = 0; round < 3; round += 1) {
    interlude.beginInterlude();
    interlude.endInterlude();
    interlude.abandonInterlude();
  }

  for (const id of Object.keys(lanes)) {
    assert.equal(lanes[id].pauseCalls, 0, `${id} 不该被暂停`);
    assert.equal(lanes[id].resumeCalls, 0, `${id} 不该被恢复`);
  }
});
