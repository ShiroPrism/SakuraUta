# 技术设计：分离搜索命中上下文与播放上下文

## 1. 边界

| 层 | 职责 | 本任务是否触碰 |
|---|---|---|
| `packages/*`（core / jp-nlp / lyric-parser / indexer / search / cli） | 领域模型、NLP、解析、索引、查询 | ❌ 零改动 |
| `apps/desktop/src/main/**`（handlers / server / services） | 落库、`/api/*` 端点 | ❌ 零改动（复用 `/api/song-lines`、`/api/audio-file`） |
| `shared/types` | main / preload / renderer 共用契约 | ❌ 零改动 |
| `preload` / `env.d.ts` / IPC | 桥接 | ❌ 零改动 |
| `renderer/types` | renderer 侧载荷类型 | ✅ 新增 1 个类型文件 |
| `renderer/utils` | 纯函数 | ✅ 新增 2 个 util，改 0 个 |
| `renderer/composables` | 状态与规则 | ✅ 新增 1 个，改 5 个 |
| `renderer/components` | 展示 | ✅ 新增 1 个，删 1 个，改 2 个（仅类型导入） |
| `renderer/views` | 页面 | ✅ 改 1 个（`SearchView.vue`） |
| `App.vue`（组合根） | 装配 | ✅ 改（新增 2 个跨子系统动作 + 2 处装配调整） |
| `CONTEXT.md` / `docs/adr` / `change-log` | 文档 | ✅ 新增/更新 |

**关键结论**：本任务**完全没有后端口径变化**，是一个纯 renderer 层的状态归属重构。所有"新能力"都只是把已有的影子播放与歌词行数据重新归属。

## 2. 决策记录

### D1 术语：「局部播放」归入既有的「单句播放」

`CONTEXT.md:100-102` 已定义**单句播放**并明确 `_Avoid_: 局部播放`。两者是同一概念，术语统一为「单句播放」。

界面文案需要区分两个动作，定为：

| 位置 | 文案 | 语义 |
|---|---|---|
| 命中行本体的动作 | 「试听这句」 | 单句播放（局部） |
| 面板工具栏主按钮 | 「全局播放」 | 全局播放器 |

`CONTEXT.md` 的 `_Avoid_` 行改为「试听（那是界面文案，不是领域术语）」，并把"局部播放"从禁用改为"界面文案可用"。

### D2 搜索页右栏 = 新组件 `HitContextPanel`，不复用 `LyricsMetadataPanel` 本体

- `LyricsMetadataPanel` 的领域实体是「LRC 文件的元信息」（`sourcePath` + 标签表 + 逐行条目），把命中窗口塞进去会让一个组件同时服务两个领域。
- `LyricsDisplayPanel` 已经是实时歌词的唯一载体，不得被非实时数据复用 —— 否则"唯一实时歌词组件"这条边界立刻失效（PRD R5.2）。
- `HitContextPanel` 只借用右栏的**版式契约**（10px 圆角卡片 + 顶部工具条 + `ok-scroll` 主体），不继承 `LyricsMetadataPanel` 的任何数据契约。

### D3 命中窗口 = 行窗口（命中行 ± 3 行）

理由：
- 命中的对象是**某一行的词**，读者需要"这句话的上下文"，行窗口直接对应这个需求。
- 时间窗口（± M 秒）在快歌与慢歌之间不稳定 —— 同一 M 会给出 2 行或 20 行。
- 段落边界需要额外定义"什么是段落"（空行？间隔阈值？），引入不需要的领域概念。
- 行窗口在实现上是 `slice`，同时天然给出"命中行在窗口内的下标"，而时间窗口需要二次查找。

常量：`HIT_CONTEXT_RADIUS = 3`。首尾不足直接截断（`slice` 天然行为），不补占位。

### D4 歌词行数据：`useSongLyrics` 升级为 **songId 键缓存**，两个读者

这是本任务唯一的数据层改动，也是满足 PRD R1.4（"不得新增第三套歌词状态"）的关键。

**问题**：今天 `useSongLyrics` 是单曲 `songLines: Ref<SongLine[]>`（`useSongLyrics.ts:12-21`），被播放链路独占消费（`useLyricsTimeline` ← `App.vue:328`）。命中上下文需要**另一首歌**的行 —— 若复用同一个 ref，播放链路会读到命中歌曲的歌词，`displayedSongLines` 与分词同步会跟着错位。

