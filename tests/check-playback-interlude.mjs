/**
 * 回归检查：释义弹窗的「插曲式暂停」契约（ADR-0034）+ 插曲 owner 引用计数（ADR-0037）。
 *
 * 用法：
 *   pnpm check:playback-interlude
 *   node node_modules/tsx/dist/cli.mjs --test "tests/check-playback-interlude.mjs"
 *
 * 环境无关：全部夹具都在本文件里自造（假 lane），不需要运行中的应用、真实媒体或某个盘。
 * 它测的是**契约本身**（哪一路被暂停、何时恢复、何时放弃、谁持有这次暂停），不是浏览器里的
 * 元素状态 —— 元素层（`<audio>.paused` / `<video>.paused` / `currentTime`）与 `.vue` 模板的
 * 验收仍需实机走一遍（见 AGENTS.md 的「释义弹窗的播放插曲」与「TTS 朗读 / 插曲 owner 链路」条款）。
 *
 * ⚠️ 为什么这些断言值得单独存在：ADR-0034 的四条约束里有三条**看不到、只能推**——
 * ①「作用范围 = 正在响的那一路」而不是白名单；②「未曾在播则不恢复」；
 * ③「收尾时别路在响就放弃恢复」。它们错了不会报错，只会安静地少暂停一路、
 * 或多拉起一路播放。把这三条钉进断言，是让它们不必靠人肉回归来守。
 *
 * ADR-0037 起三个动作全部带 owner（`'popup'` = 释义弹窗触发源，`'tts'` = 朗读触发源），
 * 内部 `owners: Set<string>` 做引用计数：end/abandon 只注销自己的 owner，**全部松手才恢复/清记录**。
 * 单记录时代的缺陷（实机复现过）：弹窗开着点朗读 → 朗读播完把弹窗的记录消费掉 →
 * 音乐在弹窗仍开着时提前恢复。文件后半的「owner 引用计数」小节把这组嵌套语义钉进断言。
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

/** 三路的标准夹具：主 audio / 影子 / 视频（0.52.0 起五十音 lane 已随页面移除）。 */
const makeLanes = () => ({
  audio: makeLane('audio'),
  shadow: makeLane('shadow'),
  video: makeLane('video')
});

const interludeOf = (lanes) => usePlaybackInterlude({ lanes: Object.values(lanes) });

// ── ADR-0034 原回归面（单触发源视角，owner 固定为 'popup'）────────────────────
// 这一小节与 owner 化之前的 11 条断言逐条同义：只是把无参调用换成带 owner 的等价调用。

test('打开弹窗只暂停「正在响的那一路」，其余两路一个都不碰', () => {
  const lanes = makeLanes();
  lanes.video.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude('popup');

  assert.equal(lanes.video.pauseCalls, 1, '视频在响 → 视频必须被暂停');
  assert.equal(interlude.interludeLaneId.value, 'video');
  for (const id of ['audio', 'shadow']) {
    assert.equal(lanes[id].pauseCalls, 0, `${id} 没在响，不该被碰`);
  }
});

test('作用范围不是白名单：影子在响时也会被暂停（面板打开并不停影子）', () => {
  const lanes = makeLanes();
  // 「搜索页点单句试听 → 打开播放面板」时在响的是影子，而 openNowPlaying 不停它。
  lanes.shadow.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude('popup');
  assert.equal(lanes.shadow.pauseCalls, 1);
  assert.equal(interlude.interludeLaneId.value, 'shadow');

  interlude.endInterlude('popup');
  assert.equal(lanes.shadow.resumeCalls, 1, '关闭弹窗后影子要接着播');
});

test('关闭弹窗只恢复被本次暂停的那一路', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude('popup');
  interlude.endInterlude('popup');

  assert.equal(lanes.audio.resumeCalls, 1);
  assert.equal(interlude.interludeLaneId.value, null, '收尾后记录必须清空');
  for (const id of ['shadow', 'video']) {
    assert.equal(lanes[id].resumeCalls, 0, `${id} 不该被恢复`);
  }
});

