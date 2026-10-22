# 播放队列双模式与来源快照——技术设计

## 1. 目标与边界

本设计在 renderer 内把现有「命中句队列」提升为**单一活动队列 + 双模式**：

| 模式 | 队列单位 | 装载来源 | 游标身份 | 推进 |
| --- | --- | --- | --- | --- |
| `hits` | 搜索命中句 | 搜索「入队播放」/ 搜索卡片 ▶ | `songId + time` | 手动逐句，保持现状 |
| `tracks` | 歌曲 | 曲库 / 文件夹 / 在线歌单点击 | `songId` + 队列下标 | 手动逐曲 + 自然结束自动下一首 |

不新增后端表、API、IPC 或第二播放器。队列仍由 `usePlaybackQueue` 单点持有，播放仍走现有 `playResult` / `playVideoLine` 分派。

## 2. 数据契约

### 2.1 队列来源

在 renderer 类型层新增判别联合，而不是给现有 `QueueEntry` 塞可空字段：

```ts
type PlaybackQueueMode = 'hits' | 'tracks';

type PlaybackQueueSource =
  | { kind: 'search'; label: string }
  | { kind: 'library'; label: string }
  | { kind: 'folder'; label: string }
  | { kind: 'online-playlist'; label: string };

interface TrackQueueEntry {
  mode: 'tracks';
  songId: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  mediaKind: 'audio';
  /**
   * 在线歌单的原始可播放能力。本地曲库条目恒为 true。
   * 它只用于点击/自动推进失败后的显式提示，不用于把不可取源曲目从队列里剔除。
   */
  playable: boolean;
}

interface HitQueueEntry extends QueueEntry {
  mode: 'hits';
}

type PlaybackQueue = { mode: 'hits'; source: PlaybackQueueSource; entries: HitQueueEntry[] }
  | { mode: 'tracks'; source: PlaybackQueueSource; entries: TrackQueueEntry[] };
```

落地位置优先 `apps/desktop/src/shared/types/search.ts` 或新建 `shared/types/playbackQueue.ts`。**不要**在组件里各自声明局部联合；两个呈现面与 `useDerivedDataRefresh` 必须消费同一份类型。

### 2.2 可见列表快照的载荷

`SongListPanel` 已在本地持有 `filterQuery` / `sortField` / `sortOrder` / `filteredSongs`。新增播放事件时**必须把当时的 `filteredSongs` 原样带出**：

```ts
defineEmits<{
  play: [payload: { song: SongListRow; visibleSongs: SongListRow[] }];
}>();
```

理由：组合根只拿得到原始 `songs`，重新筛选会得到第二份筛选实现；在点击点捕获 `filteredSongs` 是唯一“所见即所得”的边界。排序后的顺序已包含在数组顺序里，不传排序元数据。

`SongListRow` 是 View 内部展示行，不能直接进共享队列类型：本地行没有 `playable`，远程行带 `remote.audio` 展示枚举。点击事件在 View 的透传层完成一次显式投影：

```ts
const toTrackQueueEntries = (rows: SongListRow[]): TrackQueueEntry[] =>
  rows.map((row) => ({
    mode: 'tracks',
    songId: row.songId,
    title: row.title,
    artist: row.artist,
    album: row.album,
    durationSec: row.duration,
    mediaKind: 'audio',
    playable: row.remote ? row.remote.audio !== 'unavailable' : true
  }));
```

本地三个入口用同一映射；在线歌单额外保留 `playable=false` 条目（R2/R4 要求不剔除）。**不要**把 `SongListRow` 直接塞进 `TrackQueueEntry[]` 以省一次映射——那会让 `@shared/types` 依赖 renderer 的展示行。

View 透传壳（`LibraryView` / `FoldersView` / `PlaylistView`）必须把整个 payload 继续上抛，不能只保留 `songId`。`PlaylistView` 需要从 `SongListRow` 映射成远程曲目展示信息时，仍以现有 `rows` 与 `detail.tracks` 为准，不在 View 内另造筛选逻辑。

### 2.3 来源文案

来源文案由装载点生成，队列 owner 不反解析 songId：

| 入口 | source.kind | label |
| --- | --- | --- |
| 曲库页 | `library` | `歌曲 · 整个曲库` |
| 文件夹页 | `folder` | `文件夹 · ${selectedNode.relativePath || selectedNode.name}` |
| 在线歌单 | `online-playlist` | `在线歌单 · ${detail.playlist.name}` |
| 搜索命中 | `search` | `搜索结果 · ${queryMeta.word || searchQuery}` |