**方案**：把模块从"当前歌曲的行"改成"按 songId 的行缓存"，对外只暴露"取某首歌的行"：

```ts
export function useSongLyrics() {
  const linesBySongId = ref<Record<string, SongLine[]>>({});
  const pendingRequests = new Map<string, Promise<SongLine[]>>();

  const ensureSongLines = (songId: string): Promise<SongLine[]> => { /* in-flight 去重 + 命中缓存即返回 */ };
  const getSongLines = (songId: string): SongLine[] => linesBySongId.value[songId] ?? [];

  return { ensureSongLines, getSongLines };
}
```

- 播放链路：`const playbackSongLines = computed(() => songLineStore.getSongLines(audio.playingSongId.value))`
- 命中上下文：`songLineStore.getSongLines(selectedHit.songId)`
- **同一份缓存，两个投影，第三套状态为零。**

**in-flight 去重是必需的**：点「全局播放」时命中行与其音频会并发触发同一 songId 的加载，没有去重会发两次请求并把同一份数据写两次。

**不设缓存上限**：与既有 `useLyricsMetadata.metadataCache`（无上限）保持一致，避免本任务引入 LRU 复杂度。已在 PRD Notes 记录。

### D5 点击命中不触碰任何全局播放状态

对比今天：`App.vue:450` `playResult` → `useAudioPlayer.playResult` 写 `activeAudioUrl` / `playingSongId` / `currentPlayingHit` / `currentQueueIndex`（`useAudioPlayer.ts:58-93`），并且 `App.vue:452-459` 记「最近播放」。

新的点击命中路径：

```
SearchResultsPanel 点击
  → SearchView playHit prop
  → App.vue playSearchHit(hit)
      → hitContext.selectHit(hit)        // 搜索上下文状态
      → 单句播放（影子播放，独立 <audio>）
  → 不写 playingSongId / currentPlayingHit / currentQueueIndex / activeAudioUrl
  → 不写最近播放
  → 不打开全屏面板
```

**接受的可见副作用**：搜索页里底部播放条与队列面板的当前项不再随点击变化。这是"两套状态互不驱动"的证据，不是回归。

### D6 「全局播放」是进入全局播放器的唯一显式入口

```
App.vue playSearchHitGlobally(hit)
  → queue.replaceFromResults(search.results)   // 装载队列（D8）
  → queue 游标 = findQueueIndex(hit)           // 由 playResult 内的既有逻辑落位
  → playResult(hit)                            // 全局播放 + 记最近播放（既有函数，复用）
  → 不打开全屏面板
```

`playResult` 与 `playSongById` / `playSongFromList` 的既有语义与调用方**一律不动**（音乐库、播放列表、最近播放、队列面板继续走 `playResult`）。

### D7 搜索完成不再改写播放侧状态

删除 `useSearch` 的 `onSearchCompleted` 选项（`useSearch.ts:15`，调用点 `useSearch.ts:175`）与 `App.vue:289-292` 的接线。

理由：队列只服务全局播放，它的更新时机就该与全局播放的入口一致；否则"搜索"这个纯查询动作会持续改写播放侧状态 —— 正是本次要砍掉的耦合。

**连锁影响（已确认可接受）**：从音乐库播过之后再搜索，队列仍是音乐库那次的内容，直到点「全局播放」。从音乐库播放本来就不装载队列（`playSongFromList` 不碰队列），所以这条路径今天也是如此。

### D8 命中选中由「搜索结果集变化」驱动失效

新搜索产生新结果集后，旧选中的命中可能已不在结果里。规则：**结果集引用变化 → 清除选中**。

实现（无回调，纯数据驱动）：

```ts
useSearchHitContext({ results: search.results, ensureSongLines, getSongLines })
// 内部：watch(results, () => { selectedHit.value = null })
```

这样既满足 PRD AC5，又不需要为"清空选中"在 `useSearch` 里保留一个回调。

### D9 `DisplaySongLine` 收敛为单一来源 `DisplayLyricLine`

今天 4 处重复声明（`useLyricsTimeline.ts:6-12`、`LyricsDisplayPanel.vue:211-217`、`NowPlayingOverlay.vue:143-149`、`SearchView.vue:71-77`）。

新家：`renderer/types/lyrics.ts`，名字改为 `DisplayLyricLine`（中性，不写死"歌曲"；未来的字幕行是同一结构的不同来源）。

