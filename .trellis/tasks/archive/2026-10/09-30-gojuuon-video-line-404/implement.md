# Implement — 五十音视频行 404 与影子播放时序

验证顺序按阶段推进；**每个阶段的门禁必须在最后一次编辑之后重跑**（上一批就栽在"改完没重跑 Prettier/ESLint 就报绿"）。

## S0 前置（已完成，勿重复）

- [x] 逐条复核债务卡上的 `file:line`：`useGojuuon.ts:157`（无过滤）、`useShadowReading.ts:221-224`（死守卫）、`:229-233`（先暂停后设 src）、`useGojuuonLinePlayback.ts:30`（`resolveAudioUrl: getSongAudioUrl`）、`utils/audioUrl.ts`（模板字符串恒非空）、`shared/types/search.ts:29-34`（组上有 `mediaKind`）、`GojuuonWordItem.vue:24-25`（直接 `v-for` groups 并把 songId 当标题）。
- [x] 确认测试基建：`check:renderer` = `node --test tests/*.test.mjs`（**只收 `.mjs`**），`.mjs` 经 tsx 可直接 import `.ts`；`globalThis.Audio` / `globalThis.fetch` 可在 import 前注入夹具 ⇒ 两个缺陷都能机械断言，不必只靠实机。

## S1 缺陷 A：五十音只取音频条目

1. `useGojuuon.ts` `fetchWordLyrics`：把 `payload.results ?? []` 先按 `group.mediaKind !== 'video'` 过滤，**再** `Promise.all(... songLines)`。
2. `apps/desktop/tests/gojuuon-audio-only.test.mjs`（新增）：stub `globalThis.fetch` 返回含音频组与视频组的 `/api/search` 夹具，断言 ①`groups` 只剩音频 ②对视频组**没有** `/api/song-lines` 请求 ③音频组照常拿到 lines。

验证：`pnpm check:renderer`（新增用例全绿）+ `pnpm typecheck`。

回滚点：S1 独立 commit，可单独 revert。

## S2 缺陷 B：先探测、后提交

改 `useShadowReading.ts`，按 design §3.2 的八步：

1. 保留步骤 2 的"同 key 正在播 = 停止"判定在原位（任何 await 与副作用之前）。
2. 新增模块内 `let pendingKey = ''`；步骤 3 的同 key 在途取消。
3. 把 `resolveAudioUrl` 的 `if (!url) return` 死守卫删除（design §3.6），并把 `:219-220` 那段注释的意图改写到探测结果上。
4. 拆出 `await` 段：设 src + 设 volume（只动自己）→ `await ensureShadowReady()`；失败即清 `pendingKey` 并 return，**不得**调用 `pauseMainAudio` / `stopOtherPlayback`。
5. 提交点顺序固定：`pauseMainAudio()` → `stopOtherPlayback?.()` → 写 `isShadowPaused=false` 与四个状态 ref → `pendingKey=''` → `void playSegment(...)`。
6. `stopShadowReading()` 里补 `pendingKey = ''`（与世代自增同拍）。
7. 保持 `startPlayback` 同步签名（内部 fire-and-forget），四个对外入口不动。

`apps/desktop/tests/shadow-reading.test.mjs`（新增，本版核心）：用假 `Audio` 类（可派发 `loadedmetadata` / `error`、可断言 `src` 与 `volume`）覆盖：

- **B-1** 失败路径：派发 `error` ⇒ `pauseMainAudio` 零调用、`stopOtherPlayback` 零调用、`isShadowPlaying === false`、`shadowActiveKey === ''`。
- **B-2** 成功路径：`pauseMainAudio` 的调用**晚于** `loadedmetadata`（用调用序号证明次序）。
- **B-3** 在途同 key 再点 ⇒ 作废在途、零暂停、`pendingKey` 清空。
- **B-4** 在途点另一行 ⇒ 只有最后一次提交生效（`shadowActiveKey` = 后者），且 `pauseMainAudio` 恰好一次。
- **B-5** 音量在探测之前就设到 `options.volume`（沿用 ADR-0040 的注入，别在重构里丢掉）；`volume` 变化仍同步到元素。
- **B-6** 同 key 正在播再点 = 停止（既有语义不回归）。

验证：`pnpm check:renderer` + `pnpm check:playback-interlude`（18 条必须原样绿）+ `pnpm typecheck`。

## S3 全量自动化门禁

```bash
pnpm typecheck
pnpm --filter @okashi/desktop build
pnpm check:renderer
pnpm check:playback-interlude
pnpm check:architecture
pnpm check:app-shell
npx prettier --check <本次全部改动文件>
npx eslint <本次全部改动代码文件>     # ⚠️ 必须在最后一次编辑之后跑
```

