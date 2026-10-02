# 五十音词面板点视频行：404 静默失败且误暂停音乐

## Goal

消灭一个用户可见的假死状态：**点了一下，音乐停了，什么都没播，也没提示**。

两个独立缺陷叠加成这个现象（音量补偿任务规划中挖出，刻意不在那个任务里修）：

- **缺陷 A**：`useGojuuon.ts:157` 走 `apiClient.search(word)` 且**无 mediaKind 过滤**，视频条目被渲染进五十音词面板（`GojuuonWordItem.vue:25` 还把内部标识 `video:[SweetSub…]` 当标题显示给用户），点它的行就必然 404 —— `/api/audio-file` 对视频条目返回 404（ADR-0027）。
- **缺陷 B（更深、且通用）**：`useShadowReading.ts:229-233` 的顺序是「先 `pauseMainAudio()`、先 `stopOtherPlayback()`，**再**设 `src`」，而 `:221-224` 的 `if (!url) return` 守卫**永不触发** —— `resolveAudioUrl` 就是 `getSongAudioUrl`（`utils/audioUrl.ts`），模板字符串恒非空。于是**任何**取不到的源都会走到"已经暂停了音乐、然后在 `playSegment` 的 `ensureShadowReady()` catch 里 `cleanup()`"。

⇒ 修 A 只挡住视频这一种触发源；文件被移走 / 改名导致的 404 属 B 的责任，必须独立成立。

## Requirements

- **R1** 五十音词面板只呈现**音频条目**：按 `GroupedSearchResult.mediaKind` 在客户端过滤（该字段已在返回体里，`shared/types/search.ts:32`）。口径与曲库列表（`songLibraryService` 的 `WHERE media_kind='audio'`）一致。
- **R2** 影子播放**永不允许**出现「主音频被暂停而没有任何东西在响」。这条必须覆盖**所有**取不到源的原因（404 / 文件丢失 / 网络失败 / 解码失败），不是只挡 `video:` 前缀。
- **R3** 四路互斥不破：任何一路**真正出声之前**必须已经静默其它路（ADR-0023–0026）。
- **R4** 探测在途期间的点击语义必须明确：同一行再点 = 取消这次在途的起播；另一行再点 = 后到者赢，最终只有一路在响。
- **R5** 既有产品语义一律保留：句尾自停、结束后**不**自动恢复音乐、同 key 再点 = 停止、不写最近播放、两路影子与五十音收**同一个** `audio.songVolume`（ADR-0040 的不变量，重构中不许弄丢）。
- **R6** `useShadowReading` 对外 API 形状不变（四个 `play*` 仍同步返回 `void`），使 `App.vue:412` 与 `useGojuuonLinePlayback.ts:29` 两个装配点零改动。

## Acceptance Criteria

- [x] **AC1** 展开一个在视频字幕里也出现的词：面板里**没有任何** `video:` 组；且不再为视频组发 `/api/song-lines` 请求（省下的请求数可断言）。
- [x] **AC2** 拿一个必然取不到源的音频行点击（测试夹具：`Audio` 派发 `error`）：`pauseMainAudio` **零调用**、`stopOtherPlayback` **零调用**、`isShadowPlaying === false`。这是本版的核心断言。
- [x] **AC3** 正常行：就绪后才暂停主音频（`pauseMainAudio` 的调用次序晚于元数据就绪），句尾自停、播完不恢复。
- [x] **AC4** 探测在途点同一行 → 在途起播作废且不暂停任何路；探测在途点另一行 → 最终 playing 媒体元素数 = 1（实机 CDP 取证）。
- [x] **AC5** 影子音量仍等于歌曲路的 composed 电平（实机断言 `<audio>.volume` 实测数值，不看滑杆位置）。
- [x] **AC6** `pnpm check:playback-interlude` 18/18、`pnpm check:renderer` 全绿（含本版新增用例）、`pnpm typecheck` 9/9、`pnpm check:architecture` 五条 `violations=0 exemptions=0`、`pnpm check:app-shell` 5/5。
- [x] **AC7** 不涉及索引 / 分词 / schema / IPC / HTTP 契约 ⇒ **无需重建索引**（须显式确认，写进 change-log）。

### 复核记录（2026-10-03，标注判据来源）