改名而非沿用 `DisplaySongLine` 的理由：这是**新增**的单一来源类型，借这次收敛顺手取一个中性名，符合 PRD R6.2；而 PRD R6.3 禁的是对既有组件/composable 的连带重命名，不冲突。

**注意**：`useLyricsTimeline` 的公开字段名 `displayedSongLines` **不改** —— 它是 `ViewBindingContext` 与多个组件 prop 的键名，改名属于连带重命名，超出范围。

### D10 影子播放：把"播放目标"从隐含音频源改为显式 `songId`

**当前缺陷**：`useShadowReading` 取音频地址用的是 `options.activeAudioUrl`（`useShadowReading.ts:144-145`），即**全局播放器当前那首歌**。搜索结果命中常属于另一首歌，现有机制开箱做不到 PRD R3.1.2。

**方案**：把音频解析从"外层挂一个 ref"改为"播放时按 songId 解析"。

```ts
useShadowReading({
  resolveAudioUrl: (songId: string) => string,   // App.vue 传 getSongAudioUrl
  volume,
  pauseMainAudio
})
```

四个播放入口（`playSingleLine` / `loopSingleLine` / `playMultipleSegments` / `loopMultipleSegments`）各追加一个**必填** `songId` 参数。

为什么必填而不是可选默认当前播放歌曲：可选默认值会把"放映目标"重新变成一个隐含状态 —— 正是今天这个缺陷的成因。必填后，每个调用点都必须回答"放哪首歌的这段"，语义闭合。

**零组件改动的关键**：`App.vue` 里的四个包装函数（`:619-627` 附近的解构 + `:142-146` 的绑定）承担注入：

```ts
const playSingleLine = (start: number, end: number | null, key: string) =>
  shadow.playSingleLine(start, end, key, audio.playingSongId.value);
```

因此 `NowPlayingOverlay` / `LyricsDisplayPanel` / `LyricsMetadataPanel` 的 prop 签名**完全不变**（仍是 `(startSec, endSec, key) => void`），影子播放的既有行为（同 key 再点 = 停止、暂停主音频、播完自停）逐字保留。

顺带删除 `useGojuuonLinePlayback.ts:18` 的 `gojuuonAudioUrl` ref（它存在的唯一理由就是给 `activeAudioUrl` 赋值）。

### D11 音频 URL 拼接收敛为 `getSongAudioUrl`

renderer 今天有 2 处重复（`useAudioPlayer.ts:62`、`useGojuuonLinePlayback.ts:49`）。收敛到 `renderer/utils/audioUrl.ts`。

`useAudioPlayer` 的 `activeAudioUrl` **保留**：它是全局播放器的状态（`<audio :src>` 绑它），不是重复逻辑 —— 只是拼接改调 util。

## 3. 数据流

### 3.1 搜索上下文（完全不含 `currentTime`）

```
search.results ─────────────┐
                            ├─► useSearchHitContext
用户点搜索命中 ──────────────┘        │
（SearchResultsPanel → SearchView     │
  → App.vue playSearchHit）           │
                                      ├─► selectedHit        （songId / time / tokens）
                                      │
songLineStore.getSongLines(songId) ───┼─► displayLines       （buildDisplayLyricLines）
   （shared, songId-keyed）            │
                                      └─► contextWindow      （sliceHitContextWindow ±3 → lines + hitIndex）

contextWindow ─► HitContextPanel ─► 渲染（命中行用独立高亮样式）
```

### 3.2 播放上下文

```
全局播放器（useAudioPlayer）
  playingSongId ─┬─► songLineStore.ensureSongLines(songId)
                 ├─► useLyricsMetadata → LyricsMetadataPanel
                 └─► useNowPlaying / useAppearance

  currentPlayTime ─► useLyricsTimeline ─┬─► displayedSongLines
                                        ├─► activeLyricIndex
                                        └─► timelineDisplayTime / romajiByTime
                                            └─► NowPlayingOverlay → LyricsDisplayPanel  ← 唯一实时歌词消费者
                                                （activeLyricIndex 另供 useTokenization 做行同步）
```

### 3.3 两条受控交叉边

| 边 | 起点 | 终点 | 是否改变全局状态 |
|---|---|---|---|
| **单句播放** | 命中上下文（点击命中 / 点击上下文行） | 影子播放（独立 `<audio>`，按 songId） | 否（只暂停全局音频，不改任何全局状态） |
| **全局播放** | 命中上下文的「全局播放」按钮 | 播放队列 + 全局播放器 | 是（装载队列、定位游标、切歌、记最近播放） |