test('打开前本来就没在播（用户手动暂停中）→ 关闭后保持暂停', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = false; // 用户手动暂停：pause 过，但仍"有目标"
  const interlude = interludeOf(lanes);

  interlude.beginInterlude('popup');
  assert.equal(interlude.interludeLaneId.value, null, '没有在响的路 → 不记任何一路');
  interlude.endInterlude('popup');

  for (const id of Object.keys(lanes)) {
    assert.equal(lanes[id].resumeCalls, 0, `${id} 不得被自作主张拉起来`);
  }
});

test('收尾时若已有另一路在响 → 放弃恢复，不打断新播放', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude('popup');
  assert.equal(interlude.interludeLaneId.value, 'audio');

  // 用户在弹窗开着时点了别的（例如队列里另一首视频）→ 播放上下文已变。
  lanes.video.sounding = true;
  interlude.endInterlude('popup');

  assert.equal(lanes.audio.resumeCalls, 0, '不能把原路拉起来');
  assert.equal(lanes.video.pauseCalls, 0, '更不能把新播放打断');
});

test('上下文把弹窗收走（切歌 / 关面板）→ 不恢复，且记录被清掉', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude('popup');
  interlude.abandonInterlude('popup');
  assert.equal(interlude.interludeLaneId.value, null);

  // 记录已清 → 紧接着的一次「用户关闭」不该恢复任何东西。
  interlude.endInterlude('popup');
  assert.equal(lanes.audio.resumeCalls, 0, '残留记录不得在下一次关闭上误触发恢复');
});

test('换词（弹窗开着又点了另一个词卡）不重开插曲：记录保住，关窗仍恢复最初那一路', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude('popup');
  assert.equal(interlude.interludeLaneId.value, 'audio');

  // 换词 = `openWordPopup` 被再调一次。此刻播放早已被暂停（audio.sounding 已是 false）。
  interlude.beginInterlude('popup');
  interlude.beginInterlude('popup');

  assert.equal(interlude.interludeLaneId.value, 'audio', '换词不得把记录清成 null');
  assert.equal(lanes.audio.pauseCalls, 1, '已经被暂停过的路不该被反复暂停');

  interlude.endInterlude('popup');
  assert.equal(lanes.audio.resumeCalls, 1, '一次插曲只对应一次恢复，不叠不欠');
});