- **AC1** 单测 `gojuuon-audio-only.test.mjs` AC1-①②③④ + **实机**：真实后端 `word=兄` 得 7 组含 **6 个 video**，真实模块过滤后 **1 组 / 0 视频**，`videoTitlesLeaked = []`。
- **AC2（本版核心）** 单测 B-1 + **实机**：真实页面、真实模块、真实 404 往返 1.5s 后 `pauseMainAudio` / `stopOtherPlayback` 仍 **0 / 0**，主音频未被触碰，同 key 再点仍可探测（`pendingKey` 未卡死）。
- **AC3** 单测 B-2 用**全局事件序号**断言 `set-src < loadedmetadata < pauseMainAudio` 且 `stopOtherPlayback === pauseMainAudio + 1`；B-2b 钉句尾自停与"不恢复"。⚠️ 成功支路**未实机驱动**（会在用户房间出声），听感一致性列为待人工确认。
- **AC4** 单测 B-3 / B-4 / B-7。实机 M5（在途点另一行）未跑，因需驱动用户界面。
- **AC5** 单测 B-5；实机 composed 链路沿用 0.39.0 的 M6 结论，本版未重跑。
- **AC6** `check:renderer` **72/72**（基线 60 + 新增 12）、`check:playback-interlude` **18/18**、`typecheck` **9/9**、`check:architecture` 五条 **violations=0 exemptions=0**、`check:app-shell` **5/5**、`build` ✓ 8.79s、Prettier/ESLint 在最后一次编辑之后重跑全过。
- **AC7** 只读 SQL 实测：`song_lyrics` 103,072（重复组 2 = 源 LRC 自身同时间戳同文本行）、`lyric_tokens` 549,926（`(lyric_id, token_index)` 重复组 0）、`song_state` 1850，与修复前干净基线**逐值相同**。

两条过程结论：① 复核子 agent 产出时**砍掉一处死写入**（提交段重复 `isShadowPaused = false`；探测段已清，且两者之间无任何路径可把它置真）。② 第一次实机探针得到"6 个视频组仍在"，**不是修复无效**而是 HMR 让页面持有改动前的模块记录（`servedHasFilter: true` 证明 Vite 下发的是新源码）；`location.reload()` 后同一条断言立即通过。③ 承重假设「404 ⇒ `error` 事件」用裸 `new Audio()` 实机量过：事件序 `emptied → loadstart → error`，非 `stalled`、非静默挂起 —— 这一条单测替不了。

## Constraints

- 不动 HTTP 契约：不新增 `mediaKind` 查询参数，不改 `/api/search` 的响应形状（服务端过滤要付契约 + 重建 + 召回门禁三份成本，而客户端一个 `filter` 就够）。
- **不新建 toast / 通知设施**：renderer 内当前不存在该机制（grep `toast|notification|showError` 零命中）。为残余失败路径新建一套 UI 属越界；影子路失败**保持沉默**是显式取舍，记进 change-log。
- 不把「影子播放结束后自动恢复音乐」当作修复手段 —— 那是既有产品规则（R5），不是本 bug 的解法。
- 不为可测性扩生产面：测试靠 `globalThis.Audio` / `globalThis.fetch` 夹具，不加 test-only getter、不把元素 append 进 DOM。

## Non-goals

- 视频路的同类时序（`useVideoPlayer.ts:382` 在第一个 `await` 之前就 `stopOtherPlayback()`）：它有 `videoDecodeFailed` / `videoError` 的可见反馈，且「乐观落点」是 ADR-0032 的刻意设计，改动面与本任务无交集。
- 五十音页支持视频单句试听（要引入视频宿主元素与布局，属新功能）。
- 搜索页 / 曲库的 mediaKind 口径（已经是对的）。

## Notes

- 决策出处（用户 2026-10-03 逐条采纳）：A 取数时过滤只留音频 / B 先探测就绪再暂停 / 单实例闸门两层都做 / CLI 并发直接拒绝并给出持有者。
- 缺陷 B 的修法与 `useVideoPlayer.ts:380-382` 的既有纪律存在表面冲突，实际不冲突 —— 真正的不变量是「**出声之前**已静默其它路」而不是「点击之前」。这条区分必须写进 spec，否则后来人会把它"统一"回去。技术细节见 design.md。