除这两条外，搜索上下文与播放上下文之间**没有任何其他数据通路**。特别地：`useSearchHitContext` 的输入里**没有** `currentPlayTime`、`playingSongId`、`activeLyricIndex`。

## 4. 契约

### 4.1 新增类型

```ts
// renderer/types/lyrics.ts
/** 展示用歌词行：同时间戳的多条原始行已被合并为一行。 */
export interface DisplayLyricLine {
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
}
```

### 4.2 新增 util

```ts
// renderer/utils/lyricLines.ts
export const HIT_CONTEXT_RADIUS = 3;

/** 同时间戳合并成展示行（从 useLyricsTimeline:41-76 逐条等价搬移，含假名启发式）。 */
export function buildDisplayLyricLines(songLines: SongLine[]): DisplayLyricLine[];

/** 命中行在展示行里的下标；无匹配返回 -1。 */
export function findDisplayLineIndex(lines: DisplayLyricLine[], time: number): number;

/** 下一行时间 − 0.2s；末行为 null（沿用影子播放的兜底时长）。 */
export function getDisplayLineEndTime(lines: DisplayLyricLine[], index: number): number | null;

/** 命中窗口（含命中行在窗口内的下标）。 */
export function sliceHitContextWindow(
  lines: DisplayLyricLine[],
  hitIndex: number,
  radius?: number
): { lines: DisplayLyricLine[]; hitIndex: number };

/** 影子播放的活动键：同一命中重复点击要能识别为"同一个目标"。 */
export function buildLinePlaybackKey(songId: string, time: number): string;

// renderer/utils/audioUrl.ts
export function getSongAudioUrl(songId: string): string;
```

`getDisplayLineEndTime` 的 `-0.2s` 与 `LyricsMetadataPanel.vue:298` 的口径一致（同一领域规则，两处独立实现分属不同实体 —— 元信息条目 vs 展示行 —— 本次不合并，避免为了"看起来统一"改变任一侧行为）。

### 4.3 `useSearchHitContext` 签名

```ts
interface UseSearchHitContextOptions {
  /** 当前搜索结果集；引用变化即清除命中选中（D8）。 */
  results: Readonly<Ref<GroupedSearchResult[]>>;
  ensureSongLines: (songId: string) => Promise<SongLine[]>;
  getSongLines: (songId: string) => SongLine[];
}

// 返回
{
  selectedHit: Ref<SelectedSearchHit | null>,   // { songId, time, rawText?, tokens, songTitle }
  contextLines: ComputedRef<DisplayLyricLine[]>,   // 窗口切片
  hitLineIndex: ComputedRef<number>,               // 窗口内命中行下标，-1 表示无
  isLoadingContext: Ref<boolean>,
  contextError: Ref<string>,
  selectHit: (hit: SearchHitItem & { songId: string }) => Promise<void>,
  clearSelection: () => void
}
```

`songTitle` 用既有 `utils/songId.ts` 的 `parseSongIdFallback(songId).title`（与播放队列 `usePlaybackQueue.ts:25` 的口径一致）。

### 4.4 搜索页右栏契约（实施后修订）

> 原设计为自建 `HitContextPanel`（命中行 ±3 行的窗口 + `defineEmits`）。实机验证后撤销：
> 裁剪成 7 行丢掉了上下文，且必须另写一份滚动定位与高亮，等于立起第三份歌词列表渲染实现。
> 现行设计见下，理由见 ADR-0023 决策 4。

**右栏 = 头部（命中身份 + 全局播放入口）+ 复用 `LyricsMetadataPanel` 本体。**

`LyricsMetadataPanel` 只新增两个**可选** prop，不新增事件：

```ts
interface Props {
  // …原有 17 个 prop 不变（全屏面板的调用点零改动）
  /** 需要定位并高亮的条目时间。搜索上下文传命中句时间；全屏播放面板不传。 */
  selectedEntryTime?: number | null;
  /** 定位条目的文字标记（a11y 的非颜色线索），缺省为「命中」。 */
  selectedEntryLabel?: string;
}
```