在线歌单的 `SongListRow` 没有 `mediaKind`，因此曲目条目统一写 `mediaKind: 'audio'`。若未来远程视频出现，另立类型扩展，不在本任务用 `any` 兜底。

## 3. 队列 owner

`usePlaybackQueue` 从 `ref<QueueEntry[]>` 改为 `ref<PlaybackQueue>`（或保留两个 ref，但必须只有一个 `mode` owner）。建议：

```ts
const activeQueue = ref<PlaybackQueue>({
  mode: 'hits',
  source: { kind: 'search', label: '' },
  entries: []
});
```

保留兼容投影给现有消费者：

- `playbackQueue`：给词频统计与既有命中 UI 的 `songIds` 投影（按 mode 取 entries）。
- `currentQueueIndex`：仍是单一游标。
- `canPlayPrevious` / `canPlayNext`：按 mode 判断边界；命中模式与曲目模式都是下标边界。
- `hasCurrentQueueItem`：仍只判游标有效。

新增 API：

- `replaceFromResults(results, sourceLabel)`：保留现有命中装载，补 source。
- `replaceFromTracks(entries, source)`：整体替换曲目队列。
- `playQueueItem(index)`：按 mode 分派给组合根注入的 `playTrackEntry` 或现有 `playEntry`。
- `alignCursorToSongStart(songId)`：曲目模式按 songId 找首个条目；命中模式保持现有“该歌第一条命中”。
- `currentEntry` / `queueMode` / `queueSource`：供两个呈现面与 `App.vue` 的 `ended` 自动推进使用。
- `removeQueueItem(index)`：仅命中模式可执行；曲目模式为 no-op（UI 不渲染按钮）。

**不要**把两个模式拆成两个 composable 或两个队列实例。底栏、全屏面板、上一条/下一条与词频范围都必须读同一个 owner。

## 4. 播放分派

### 4.1 曲目队列装载与播放

在组合根新增：

```ts
const playTrackQueue = async (payload: {
  entries: TrackQueueEntry[];
  source: PlaybackQueueSource;
  targetSongId: string;
}) => {
  queue.replaceFromTracks(payload.entries, payload.source);
  queue.alignCursorToSongStart(payload.targetSongId);
  await playSongById(payload.targetSongId);
};
```

曲目队列条目都是 `audio`，统一走现有 `playSongById`。视频条目仍由搜索命中队列的 `playQueueEntry` 分派；不要把视频塞进曲目模式。

`playTrackQueue` 在播放前检查目标条目的 `playable`：为 `false` 时不调用 `playSongById`，保留队列、把错误写到组合根的 `error`，并**不移动游标**（因为这次没有“已到达的落点”）。这条守卫只在显式点击/自动推进的入口生效；远程取源在播放器内部失败时仍走既有 `playResult` 错误路径。

**窄窗口交互**：曲目队列行是普通的 `<button type="button">`，点击即播放；不得嵌套移除按钮。曲目模式不渲染任何移除控件；命中模式仍由 `SongHitsCard` / `QueuePanel` 现有按钮承载。

`playSongFromList` 保留给“只播放、不装队列”的旧内部路径时，必须确认没有 View 仍调用它；本次所有用户可见列表入口改为 `playTrackQueue`。若没有其他调用点，可删除 `playSongFromList` 或把它收窄为内部 helper，避免出现“两个点击语义”。

### 4.2 自动连播

自动推进只在组合根发生：

- 主 `<audio>` 增加 `@ended="onAudioEnded"`。
- `onAudioEnded` 仅当 `queue.mode === 'tracks'` 且 `canPlayNext` 时调用现有 `playNext()`。
- `playNext()` 的 `playQueueEntry` 对曲目模式走 `playSongById`；对命中模式保持 `playQueueEntry`。
- 视频曲目不在曲目模式中，因此不需要给视频加自动推进；若未来扩展，必须单独设计视频 `ended` 与宿主生命周期。

不要在 `useAudioPlayer` 内直接调用 `playNext`，否则会形成“播放器依赖队列动作”的循环；`ended` 事件通过模板回到组合根是现有架构的显式接线。

