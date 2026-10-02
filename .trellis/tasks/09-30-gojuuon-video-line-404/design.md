# Design — 五十音视频行 404 与影子播放的「先探测、后提交」

## 1. 边界

只改两个渲染进程模块 + 两份新测试，不碰主进程 / IPC / HTTP 契约 / schema：

| 文件 | 改什么 |
| --- | --- |
| `composables/useGojuuon.ts` | `fetchWordLyrics` 在发 `songLines` 之前按 `mediaKind` 过滤 |
| `composables/useShadowReading.ts` | `startPlayback` 拆成「探测」与「提交」两段，副作用全部后移到提交点 |
| `tests/gojuuon-audio-only.test.mjs` | 新增（缺陷 A 的机械断言） |
| `tests/shadow-reading.test.mjs` | 新增（缺陷 B 的机械断言，本版核心） |

**零改动**（刻意）：`useVideoPlayer.ts`、`useAudioPlayer.ts`、`App.vue` 的两个装配点、`utils/audioUrl.ts`、`useGojuuonLinePlayback.ts`、`GojuuonWordItem.vue`、`usePlaybackInterlude.ts`。

## 2. 缺陷 A：过滤点为什么在 `fetchWordLyrics`

`apiClient.search(word)` 只接受一个词（`apiClient.ts:143`），加服务端参数要付「HTTP 契约 + 调用方类型 + 召回门禁」三份成本，而 `GroupedSearchResult.mediaKind` **已经在返回体里**（`shared/types/search.ts:29-34`）。

过滤必须放在 `Promise.all(groups.map(... songLines))` **之前**，否则省不下那 N 次 `/api/song-lines`。放这一处的另一个理由：`GojuuonWordItem.vue:24` 直接 `v-for="group in lyrics.groups"`，取数面滤干净 ⇒ 组件不必知道 mediaKind 的存在，`video:[SweetSub…]` 这种内部标识也不再有机会出现在标题位。

口径来源：与曲库列表一致（音频专用）。五十音页的用途是**词 → 歌词行 → 跟读**，视频条目在该页不可播也不该被呈现为可播。

## 3. 缺陷 B：探测与提交分离

### 3.1 现状为什么必然假死

`startPlayback` 是同步的，它把所有副作用（`:230 pauseMainAudio`、`:233 stopOtherPlayback`、`:246 src=`）排在同一拍里，而"这个源到底放不放得出来"只能在 `playSegment` 里 `await ensureShadowReady()` 之后才知道 —— 那时主音频早已被暂停。`:221-224` 想用 `if (!url)` 兜住，但 `url` 由模板字符串拼出来，恒非空 ⇒ 守卫是死的，注释里那条"目标解析失败时什么都不动"的意图从未真正实现过。

### 3.2 新形状

```
startPlayback（保持同步签名，R6）
 1. 空 segments → return
 2. 同 key 且正在播 → 停止（既有；必须在任何 await 与任何副作用之前）
 3. 同 key 且在途（pendingKey === key）→ 世代自增作废在途探测，清 pendingKey，return   ← 新增，R4
 4. 世代自增，generation = playbackGeneration
 5. 【只动自己】清本模块的播放状态（isShadowPlaying / shadowActiveKey / segments / timeupdate 监听）
    + 设 src + 设 volume + pendingKey = key
    ⚠️ 不 pause() 自己的元素以外的任何东西：不调 pauseMainAudio、不调 stopOtherPlayback
 6. await ensureShadowReady()
    失败 → 若仍是当前世代：清 pendingKey，return（**什么都不动**，主音频继续播）
 7. 世代已失效 → return（被更新的一次点击取代）
 8. 【提交点】pauseMainAudio() → stopOtherPlayback() → isShadowPaused=false
    → 写 isShadowPlaying / shadowActiveKey / shadowIsLooping / segments → pendingKey=''
    → void playSegment(segments[0], generation)
```

顺序里有两处是**故意反直觉**的，都有理由：

- **步骤 5 先清自己的状态**：换 `src` 必然中断自己正在播的那一句，若不清，探测期间 UI 会显示"在播 A"而实际无声。清掉之后探测窗口内的读数是"什么都没在播、主音频仍在播"——**两句都是真话**；失败时它继续是真话。这是本版把「假死」变成「无事发生」的关键。
- **步骤 8 把静默排在出声之前，而不是把点击排在静默之后**：见 §3.3。

### 3.3 与 ADR-0026 / `useVideoPlayer.ts:380-382` 的关系（原文逐条核对过，不是自我重读）

视频路的注释写着「⚠️ 互斥必须在**第一个 await 之前**（R4.4）：否则'点视频 → 紧接着点单句试听/全局播放'会出现两路同时出声（ADR-0026 的教训）」，而本版把影子路的静默**推迟到 await 之后** —— 表面看是违反它。逐字读 ADR-0026 决策 1 后结论相反：本版是**落实一条自写下从未生效的约束**。

