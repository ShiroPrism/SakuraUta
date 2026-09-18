# C3 技术设计：搜索页视频组件与媒体类型标注

> 跨子任务已冻结部分见父 `design.md` §2.8–§2.10 / §4.4 / §4.6。本文件写本任务自己的实现设计。
> 消费的上游契约：`SearchHitItem.mediaKind`（C1）、`useVideoPlayer`（C2）、`/api/lyrics-metadata` 的字幕分支（C1）。

## 1. 组件结构与布局契约

```
VideoPlaybackPanel.vue
├─ 根：flex h-full min-h-0 flex-col overflow-hidden        （与 LyricsMetadataPanel 同形，便于投进同一槽位）
├─ 上半「视频舞台」：flex-none，高度上限（不超过容器 56%）
│   └─ <div class="relative flex items-center justify-center bg-[var(--ok-surface-3)]">
│        ├─ owner 时：<video ref class="max-h-full max-w-full object-contain" />
│        └─ 非 owner 时：占位（说明视频正在另一处播放 + 「在此播放」次级按钮）
├─ 下半「字幕列表」：min-h-0 flex-1 overflow-y-auto（ok-scroll）
│   └─ 完整列表（不是 ±N 窗口）+ 上下 spacer（= 容器半高，保证首/末行也能居中）
└─ 状态覆盖层：加载中 / 无字幕 / 解码失败（替换下半区域内容，不遮视频）
```

规则：

1. **不裁切**：`object-contain` + `max-h-full max-w-full`；舞台容器本身不给固定 `aspect-ratio`，让视频用自身比例撑开，超出则被 `max-h` 约束。禁止 `object-fit: cover`。
2. **高度分配**：上半 `flex-none` 且 `max-h-[56%]`；下半 `flex-1 min-h-0`。这样「完整字幕列表 + 能放多少放多少」在下半自然成立，不需要算行数（C3 prd R2.3 的取舍）。
3. **不做工具栏**：没有「翻译 / 罗马音 / 时间轴 / 多选 / 复制」那一排（那是 `LyricsMetadataPanel` 的能力，视频面板本期不提供）。面板里只允许一个次级入口：「在全屏面板中打开」（复用既有打开面板的回调），且仅搜索页宿主显示。
4. **行形制**沿用 `LyricsDisplayPanel.vue:37-47` 的既有约定：`flex flex-col items-center text-center` + 同样的 `transition-[…] duration-[360ms]` + 活动行 `font-semibold text-[var(--ok-brand-text)]` / 非活动 `text-[var(--ok-text-muted)]`，行样式复用 `getLyricLineStyle`（从 `useLyricsDisplay` 取，**不重写**）。原文 `span.block`，译文 `span`（`text-[0.56em] text-[var(--ok-text-secondary)]`，与音频面板同形）。
   - 与音频面板的差异：**没有** `furiganaEnabled` 与 `showLyricRomaji` 两个 span（本期不做注音/罗马音）。别为了「一致」补上。
5. **居中滚动**：把 `useLyricsTimeline` 里那段 rect 差值的滚动定位**原样提取**成 `renderer/utils/centerRowInScroller.ts`（签名 `(container, row, mode: 'instant' | 'smooth') => void`），`useLyricsTimeline` 内部改为调用它（**行为逐字不变**：不改 0/140/380 的重试结构、不改三个触发点、不改 `cancelSmoothScroll` 的用法），视频面板调同一个。
   - ⚠️ 提取时的验收：`LyricsDisplayPanel` 的首屏落位与跟随滚动行为必须与提取前**完全一致**（这是内存里记着「拿不到行 ref 时直接 return、无重试 = 最易被静默丢弃处」的那段代码，别顺手重构它）。
6. **跟随纪律**：视频面板自己持一个「用户已手动滚动」标记（`@wheel` / `@pointerdown` / `@touchstart` 与音频面板同一组事件），置位后暂停跟随；用户点击某行或 `songId` 变化时复位。**不复用** `useLyricsTimeline` 的那套（它与音频播放上下文的重试结构绑死）。

## 2. 数据来源与当前行