预期：`check:renderer` 从 60 增至 60 + 新增数（A 侧 ≥3、B 侧 ≥6）；`check:architecture` 五条 `violations=0 exemptions=0`（零新增豁免）。

## S4 实机验收（dev 实例 + 裸 CDP 127.0.0.1:9222）

**起实例前必须 `netstat` 查 5173/3001/9222 并复用已有实例** —— 上一批就是两实例并发把 `song_lyrics` 写成了两倍。判据一律取元素实测数值与 Network 事件，不看滑杆位置、不看截图。

| # | 断言 | 取证方式 |
| --- | --- | --- |
| M1 | 展开一个视频与音频都含该词的词：面板内**无** `video:` 文本 | DOM 读 `GojuuonWordItem` 渲染出的组标题文本 |
| M2 | 五十音页不再为视频组发 `/api/song-lines` | `Network.enable` 收集 requestWillBeSent，比对 songId 集合 |
| M3 | **假死不再发生**：用 `Network.setBlockedURLs` 拦掉 `/api/audio-file` 后点一行 ⇒ 主 `<audio>.paused === false` 且影子无声 | CDP Network + 元素属性 |
| M4 | 解除拦截后同一行再点 ⇒ 正常起播、主音频被暂停、句尾自停、播完不恢复 | 元素 `paused` / `currentTime` |
| M5 | 探测在途点另一行 ⇒ 未暂停的媒体元素数 = 1 | `document.querySelectorAll('audio,video')` 过滤 `!paused && readyState>0` |
| M6 | 影子音量 = 主控 × 歌曲补偿（composed） | 先设补偿 `-6 dB`，再读影子所在路的 `<audio>.volume` 实测值对满精度 |
| M7 | console error 0 条 | `Runtime.consoleAPICalled` |
| M8 | 零副作用：`song_lyrics` / `lyric_tokens` 行数与 `/api/library-revision` 不变 | 只读 SQL + `/api/library-revision` |

收尾：`Network.setBlockedURLs([])` 解除拦截、补偿恢复 `0 dB`、一次性探针删除、不留验证残留。

## S5 规范与文档同步

- `.trellis/spec/frontend/hook-guidelines.md`：新增一条纪律 —— 「能保证出声的路可以提前认领互斥；可能不出声的路必须把副作用压到确认出声为止」（附 design §3.3 与 `useVideoPlayer.ts:380-382` 的区分，防止后来人把两者统一回去）。
- `apps/desktop/AGENTS.md`：「改单句试听 / 影子播放」回归条目补本版不变量（失败不得暂停主音频；`pendingKey` 取消路径；不得为失败路径新建 toast）。
- `CONTEXT.md`：若「影子播放」已有词条则补一句"取不到源时什么都不动"，没有词条则不新建（本文件不复述实现）。
- `change-log/0.39.1.md`（新建小版本；**不改** `package.json` 的 version —— 与 change-log 序列早已脱钩）。
- `docs/adr/0026-playback-exclusivity-and-optimistic-cursor.md`：**追加一条带日期的修订注记**（正文散文零改动）—— 记三件事：① 决策 1 第 34 行「必须在第一个 `await` 之前调」原文带括号限定「（全局播放器侧）」，不覆盖影子路；② 第 35 行要求的「取源失败」分支自写下起一直是死的（`if (!url)` 恒不触发），本版由就绪探测落实；③ 影子路的 `pauseMainAudio` / `stopOtherPlayback` 现在排在探测之后，二者"紧邻"关系不变。复核：`git diff --numstat docs/adr/` 删除列必须为 **0**（本版不动任何 Status 行）。

## S6 提交与归档

按仓库纪律分 commit，**不 push**：

1. `fix(desktop): 五十音词面板只取音频条目`
2. `fix(desktop): 影子播放先探测就绪再暂停主音频 —— 404 不再留下假死`
3. `docs: 影子播放副作用时序纪律 + change-log 0.39.1`
4. `chore(trellis)`：任务产物 → 归档（目录移动单独成 commit，只含移动 + task.json 状态戳）

## 边界提醒（执行中容易踩）

- 不许顺手改 `useVideoPlayer.ts` 的认领时机（Non-goal）。
- 不许为了让 TTS / 影子元素可查而把它们 append 进 DOM（上一批已确立的取舍）。
- 删除 `if (!url)` 守卫时**同时**删除它上面那段注释里对它的依赖描述，别留下"有守卫"的假象。
- S2 之后所有门禁重跑一遍，包括 Prettier/ESLint。