组件内新增三件事：`isLocatedEntry(entry)`（时间匹配，容差 0.005s，与 `utils/lyricLines.ts` 同值）、`entryRowClass()`（三态：定位 / 多选选中 / 普通）、`centerLocatedEntry()`（用 `data-located-entry="true"` + `querySelector` 找目标，避免 v-for 内的函数 ref 陷阱）。

**为什么不给搜索页做一个"只读版"面板**：工具栏的显示开关、多选、复制、逐句播放与循环在这些上下文里都有意义（用户就是要拿命中那句去反复听），做只读版等于再造一个功能子集。全屏面板不传 `selectedEntryTime`，因此两处的差异只有"是否定位"。

**同名概念不得合并**：面板的定位高亮（命中上下文）与 `activeLyricIndex` 派生的当前播放行高亮（播放上下文）来源、驱动、样式都不同；影子播放的活动键（"哪一句正在被试听"）是第三个独立概念。三者各有各的状态。

**注入的播放目标**：组件 prop 仍是 `(startSec, endSec, key) => void`（与全屏面板同一套契约），`App.vue` 用两组包装函数分别注入"当前播放歌曲"与"选中命中歌曲"的 songId，组件侧零改动。

### 4.5 `useSongLyrics` / `useLyricsMetadata` 契约变化

| | 之前 | 之后 |
|---|---|---|
| `useSongLyrics.songLines` | `Ref<SongLine[]>`（当前歌曲） | **删除** |
| `useSongLyrics.fetchSongLines(songId)` | `Promise<void>`，覆写 `songLines` | **改名/改签名** → `ensureSongLines(songId): Promise<SongLine[]>` |
| `useSongLyrics.getSongLines(songId)` | — | 新增 |
| 缓存 | 无（单曲覆盖） | `Record<songId, SongLine[]>` + in-flight 去重 |
| `useLyricsMetadata` 的 `lyricsMetadata` / `isLyricsMetadataLoading` / `lyricsMetadataError` | 三个跟随 `playingSongId` 的 ref | **删除**，改为 `ensureLyricsMetadata(songId)` + `getLyricsMetadata` / `isLoadingLyricsMetadata` / `getLyricsMetadataError`（按 songId 查） |
| 自动加载 | `watch(playingSongId)` | `watch(options.primarySongId)`（行为不变） |

`useAudioPlayer` 的 `fetchSongLines` 选项随之改名为 `ensureSongLines`。`App.vue` 用 computed 把"当前播放歌曲那一份"投影回原来的 prop 名（`lyricsMetadata` 等），`NowPlayingOverlay` / `LyricsDisplayPanel` / `LyricsMetadataPanel` 的既有调用链零改动。

## 5. 兼容性与回滚

**兼容性**：本任务只改 renderer，无 API/DB/schema 变化，不需要重建索引。`useLyricsTimeline` 的对外字段名、`LyricsDisplayPanel` / `LyricsMetadataPanel` / `NowPlayingOverlay` / `QueuePanel` / `PlayerControls` / `BottomPlayerBar` 的 prop 签名全部保持 —— 回归面收敛在 App.vue 的装配与 4 个包装函数上。

**回滚**：按阶段回滚（见 `implement.md` 的验证门）。阶段 0–2 是纯新增（新 util / 新类型 / 新 composable / 新组件），未接线，回滚 = 删文件。阶段 3 起才动 `App.vue`；若阶段 3 出问题，`App.vue` 与 `useViewBindings.ts` 恢复到改动前即可，搜索页会自动回到旧行为（因为 `SimpleLyricsPanel` 此时才删）。

## 6. 已确认的既有缺陷（本次不修，仅记录）

- **`useAudioPlayer.isPlaying` 不是死状态**：它由 `App.vue:50-51` 模板的 `@play` / `@pause` 写入，并被 `useTokenizationSync`（`App.vue:366`）与 `BottomPlayerBar`（`App.vue:67`）消费。上一轮探索曾误报为"声明后从未赋值"（只搜了 TS 写入点，漏了模板指令）。PRD R7.5 已把它写成硬约束。
- `useWordStats.ts:28-32` / `:218` 与 `useWordDetailPopup.ts:25-29` / `:51` 是词详情弹窗的第二份实现。
- `useLyricsMetadata.entries` 与 `useLyricsTimeline.displayedSongLines` 是同一批 LRC 行的两套建模，靠 `time.toFixed(3)` 对齐（`LyricsMetadataPanel.vue:289` vs `useLyricsTimeline.ts:323`）。