| 数据 | 来源 | 说明 |
| --- | --- | --- |
| 字幕行（原文 + 译文 + 时间） | `/api/lyrics-metadata`（C1 的字幕分支）→ 既有 `useLyricsMetadata` 或搜索上下文的 `hitContext.lyricsMetadata` | **同一个** `LyricsFileMetadata.entries` 形状；视频条目免费可用 |
| 当前播放时间 | C2 的 `videoCurrentTime` | 全屏面板宿主用它 |
| 搜索页的「激活行时间」 | `video.currentVideoSongId === hit.songId ? videoCurrentTime : hitEntryTime` | 调用方算：未开播时用命中句时间（静态），开播后跟播放 |
| 是否跟随 | 搜索页 = 否（静态定位）；全屏面板 = 是 | 与「命中上下文是静态、播放上下文跟着走」的既定区分对齐 |

**当前行** = 最后一个 `time ≤ 激活时间` 的条目（全应用同一规则）。首次落位（含搜索页传入 `hitEntryTime`）用 `mode: 'instant'`，跟随用 `'smooth'`。

## 3. 接线与 `playNext / playPrevious` 的修正

### 3.1 需要统一的三处

现状：`getPlayingHit` = `audio.currentPlayingHit`（`App.vue:275`）；`playEntry` = `playResult` → `audio.playResult`（`App.vue:276,484`）；`audio.playNext/playPrevious` 直接读队列下标并走**内部** `playResult`（`useAudioPlayer.ts:162-180`）→ 视频条目会被交给 `<audio>`，必然错。

### 3.2 处置

```ts
// 1) usePlaybackQueue 增加一个最小的游标写入口（游标归它所有，写入口也该在它这里）
setCursorToHit(hit: SearchHitItem): void      // findQueueIndex(hit) → currentQueueIndex

// 2) 组合根：把「当前播放的命中」统一成两个媒体类型的合并值
const currentPlayingHit = computed(() => audio.currentPlayingHit.value ?? video.currentVideoHit.value);
// 传给 usePlaybackQueue 的 getPlayingHit 改为读它（让队列替换时视频条目也能重对齐游标）

// 3) 组合根：统一的入队播放动作（唯一的媒体分派点）
const playQueueEntry = async (hit: SearchHitItem) => {
  if (hit.mediaKind === 'video') {
    queue.setCursorToHit(hit);                 // 视频不走 audio.playResult，游标要显式写
    await video.playVideoLine(hit.songId, hit.time);
  } else {
    await audio.playResult(hit);               // 音频侧乐观写入维持原样，别重复写游标
  }
};

// 4) 上一条 / 下一条上移到组合根，并补上守卫（顺手修掉 ADR-0026 记的遗留）
const playNext = async () => { if (!queue.canPlayNext.value) return; const t = queue.playbackQueue.value[queue.currentQueueIndex.value + 1]; if (t) await playQueueEntry(t); };
const playPrevious = async () => { if (!queue.canPlayPrevious.value) return; const t = queue.playbackQueue.value[queue.currentQueueIndex.value - 1]; if (t) await playQueueEntry(t); };
```

- `useAudioPlayer` 的 `playNext` / `playPrevious` **删除**。已确认调用方只有 `App.vue:73-75`（底栏 props）与 `App.vue:839-840`（投影），以及 `types/ui.ts:79-80` 的**接口签名**（签名不变，实现换成根侧函数）。
- 删除前必须再 grep 一次，确认没有新增消费方；若发现别处依赖，则改为「保留但委托」（`options.playEntry` 注入）。
- 视频条目的全局播放入口（搜索页「全局播放」）走同一条 `playQueueEntry`：先 `queue.replaceFromResults(...)`，再 `playQueueEntry(hit)`，最后 `panels.openNowPlaying()`。

### 3.3 底栏

- 传播放/暂停统一动作：`currentMediaIsVideo ? video.toggleVideo() : audio.togglePlay()`。
- 进度与时长：`currentMediaIsVideo ? { t: videoCurrentTime, d: videoDuration } : { t: currentPlayTime, d: currentDuration }`。
- 标题/歌手：`parseSongIdFallback(stripMediaPrefix(songId))`；未播任何媒体时保持现状。

## 4. `VideoPlaybackPanel` 契约