- 第 34 行「必须在第一个 `await` 之前调」带括号限定 **「（全局播放器侧）」**，其理由也是那个方向（"先试听、再全局播放"会有一小段叠加）。**约束对象是 `useAudioPlayer`，本版不碰它。**
- 第 35 行「必须放在 `startPlayback` 的两处 `return` 之后（**同 key 停止、取源失败**）。那两条分支是'什么都不做'，不该影响别的播放器」—— ADR 写下时假定 `if (!url)` 就是"取源失败"那条分支，而它恒不触发 ⇒ 这条约束**从未生效过**。本版把"取源失败"变成真可判定（探测不就绪即失败），`stopOtherPlayback()` 仍排在它之后 ⇒ 顺序照 ADR。
- 第 29 行「影子的 `stopOtherPlayback` **紧跟在 `pauseMainAudio()` 之后**」—— 本版把这两个副作用一起后移到提交点，相邻关系不变。
- 第 41 行「单句播放自身行为不变：启动即暂停全局、句尾自停、结束后不自动恢复」—— "启动"读作"播放启动"而非"点击"，本版成立（AC3 实测）。

于是真正的不变量是 **R3：任何一路真正出声之前必须已经静默其它路**，不是「点击之前」。视频路把认领排在 await 之前，是因为它从认领到 `play()` 之间**没有"可能失败且不该生效"的分叉**（失败只回滚乐观落点，不会留下"我已暂停你却没播"）；影子路有。

⇒ **ADR-0026 需追加一条带日期的修订注记**：记录「取源失败」分支的实现形状由同步 `if (!url)` 改为就绪探测，并写明"影子路的静默排在探测之后"不违反第 34 行（那条限定于全局播放器侧）。正文散文零改动，`git diff --numstat docs/adr/` 删除列必须为 0。

两路的差别用一句话概括：**能保证出声的路可以提前认领；可能不出声的路必须把副作用压到确认出声为止。**

窗口安全性：提交点之后到 `play()` 之间只剩已 resolve 的 promise 的微任务（`readyState` 已 ≥1，`ensureShadowReady` 立即返回），而用户点击是宏任务，不可能插在中间 ⇒ 不存在"两个影子实例各静默对方一次然后同时出声"的新窗口。

### 3.4 `pendingKey`（在途世代身份）为什么必须有

`useGojuuonLinePlayback.ts:44` 和搜索面板都用 `shadowActiveKey` + `isShadowPlaying` 做同 key 判定。本版把这两个状态推迟到提交点才写，于是探测窗口内它们都还是旧值 ⇒「再点同一行」会被判成"切换目标"而不是"取消"，会再起一次探测。`pendingKey` 就是"这次在途请求的身份"，它只在探测期间有意义，提交或作废时清空。

不加 `isShadowLoading`：没有任何 UI 消费者（R6 之外的新状态会让面板按钮要决定"探测中显示什么"，那是新功能）。

### 3.5 探测不加超时（取舍）

`/api/audio-file` 失败会走 HTTP 404 ⇒ 媒体元素必然派发 `error`，不需要计时器；真正会"永不 resolve"的只有服务端挂起，而挂起期间用户可以：再点同一行（步骤 3 作废在途）、点另一行（世代自增顶掉）。加超时反而要处理"超时后探测又成功了"的竞态。⇒ 保持无超时，并在 AGENTS 回归条目里写明取消路径。

### 3.6 失败保持沉默（取舍）

`resolveAudioUrl` 的守卫（`:221-224` 的 `if (!url)`）**删掉**而不是补强：它的意图现在由探测真正执行，留着一个恒假分支会让人以为不变量由它守着。renderer 内没有 toast 设施（grep 零命中），为残余失败路径新建一套提示属越界；且本版把失败的表现从"音乐被无故暂停"降级为"点了没反应"，已是可感知的改善。

## 4. 数据流

```
五十音展开一个词
  → /api/search?word=X ──(groups 含音频与视频)──→ 【本版】按 mediaKind 滤
  → 仅音频组 → /api/song-lines?songId=… × N
  → 点某一行 → playLine(payload) → playSingleLine → startPlayback
       → 设 src → await loadedmetadata | error
             error → 什么都不做（主音频未被暂停）      ← 本版核心
             就绪   → pauseMainAudio + stopOtherPlayback → seek → play → 句尾 cleanup
```

## 5. 兼容性与回滚

- `useShadowReading` 对外 API 形状不变 ⇒ 两个装配点零改动；`useShadowReading` 被实例化两次（`App.vue:412` 搜索/歌词面板、`useGojuuonLinePlayback.ts:29` 五十音），两路共享本模块 ⇒ **一处修好两路**。
- 音量注入不变：两路影子仍收同一个 `audio.songVolume` 对象（ADR-0040 不变量，AC5 实机复核）。
- 插曲语义不变：`usePlaybackInterlude` 的 lane 只读状态，不读时序；`check:playback-interlude` 18 条须原样绿。
- 分两个 commit（A 与 B），**B 可独立回滚**：A 单独成立（挡住视频这一类触发源），B 单独成立（任何失败都不假死）。回滚 B 会退回"404 会静默暂停音乐"，但不会破坏 A。

## 6. 风险

| 风险 | 缓解 |
| --- | --- |
| 探测推迟导致"点击到底栏音乐暂停"有几十毫秒延迟，用户以为没点到 | 探测窗口内该行仍是未激活态，点击不产生第二次认领；本地 `loadedmetadata` 实测在亚 100ms 级 |
| 世代号语义变多（在途 / 提交 / 被顶掉）| `pendingKey` 只在探测期存在，提交即清；测试用例逐条钉住三种同 key 点击 |
| 误伤 `useVideoPlayer` 的 R4.4 | 不动视频路；把 §3.3 那句区分写进 `.trellis/spec/frontend/hook-guidelines.md` |
| 视频行被过滤后用户以为"这个词视频里没有" | 属 R1 的显式取舍；change-log 里写明该面板的定义域是音频条目 |
