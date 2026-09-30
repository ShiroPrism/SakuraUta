# 技术设计：全屏播放面板左栏 = 播放队列

## 1. 变更边界（最小行为差）

**最小行为差只有一条**：`leftTab === 'cover'` 时面板渲染的是专辑图 → 应渲染**当前播放队列的分组列表**。

这条行为位于 `NowPlayingOverlay.vue:40-46`（左栏内容区）。它**不需要**新的状态、新的数据通路或新的播放语义：

- 队列数据已存在：`usePlaybackQueue.playbackQueue`（`App.vue:270-273` 创建，`:160` 已绑给 `QueuePanel`）。
- "从某行播到曲末"已存在：`playQueueItem(index)` → `playResult(entry)`（`usePlaybackQueue.ts:58-64`）。
- "当前项"已存在：`currentQueueIndex` / `hasCurrentQueueItem`。

所以本任务的主体是**呈现层 + 接线**，不是逻辑层。唯一的"新逻辑"是**按歌分组的纯推导**与**滚入视野**。

## 2. 数据流

```
usePlaybackQueue.playbackQueue: QueueEntry[]   (平铺，命中句级)
        │
        ├─ QueuePanel.vue            （底栏滑出，平铺，不改）
        │
        └─ PlaybackQueueList.vue     （面板左栏新增）
             │  groupQueueBySong() 纯推导
             ▼
           QueueSongGroup[]  →  v-for  <SongHitsCard>  →  命中行
                                                          ├─ 点击 → onPlayEntry(flatIndex)
                                                          └─ #hit-actions 插槽 → Anki
App.vue 绑定：:queue / :current-index / :format-time / :on-play-entry / :open-anki-modal
```

**上下文归属**：整条链路都在**播放上下文**内。面板不读 `useSearch` / `search.results` / `selectedHit`，
不新增搜索↔播放的交叉边（ADR-0023 的两条边原样）。面板内点命中行 = 点队列项，属于播放上下文内部动作。

## 3. 组件契约

### 3.1 新增 `components/SongHitsCard.vue`（共用卡片，从 `SearchResultsPanel` 抽出）

职责：**一首歌 + 它的命中行**的纯展示（含命中行点击），尾部按钮由插槽注入。

```ts
interface Props {
  songId: string;                 // 卡片标题直接用 songId 原文（"Artist - Title"），与搜索页一致
  hits: SearchHitItem[];
  formatTime: (seconds: number) => string;
  /** 当前生效的命中行时间（同一卡内时间唯一）；面板队列传入，搜索页不传 */
  activeHitTime?: number | null;
  /** 命中行点击；两个调用方语义不同（搜索页=试听，面板=播到曲末） */
  onHitClick: (hit: SearchHitItem, index: number) => void;
  /** 命中行 DOM 注册（滚入视野用）；不传则不注册 */
  setHitRowRef?: (element: Element | null, index: number) => void;
}
// 插槽：#hit-actions="{ hit, index }"  —— 尾部按钮区（搜索页放 全局播放+Anki；面板只放 Anki）
```

- `activeHitTime` 命中时：命中行外层加 `bg-[var(--ok-brand-subtle)]`，时间戳旁渲染 `Volume2`（`h-3.5 w-3.5`），
  行上加 `aria-current="true"`。**不用彩色侧边竖条**（`DESIGN.md` §7）。
- 卡片标题是 `<div>`（非按钮）——搜索页现状即如此，且 D4 明确歌名不可点。

### 3.2 新增 `components/PlaybackQueueList.vue`（面板左栏队列列表）

```ts
interface Props {
  queue: QueueEntry[];
  currentIndex: number;
  formatTime: (seconds: number) => string;
  onPlayEntry: (index: number) => void;         // → App.vue playQueueItem
  openAnkiModal: (target: { baseForm: string; reading: string; songId: string; hitTime: number }) => void;
}
```

- 组件内 `computed` 做分组（一条单面板渲染关注点，按 `directory-structure.md`「one-panel rendering concern」留在组件内，不新建 util）：
  ```ts
  interface QueueSongGroup { songId: string; songTitle: string; entries: { entry: QueueEntry; index: number }[] }
  ```
  按 `songId` 首次出现顺序分组，卡内保序；`index` 保留**队列展平下标**，点击直接回传给 `playQueueItem`。
  **不变量**（写进 R2 验收）：`分组展平后的 index 序列 === 0..n-1` 严格递增 —— 保证视觉顺序 = 队列顺序，
  否则"下一条"会跳到视觉上不相邻的位置。`buildQueueFromResults` 是 `flatMap`（同歌命中连续），该不变量天然成立。
- 空态：`queue.length === 0` → 居中 `--ok-text-muted` 文案（R6）。
- 滚动容器：`ok-scroll min-h-0 flex-1 overflow-y-auto`，与搜索页结果容器同级。
- 滚入视野：`props.currentIndex` 变化或组件挂载时，取注册到的行元素，把容器 `scrollTop` 设为
  `rowEl.offsetTop - container.clientHeight / 2 + rowEl.clientHeight / 2`（clamp 到 `[0, scrollHeight - clientHeight]`），
  **瞬时**（直接赋值，不用 `scrollIntoView`：避免连带滚动祖先，也避免 smooth 过渡）。
  不可量（`clientHeight === 0`）或无行元素时走**有界重试 0 / 140 / 380ms**（同仓 `centerLocatedEntry` /
  `requestActiveLyricCenter` 的既有口径），全部失败则静默放弃（不抛错、不打扰）。