test('abandon 之后可以重新开始一次插曲（记录不会被上一条卡死）', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude('popup');
  interlude.abandonInterlude('popup');
  assert.equal(interlude.interludeLaneId.value, null);

  // 上下文变了：换成视频在响。
  lanes.audio.sounding = false;
  lanes.video.sounding = true;
  interlude.beginInterlude('popup');
  assert.equal(interlude.interludeLaneId.value, 'video', '新一次插曲必须重新识别');

  interlude.endInterlude('popup');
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

test('制卡是第六条关闭路径：走 dismiss（不恢复），不是用户主动关闭', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.reject(new Error('stubbed: 本检查不发真实请求'));

  try {
    let closes = 0;
    let dismisses = 0;
    const cards = [];
    const popup = useWordDetailPopup({
      onAfterClose: () => {
        closes += 1;
      },
      onAfterDismiss: () => {
        dismisses += 1;
      },
      onCreateCard: (target) => {
        // 回调时点：词卡必须已经收走（`createCard` 里的 dismiss + `await nextTick`）。
        // DOM 层面的「先卸载再打开」仍需实机核验（见 change-log 的实机项）。
        cards.push({ target, visible: popup.isWordPopupVisible.value });
      }
    });

    await popup.openWordPopup(
      { surface: 'わから', base: 'わかる', reading: 'わかる', pos: '動詞-一般', lang: 'ja' },
      makeClickEvent(),
      { songId: 'song/a', lineTime: 12.5 }
    );

    await popup.createCard();

    assert.equal(closes, 0, '制卡不是用户主动关闭：不得走 onAfterClose（那会恢复被暂停的播放）');
    assert.equal(dismisses, 1, '制卡必须走 dismiss：放弃恢复、只清记录');
    assert.equal(cards.length, 1, '制卡回调只应触发一次');
    assert.equal(cards[0].visible, false, '回调前词卡必须已收走，避免与 Anki 弹窗同帧互压层级');
    assert.deepEqual(cards[0].target, {
      baseForm: 'わかる',
      reading: 'わかる',
      pronunciationSource: { language: 'ja', surface: 'わから' },
      pos: '動詞-一般',
      songId: 'song/a',
      hitTime: 12.5
    });
    assert.equal(popup.isWordPopupVisible.value, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('制卡入口的可用性：origin + 词元 + 制卡回调三者齐全才为真', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.reject(new Error('stubbed: 本检查不发真实请求'));

  try {
    let cards = 0;
    const withCallback = useWordDetailPopup({ onCreateCard: () => (cards += 1) });

    // 分词调试页 / 词频统计页没有歌词行上下文，不传 origin。
    await withCallback.openWordPopup(makeToken('心配'), makeClickEvent());
    assert.equal(withCallback.canCreateCard.value, false, '没有 origin 不得出现制卡');

    await withCallback.openWordPopup(makeToken('心配'), makeClickEvent(), { songId: 'song/a', lineTime: 3 });
    assert.equal(withCallback.canCreateCard.value, true, '有 origin + 词元 + 回调即可制卡');

    await withCallback.openWordPopup({ surface: 'built', base: 'build', pos: 'VERB', lang: 'en' }, makeClickEvent(), {
      songId: 'song/a',
      lineTime: 3
    });
    assert.equal(withCallback.canCreateCard.value, true, '英语词卡同样支持 Anki（ADR-0063）');

    await withCallback.openWordPopup({ surface: '사랑', base: '사랑', pos: 'NNG', lang: 'ko' }, makeClickEvent(), {
      songId: 'song/a',
      lineTime: 3
    });
    assert.equal(withCallback.canCreateCard.value, true, '韩语词卡支持 Anki（ADR-0082）');

    await withCallback.openWordPopup(
      { surface: 'bonjour', base: 'bonjour', pos: 'NOUN', lang: 'fr' },
      makeClickEvent(),
      {
        songId: 'song/a',
        lineTime: 3
      }
    );
    assert.equal(withCallback.canCreateCard.value, false, '非四语学习语种（如 fr）不显示 Anki');

    // 换词时 origin 跟着换，不残留上一次的行。
    await withCallback.openWordPopup(makeToken('痛い'), makeClickEvent(), { songId: 'song/b', lineTime: 9 });
    assert.equal(withCallback.canCreateCard.value, true);

    // 上下文收走 / 用户关闭后回到不可制卡，且 createCard 变成空操作。
    withCallback.dismissWordPopup();
    assert.equal(withCallback.canCreateCard.value, false, '收走后 origin 必须清空');
    await withCallback.createCard();
    assert.equal(cards, 0, '无 origin 时 createCard 不得回调');

    const withoutCallback = useWordDetailPopup({});
    await withoutCallback.openWordPopup(makeToken('心配'), makeClickEvent(), { songId: 'song/a', lineTime: 3 });
    assert.equal(withoutCallback.canCreateCard.value, false, '调用方没给制卡回调时不得出现按钮');
    await withoutCallback.createCard();
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('无 lane 在响 + 反复开合 = 恒等操作（弹窗与播放互不干扰的基线）', () => {
  const lanes = makeLanes();
  const interlude = interludeOf(lanes);

  for (let round = 0; round < 3; round += 1) {
    interlude.beginInterlude('popup');
    interlude.endInterlude('popup');
    interlude.abandonInterlude('popup');
  }

  for (const id of Object.keys(lanes)) {
    assert.equal(lanes[id].pauseCalls, 0, `${id} 不该被暂停`);
    assert.equal(lanes[id].resumeCalls, 0, `${id} 不该被恢复`);
  }
});

// ── owner 引用计数（ADR-0037）──────────────────────────────────────────────────
// 插曲有两个触发源（'popup' 释义弹窗 / 'tts' 朗读），可以**嵌套**持有同一次暂停。
// 不变式：`owners` 非空 ⟺ 记录非 null；end/abandon 只注销自己的 owner，全部松手才收尾。

test('嵌套持有：弹窗开着点朗读 → 朗读播完（end tts）不得消费弹窗的持有，关窗才恢复', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude('popup'); // 打开弹窗：暂停音乐
  assert.equal(lanes.audio.pauseCalls, 1);
  assert.equal(interlude.interludeLaneId.value, 'audio');

  // 弹窗开着时点「朗读单词」：插曲进行中 → 只登记 tts，不二次暂停、记录不变。
  interlude.beginInterlude('tts');
  assert.equal(lanes.audio.pauseCalls, 1, '嵌套 begin 不得二次暂停');
  assert.equal(interlude.interludeLaneId.value, 'audio', '嵌套 begin 不得改写记录');

  // 单词朗读播完 → end('tts')：只注销 tts，popup 仍持有 → **不恢复**。
  // （这正是单记录机制的实机缺陷：旧代码在这里把音乐提前拉起来了。）
  interlude.endInterlude('tts');
  assert.equal(lanes.audio.resumeCalls, 0, 'popup 仍持有 → 朗读收尾不得恢复');
  assert.equal(interlude.interludeLaneId.value, 'audio', '朗读收尾不得清掉弹窗的记录');

  // 用户关窗 → end('popup')：最后一个持有者松手，此刻才恢复。
  interlude.endInterlude('popup');
  assert.equal(lanes.audio.resumeCalls, 1, '全部松手才恢复');
  assert.equal(interlude.interludeLaneId.value, null);
});

test('反序嵌套：整句朗读中点开词卡 → 弹窗同样登记持有；先关窗不恢复，朗读播完才恢复', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude('tts'); // 整句朗读起播：暂停音乐
  assert.equal(lanes.audio.pauseCalls, 1);
  assert.equal(interlude.interludeLaneId.value, 'audio');

  // 朗读还在响时点词卡开弹窗：插曲进行中 → 弹窗登记为第二个持有者（不二次暂停）。
  interlude.beginInterlude('popup');
  assert.equal(lanes.audio.pauseCalls, 1);
  assert.equal(interlude.interludeLaneId.value, 'audio');

  // 先关弹窗 → end('popup')：tts 仍持有 → 不恢复（朗读还没完，音乐不能起来）。
  interlude.endInterlude('popup');
  assert.equal(lanes.audio.resumeCalls, 0, 'tts 仍持有 → 关窗不得恢复');
  assert.equal(interlude.interludeLaneId.value, 'audio');

  // 朗读播完 → end('tts')：最后一个持有者松手，才恢复。
  interlude.endInterlude('tts');
  assert.equal(lanes.audio.resumeCalls, 1);
  assert.equal(interlude.interludeLaneId.value, null);
});

test("end(owner) 对非持有者完全无操作：不消费别人的记录（popup 未登记时 end('popup') 空转）", () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  // 只有 tts 持有记录；popup 这条触发源从未 begin 成功过。
  interlude.beginInterlude('tts');
  assert.equal(interlude.interludeLaneId.value, 'audio');

  // 弹窗侧的收尾（例如 stopKey 在 dismiss 路径上的多余 end）不得替 tts 收尾。
  interlude.endInterlude('popup');
  assert.equal(lanes.audio.resumeCalls, 0, "owners 不含 popup → end('popup') 必须无操作");
  assert.equal(interlude.interludeLaneId.value, 'audio', '记录必须原样归 tts 持有');

  // tts 自己收尾才恢复。
  interlude.endInterlude('tts');
  assert.equal(lanes.audio.resumeCalls, 1);
  assert.equal(interlude.interludeLaneId.value, null);

  // 记录已清后再来一次 end：owners 已空 → 依旧无操作，不重复恢复。
  interlude.endInterlude('tts');
  assert.equal(lanes.audio.resumeCalls, 1, '重复 end 不得二次恢复');
});

test('abandon 按 owner 注销：单方 abandon 保留对方的持有，双方松手才清记录且不恢复', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude('popup');
  interlude.beginInterlude('tts'); // 嵌套：owners = {popup, tts}
  assert.equal(interlude.interludeLaneId.value, 'audio');

  // 弹窗侧上下文变化（切歌 / 面板收走）→ 只注销 popup；tts 仍持有 → 记录保留。
  interlude.abandonInterlude('popup');
  assert.equal(interlude.interludeLaneId.value, 'audio', "abandon('popup') 不得清掉 tts 的持有");
  assert.equal(lanes.audio.resumeCalls, 0, 'abandon 永不恢复');

  // tts 侧也 abandon（例如朗读上下文同样被收走）→ owners 空 → 记录清空，仍不恢复。
  interlude.abandonInterlude('tts');
  assert.equal(interlude.interludeLaneId.value, null, '全部松手才清记录');
  assert.equal(lanes.audio.resumeCalls, 0, 'abandon 路径清记录但不恢复');

  // 记录已清 → 随后任何收尾都不得误触发恢复。
  interlude.endInterlude('popup');
  interlude.endInterlude('tts');
  assert.equal(lanes.audio.resumeCalls, 0);
});

test('多 owner 收尾时另一路已在响 → 放弃恢复（ADR-0034 约束③在 owner 化后仍成立）', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  interlude.beginInterlude('popup');
  interlude.beginInterlude('tts');
  assert.equal(interlude.interludeLaneId.value, 'audio');

  // 插曲期间用户点了别的 → 播放上下文已变。
  lanes.video.sounding = true;

  interlude.endInterlude('tts');
  assert.equal(lanes.audio.resumeCalls, 0, '还有持有者 → 本来就不恢复');

  interlude.endInterlude('popup'); // 最后一个松手 → 走收尾判定：别路在响 → 放弃
  assert.equal(lanes.audio.resumeCalls, 0, '不能把原路拉起来');
  assert.equal(lanes.video.pauseCalls, 0, '更不能把新播放打断');
  assert.equal(interlude.interludeLaneId.value, null, '放弃恢复也要清记录');
});

test('无 sounding lane 时 begin 不登记 owner：静默开弹窗 + 静默朗读 → end/abandon 都拉不起播放', () => {
  const lanes = makeLanes(); // 全部不在响（用户手动暂停中 / 根本没播）
  const interlude = interludeOf(lanes);

  // 弹窗在无播放时打开：找不到 sounding lane → 不暂停、不登记 owner。
  interlude.beginInterlude('popup');
  assert.equal(interlude.interludeLaneId.value, null);

  // 弹窗内点朗读（TTS 不要求音乐在响）：同样找不到 lane → 不登记 owner。
  interlude.beginInterlude('tts');
  assert.equal(interlude.interludeLaneId.value, null, '无记录且无 sounding lane → 不得伪造记录');

  // 朗读播完 / 关窗 / 上下文收走：所有收尾对未登记者都是无操作 → 手动暂停不被拉起。
  interlude.endInterlude('tts');
  interlude.endInterlude('popup');
  interlude.abandonInterlude('tts');
  interlude.abandonInterlude('popup');

  for (const id of Object.keys(lanes)) {
    assert.equal(lanes[id].pauseCalls, 0, `${id} 不该被暂停`);
    assert.equal(lanes[id].resumeCalls, 0, `${id} 不得被自作主张拉起来`);
  }
  assert.equal(interlude.interludeLaneId.value, null);
});

test('同 owner 重复 begin = Set 幂等：异 key 切换朗读不重复持有，一次 end 即全部松手', () => {
  const lanes = makeLanes();
  lanes.audio.sounding = true;
  const interlude = interludeOf(lanes);

  // useTtsPlayer 的「异 key = 切换」会对同一 owner 再次 beginInterlude。
  interlude.beginInterlude('tts');
  interlude.beginInterlude('tts');
  interlude.beginInterlude('tts');
  assert.equal(lanes.audio.pauseCalls, 1, '同 owner 重复 begin 不得二次暂停');
  assert.equal(interlude.interludeLaneId.value, 'audio');

  // Set 不按次计数：一次 end 就注销该 owner 的全部持有 → 恢复恰好一次。
  interlude.endInterlude('tts');
  assert.equal(lanes.audio.resumeCalls, 1, '一次 end 即全部松手（Set 幂等，不欠不叠）');
  assert.equal(interlude.interludeLaneId.value, null);
});