**防止重复推进**：`ended` 可能因手动切歌/换源产生一次迟到的旧事件。`onAudioEnded` 必须以“当前媒体仍在曲目队列当前项上”为守卫（比较 `currentMediaSongId` 与 `queue.currentEntry.songId`），不匹配则直接返回。不要在 `useAudioPlayer` 里维护第二份“是否已自动推进”的布尔量。

### 4.3 失败语义

现有 `playResult` 在失败时回滚 `currentPlayingHit` 与游标并写 `error`。曲目队列自动推进时：

- 先 `alignCursorToSongStart(target)` 再播放（与手动点击一致）。
- 若失败，`playResult` 已回滚到上一项；组合根不再自动重试或跳过。
- `onAudioEnded` 在失败后不会再次触发（没有成功起播），错误保持可见，符合 R4。
- `playable=false` 的条目由 `playTrackQueue` 的前置守卫直接拒绝：不移动游标、不调用播放器、不尝试取源；错误文案沿用既有在线歌单取源失败的用户可见措辞，不新增第二套错误码。

## 5. 呈现面

### 5.1 全屏面板 `PlaybackQueueList.vue`

按 mode 分支：

- `hits`：保留现有 `groups` / `SongHitsCard` / 滚动抑制 / Anki / 命中高亮逻辑，尽量零改动。
- `tracks`：新增纯展示表：
  - 表头：`# / 歌曲 / 专辑 / 时长`
  - 行：编号、封面 + 标题 + 歌手、专辑（`—` 回落）、`formatTime(durationSec)` 或 `--:--`。
  - 形制对齐 `SongListPanel`：行高 72px、`px-6`、`rounded-lg` + 边框 + `--ok-surface-1` 卡片底；
    「歌曲」单元格为 40px 封面（`getSongCoverUrl(songId)`，失败退 `Music` 图标）+ 歌名（medium、可截断）
    + 下方 muted 歌手名。
  - 当前行高亮：`--ok-current-track-bg`（暗色 22% / 亮色 10% 品牌混色）实心底 +
    1px `--ok-brand-muted` 边 + 半粗 `--ok-brand-text` 标题 + `Volume2` + `aria-current` +
    绝对定位 3px 品牌圆角左侧状态条；hover 用 `--ok-current-track-bg-hover`（26% / 14%），
    不改变 72px 行高或列宽。
  - 曲目模式右下角固定 36×36 圆形定位按钮（`Crosshair`），几何/配色/焦点/禁用态与
    `SongListPanel` 的定位控件一致。`currentIndex < 0` 或越界时禁用，文案为
    「当前播放歌曲不在播放队列中」；有效时点击先取消定位重试与上一段平滑滚动，再以
    `smoothScrollTo` 将当前行平滑居中。列表底部预留安全区，按钮不遮住最后一行；
    hits 模式不渲染该按钮。
  - 行点击：`emit play(index)`；不提供移除按钮。
  - 来源文案：列表上方一条次级文本，读 `queueSource.label`。
  - 滚动：继续用展平下标与 `suppressScrollForIndex`，自动变化才居中，用户点击不滚动。

建议把曲目模式抽成同文件内子模板或新建 `TrackQueueList.vue`；若新建组件，必须仍由 `PlaybackQueueList` 持有滚动与抑制逻辑，避免两份滚动纪律。**不要**复制整个 `SongListPanel`（它带筛选、排序和虚拟化，不是队列）；封面只需 `getSongCoverUrl(songId)` 的单图 `<img>` 与失败回落，不需要曲库列表的预加载队列。

### 5.2 底栏队列盒子 `QueuePanel.vue`

按 mode 分支：

- `hits`：保留现有平铺行、歌词片段、命中时间、移除按钮。
- `tracks`：紧凑行：
  - 左侧编号（tabular-nums）
  - 中间标题 + 专辑次级行
  - 右侧时长
  - 当前行与全屏曲目队列同形：`--ok-current-track-bg` / `--ok-current-track-bg-hover`、
    1px `--ok-brand-muted` 边、半粗品牌标题、
    `Volume2`、`aria-current` + 3px 圆角左侧状态条
  - 不渲染移除按钮
  - 标题区显示来源文案

两个呈现面都只消费 `queueMode` / `queueSource` / entries，不在组件内重新推导来源。

### 5.3 应用级播放错误提示