### 3.3 改动 `components/SearchResultsPanel.vue`

`<li>` 卡片与命中行 markup（`:45-109`）替换为一次 `<SongHitsCard>` 调用，尾部按钮移入 `#hit-actions` 插槽：
`playHit` → `onHitClick`（语义不变，仍 `selectSearchHit`）；`playHitGlobally` / `openAnkiModal` 原样保留在插槽里。
**行为零变化**（R7 的验收就是证明）。

### 3.4 改动 `components/NowPlayingOverlay.vue`

- `LEFT_TABS` → `[{ id: 'queue', label: '播放队列' }, { id: 'tokenization', label: '分词' }]`。
- 删 `AlbumCoverView` 的 import / 模板分支 / `coverUrl` prop。
- 新增 props：`playbackQueue`、`currentQueueIndex`、`playQueueEntry`、`openAnkiModal`；左栏 `v-if="leftTab === 'queue'"` 渲染 `PlaybackQueueList`，`v-else` 仍是 `TokenizationPanel`。
- 样式与动画（入场闸门、`animationend` 前缀匹配、保险丝）**一律不动**。

### 3.5 类型收口：`NowPlayingLeftTab`

`'cover' | 'tokenization'` 在 4 处重复（`usePlaybackPanels.ts:19`、`useTokenizationSync.ts:15`、
`NowPlayingOverlay.vue:175,246`）。本次值集变更正好是这类重复的最坏情况，故收口到 `types/ui.ts`：

```ts
/** 全屏播放面板左栏页签（ADR-0024） */
export type NowPlayingLeftTab = 'queue' | 'tokenization';
```

纯类型别名，**零运行时变化**；用 `grep -rn "'cover'" apps/desktop/src` 作为"改全了"的证据。

### 3.6 术语与文案（R8）

- `WordStatsView.vue:18,335`；`useWordStats.ts:105,153`（注释）。
- `router.ts:28` label、`useAppNavigation.ts:18` `PAGE_TITLES.playlists` →「歌单」；
  `PlaylistListView.vue:10`、`PlaylistDetailView.vue:40`、`usePlaylists.ts:37`、`mockData.ts:102`。
- **不动的**：`mockData.ts:88,94` 的 `Apple Music / YouTube Music 播放列表链接`（外部平台专名）；
  `Playlist` 类型、localStorage 键 `okashi:playlists`、路由 id `playlists`。
- 文档：`CONTEXT.md`（已写两词条）、`DESIGN.md` §7 + §11、`.trellis/spec/frontend/index.md` 的
  Domain Terms 段、新增 `docs/adr/0024-*.md`、新增 `change-log/0.27.0.md`。

## 4. 取舍与备选

| 决策 | 备选 | 为何选它 |
| --- | --- | --- |
| 抽出共用卡片 `SongHitsCard` | 在面板里复制一份 markup | 复用指南 Pattern 2 明确反对 80% 相似的组件；"视觉一致"最可靠的保证是同一个组件 |
| 分组推导留在组件内 `computed` | 新建 `utils/queueGroups.ts` | 这是单面板渲染关注点（`directory-structure.md`），且无前端单测基础设施，抽出去只是多一层 |
| 面板内点行 = `playQueueItem`（seek 到该行、播到曲末） | ① 单句试听（同搜索页）② 从 0 秒整曲 | ① 学习场景要能接着听下去；② 队列里不一定存在 `time === 0` 的项，会把游标打成 `-1`，高亮与上/下一首一起失效 |
| 只标记命中行，不标卡片 | 卡片也高亮 | 队列单位是命中句；两级高亮互相干扰，且违反克制原则 |
| 手写 `scrollTop` | `scrollIntoView({block:'nearest'})` | 避免连带滚动祖先元素；也避免 `smooth` 行为（本项目对滚动时序极敏感） |
| 侧栏入口改名「歌单」 | 保留「播放列表」 | 否则新界面与侧栏同屏两个近义名（用户已确认） |

## 5. 兼容性 / 回滚

- **不涉及**：数据库、IPC、preload、`env.d.ts`、`packages/*`、持久化格式。旧数据无需迁移。
- **回滚点**：本任务只碰 renderer 组件/composable/文案，`git revert` 单次提交即可回到「专辑图」形态；
  队列与播放器数据模型未被修改，回滚无状态残留（队列本就是会话内内存态）。
- **风险清单**
  1. `'cover'` 残留在未搜到的位置（类型收口 + grep 取证）。
  2. 误删 `useNowPlaying.currentCoverUrl`（最近播放依赖）→ R1 验收 4 单列。
  3. 分组后视觉顺序与队列顺序不一致（R2 验收 2 的不变量）。
  4. 滚入视野在面板入场期被静默放弃（R5 验收 4 的有界重试）。
  5. `pnpm typecheck` / `build` **都不检查 `.vue` 模板类型** → 唯一可信验收是实机走一遍（见 implement.md）。
