# 实现记录与验证

## 执行顺序（实际）

1. `composables/usePlaybackInterlude.ts`（新增）—— 契约的状态归属：`beginInterlude` / `endInterlude` / `abandonInterlude` + 只读投影 `interludeLaneId`，lane 形状 `{ id, isSounding, pause, resume }`。
2. `composables/useAudioPlayer.ts` —— 补 `pauseAudio()` / `resumeAudio()`（后者不调 `stopOtherPlayback`，只吞 AbortError）。
3. `composables/useVideoPlayer.ts` —— 补 `resumeVideo()`，与既有 `pauseVideo()` 配对（不打断别路、保留句尾边界、元素已卸载则静默放弃）；同步补 `UseVideoPlayer` 接口与 `buildApi` 暴露。
4. `composables/useGojuuonLinePlayback.ts` —— 转出 `pauseGojuuonLine` / `resumeGojuuonLine`，使影子二成为同形 lane。
5. `composables/useWordDetailPopup.ts` —— 新增 `onAfterClose` / `onAfterDismiss` 与 `dismissWordPopup()`；`closeWordPopup()` 加「当时真的开着才通知」守卫；`openWordPopup()` 的 `onBeforeOpen` 收窄为「**关闭 → 打开**」的边沿；抽取 `resetPopupState()`。
6. `composables/useTokenization.ts` —— 透传三个回调；两处内部关闭（`watch(playingSongId)`、`watch(isTokenizationPanelVisible)`）改走 `dismissWordPopup` 并导出。
7. `App.vue` —— 装配四路 lane 与三个回调（554 行，晚于四路依赖 325–429、早于 `tokenization` 583）；`pauseMainAudio` 改为委托 `audio.pauseAudio()`，删掉手写 `element.pause()`。

### 实现过程中自查出并补掉的一个洞（「换词」）

首版写成"每次点词卡都通知 `onBeforeOpen`" + "`beginInterlude` 每次重扫并清记录"。
两者叠加会让**弹窗开着时点另一个词卡**把记录清成 `null`（重开那一轮必然扫不到在响的路 ——
播放刚被自己暂停），于是用户最终关窗时**什么都不恢复**。

修法两侧各一道守卫：`openWordPopup` 只在「关闭 → 打开」的边沿通知；
`beginInterlude` 在插曲进行中为**无操作**（清记录只留给 `abandonInterlude` / `endInterlude`）。
取舍理由：残留记录最坏只是恢复一次无处可恢复的对象（各路 `resume` 静默放弃），
而记录被误清是用户可见的"关窗后不恢复"。

## 门禁结果

| 门禁 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过（8 个包 + 桌面端） |
| `pnpm --filter @okashi/desktop build` | 通过（renderer 2594 modules / 8.30s） |
| `pnpm exec eslint <7 个改动文件>` | 通过（零输出） |
| `pnpm check:playback-interlude` | 11/11 通过 |

## 新增回归检查：`tests/check-playback-interlude.mjs`

环境无关（自造假 lane + `fetch` 打桩，不需要运行中的应用 / 真实媒体 / 某个盘），入口登记在根
`package.json` 的 `check:playback-interlude`。覆盖 R2–R5 里**看不到、只能推**的约束：

1. 作用范围 = 正在响的那一路（**不是** audio+video 白名单）；
2. 未曾在播则不恢复；
3. 收尾时别路在响就放弃恢复；
4. 换词不重开插曲（记录保住）+ 弹窗只在「关闭 → 打开」的边沿通知；
5. `closeWordPopup` / `dismissWordPopup` 在"本来就没开"时为 no-op。

**对拍（证明断言抓得住 bug，不只是恒真）**——五处退化写法分别只让对应断言变红：

| # | 退化写法 | 变红的断言 |
| --- | --- | --- |
| A | 去掉 `endInterlude` 的「别路在响就放弃」守卫（无条件恢复） | 「收尾时若已有另一路在响 → 放弃恢复」（1 条） |
| B | 退回白名单 `id === 'audio' \|\| id === 'video'` | 「作用范围不是白名单：影子在响时也会被暂停」（1 条） |
| C | 无在响的路时也记一条 `'audio'` | 「打开前本来就没在播」（1 条）+「无 lane 在响 = 恒等操作」（1 条） |
| D | `openWordPopup` 每次点词卡都通知 | 「弹窗只在关闭 → 打开的边沿通知一次」（1 条） |
| E | `beginInterlude` 每次重扫并清记录 | 「换词不重开插曲」（1 条） |

五处均已在同一轮内撤除，最终 11/11 通过。

## 待办：实机验收（**未完成**）

本机**没有运行中的 dev 实例**（`127.0.0.1:9222` 拒绝连接、无 `electron.exe`；仅 3001 后端在监听），
且沙箱内 Electron 起不来（已知，2026-09-20）。因此 AC1–AC9、AC11 的**元素层**判据
（`<audio>.paused` / `<video>.paused` / `currentTime` / 四路 `playing` 数）**尚未执行**。

- 改的是 `.vue` 与组合根，`typecheck` 与 `build` **都不检查 `.vue` 类型** ⇒ 唯一可信验收是实机走一遍。
- 需要在交互式终端 `pnpm dev:desktop`（视频项**不要**加 `--disable-gpu`），随后按 `prd.md` 的 AC1–AC11
  走一遍九宫格；断言请取元素真值 + `interlude.interludeLaneId`，不看图标。
- 最易漏的一条：AC4（影子一在响时点词卡 —— 面板打开并不停影子）。