```ts
interface Props {
  songId: string;                       // 视频条目的 songId（含 video: 前缀）
  entries: LyricsMetadataEntry[];       // 来自 C1 的字幕元信息分支（time / rawText / translationText）
  isLoading: boolean;
  error: string | null;
  activeTime: number;                   // 激活行时间（调用方按 §2 的规则算）
  follow: boolean;                      // 搜索页 false（静态定位）/ 全屏面板 true（跟随）
  isPlaying: boolean;
  videoError: string | null;
  videoDecodeFailed: boolean;
  attachVideoElement: (el: HTMLVideoElement | null) => void;
  detachVideoElement: (el: HTMLVideoElement | null) => void;
  seekVideo: (time: number) => void;
  toggleVideo: () => void;
  onOpenNowPlaying?: () => void;        // 仅搜索页宿主传（面板里不传）
  formatTime: (seconds: number) => string;
}
```

`props` 惰性求值：`attach/detach` 由模板 ref 回调直接调用（`(el) => el ? attachVideoElement(el as HTMLVideoElement) : detachVideoElement(...)`）；组件内**不持有**播放器状态。

## 5. 与音频侧的刻意差异（防止后人「统一」）

| 维度 | 音频条目 | 视频条目 | 为什么刻意不同 |
| --- | --- | --- | --- |
| 点命中行 | 单句试听（播到句尾自停） | seek 到该句起点并**继续播** | 视频是线性媒体，停在句尾会断在半句话上 |
| 注入注音/罗马音 | 有（分词映射） | 无 | 本期范围外；视频面板只做「原文 + 译文」 |
| 面板工具栏 | 有（翻译/罗马音/时间轴/多选/复制） | 无 | 多选/复制/句子播放那套是歌词学习能力，本期不搬到视频 |
| 右栏页签（全屏面板） | 滚动歌词 / 歌词元信息 | 无页签，整体就是视频面板 | U2 的「整体替换」要求 |
| 播放元素 | 全局唯一 `<audio>` | 宿主持有的 `<video>` + owner 协议 | 视频画面必须长在视图里 |

## 6. 新增 / 改动的接线点清单

| 文件 | 改动 |
| --- | --- |
| `components/VideoPlaybackPanel.vue` | 新增 |
| `components/SongHitsCard.vue` | 标题行加媒体类型徽标（可选 prop，保持既有调用方无需改） |
| `components/BottomPlayerBar.vue` | 徽标 + 播放/暂停分派 + 进度来源切换 |
| `components/NowPlayingTitleBar.vue` | 显示媒体类型徽标（与底栏同一个 atom） |
| `components/NowPlayingOverlay.vue` | 右栏按当前条目的 `mediaKind` 整体切换；视频条目下隐藏右栏页签 |
| `views/SearchView.vue` | 右栏按 `hit.mediaKind` 切换（音频不变） |
| `composables/usePlaybackQueue.ts` | 新增 `setCursorToHit` |
| `composables/useAudioPlayer.ts` | 删除 `playNext` / `playPrevious`（上移到组合根 + 补守卫） |
| `composables/useViewBindings.ts` | 搜索页与面板需要的视频相关 props 投影（加字段，不改形状） |
| `App.vue` | 装配 `useVideoPlayer`、统一 `currentPlayingHit`、`playQueueEntry`、根侧 prev/next、四路互斥接线（C2 已列） |
| `types/ui.ts` | 仅在需要时补新 props 的签名；`playNext/playPrevious` 签名保持不变 |
| `utils/centerRowInScroller.ts` | 新增（从 `useLyricsTimeline` 原样提取） |

## 7. 风险

| 风险 | 处置 |
| --- | --- |
| 提取 `useLyricsTimeline` 的居中代码会碰到内存里反复强调的敏感区 | 只做「搬家 + 调用」，不改重试结构与触发点；验收 = 音频歌词首屏落位与跟随行为与改动前一致（实机走一遍） |
| 两个宿主实例（搜索页 / 面板）同时挂载 | 由 C2 的 owner 协议保证只有一个在播；非 owner 宿主只显示占位，不绑 `src`（避免两个解码上下文） |
| 删除 `useAudioPlayer.playNext/playPrevious` 影响面 | 已确认只有底栏与类型签名消费；删除前再 grep；必要时退化为「保留但委托注入」 |
| 徽标加进 `SongHitsCard` 会影响面板内的队列卡片 | 徽标是同一个 atom，队列卡片也显示它是**期望行为**（队列里视频/音频混排时需要区分） |
| 视频条目在队列里被「上一条/下一条」走到时的加载延迟 | 本地文件重新 `load()` 是毫秒级；不做预加载（父 design.md §5 的 Out） |