`App.vue` 的共享 `error` 不能只由搜索页展示。新增 `PlaybackErrorToast.vue`：

- 固定在底栏上方（`bottom: 96px`），`role="alert"` + `aria-live="assertive"`。
- 关闭按钮只清共享 `error`，不触碰播放状态或队列。
- 使用现有 `--ok-danger` / `--ok-surface-2` / motion token；不引入新的全局样式层。
- 搜索页原有的错误展示保留；两处读取同一份 `error`，不新建第二份错误状态。

## 6. 词频统计与派生数据

`useDerivedDataRefresh` 当前读 `Ref<QueueEntry[]>`。改造后应读活动队列 entries 的 songId 投影：

```ts
const collectQueueSongIds = () => [...new Set(queueEntries.value.map((item) => item.songId))];
```

曲目队列的同一 songId 天然只出现一次（来源列表去重由上游负责）；命中队列仍按去重 songIds。界面文案「当前播放队列」不变，`scope: 'playlist'` 不改名。

## 7. 滚动与焦点纪律

- 两种模式共用“自动变化才滚动、用户点击不滚动”的规则。
- 曲目模式的行元素注册必须用队列下标，不得用 `songId`，否则同一首歌重复出现在来源列表中时会错位。
- 抑制值仍排除游标 `-1` 中间态；曲目模式点击行时先写抑制值再播放。
- 来源文案变化不触发滚动；队列 entries 变化与游标变化才触发。

**模式切换的滚动语义**：从命中队列切到曲目队列（或反向）时，列表内容整体替换，`queue.length` 很可能不变。滚动 watcher 必须同时监听 `queueMode` / `queueSource.kind` / 首个 `songId` 的身份变化，不能只靠 `queue.length`；否则从 5 条命中切到 5 首曲目时不会执行首屏落位。

## 8. 兼容与迁移

- 不涉及数据库 schema、索引重建、API 或 preload。
- 旧队列状态不持久化，因此没有迁移脚本。
- `QueueEntry` 的既有字段保留，命中模式继续使用；新类型通过判别字段扩展，避免影响搜索上下文。
- `useWordStats` / 词频后端不感知模式，只收到 songIds。
- `CONTEXT.md`、`DESIGN.md`、`.trellis/spec/frontend/index.md` 与 ADR 需要同步；历史 change-log 不改。
- 队列来源与 entries 只在 renderer 内存中；不涉及 `data/settings.json`、SQLite 或 localStorage。不得为“记住上次队列”新增持久化键。

## 9. 风险与回滚

| 风险 | 缓解 |
| --- | --- |
| 两个呈现面模式分支漂移 | 共享 `PlaybackQueue` 类型与同一 `queueMode` / `queueSource` 投影；结构测试断言两处都分支 |
| 点击时快照与列表不一致 | 由 `SongListPanel` 直接 emit `filteredSongs`，组合根不再重算 |
| 自动连播绕过互斥 | `ended` 只调用组合根 `playNext`，仍走 `playQueueEntry` / `playSongById` → `playResult` → `stopOtherPlayback` |
| 失败后误跳下一首 | `playResult` 失败回滚；`ended` 不再触发；不实现 skip-on-error |
| 游标身份混淆 | `hits` 用 `songId + time`，`tracks` 用 `songId + index`；模式分支集中在一处 |
| 全屏面板滚动回归 | 保留现有抑制下标逻辑与 `-1` 排除；实机验证自动/手动两类触发 |

回滚点：队列类型与 owner、两个呈现面、入口载荷、自动连播分别可独立回退；不得只回退 UI 而保留新的入口载荷，否则会出现“队列被替换但面板仍按命中渲染”的半态。

## 10. 文档与决策

新增 **ADR-0049「播放队列双模式与来源快照」**，记录：

- 单一活动队列、整体替换、会话内存在。
- 曲目队列取点击时当前可见列表快照（筛选与排序生效）。
- 命中队列逐句手动推进；曲目队列逐曲手动 + 自然结束自动推进。
- 曲目队列只读，命中队列保留移除。
- 两个呈现面的信息口径与来源文案。
- 对 ADR-0023/0024/0025/0035 的修订指针。

同时更新 `CONTEXT.md` 的播放队列术语与 `DESIGN.md` 的队列呈现面章节；`docs/glossary.md` 的统计范围词条保持 `playlist = 当前播放队列`，补充双模式后仍按去重 songIds。
