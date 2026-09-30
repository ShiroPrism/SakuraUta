# 技术设计：视频命中行单句试听（字幕结束时间落库）与搜索页视频交互收敛

> 决策来源：本任务的 grill 记录（两轮问答）。反转的既有决策见 ADR-0032（本任务产出）。
> 依赖既有事实：字幕解析器**已经**产出 `endTime`；索引库 schema 变更走 `ensureSchema()` + 重建。

## 0. 决策摘要

| # | 决策 | 取值 |
| --- | --- | --- |
| D1 | 字幕结束时间落到哪 | **索引库存一份**（`song_lyrics.end_sec`），经 `/api/song-lines` 暴露；`/api/lyrics-metadata` 形状不变（单一真源） |
| D2 | 列名与单位 | `end_sec REAL`（可空）。单位用秒（与 `timestamp` 同单位）；遵守 ADR-0030 N7「时间戳列必须带单位」，**不**顺手改 `timestamp` |
| D3 | 自带 end 的用法 | **原样使用**：不减 `LINE_END_GAP`、不裁剪重叠 |
| D4 | 迁移策略 | 开发阶段不写向后兼容：`CREATE TABLE` 带列 + `ensureSchema` 幂等 `ADD COLUMN`，**要求重建一次**；不写读路径自愈与只读缺列兜底（C4，显式记账见 §2.4） |
| D5 | 试听作用域 | 只改**搜索结果卡片里的命中行**；右栏字幕行的「定位 + 保持 paused」语义不动 |
| D6 | 停止落点 | 停在句尾（不回退句首）；同一行再点 = **停止**（与音频试听同口径） |
| D7 | 边界生命周期 | 边界属于**试听请求**：非试听的起播/定位一律解除；暂停后恢复保留；宿主卸载解除 |
| D8 | 按钮文案 | 「全局播放」→ **「入队播放」**；`title` 描述真实动作；`ListMusic` 图标**不变**；领域词「全局播放」保留 |
| D9 | 次级入口 | 搜索页视频面板的「在全屏播放面板中打开」**整条删除** |

## 1. 现状核查（事实）

**结束时间现在被丢在四层**：

| # | 位置 | 现状 |
| --- | --- | --- |
| 1 | `packages/indexer/src/index.ts:600-605` | 字幕分支 `.map((line) => ({ time, rawText }))` → `endTime` 丢在第 1 层 |
| 2 | `packages/lyric-parser/src/subtitle/index.ts:80,90` | `timedCandidates` 只带 `{time, rawText, order, role}` → 丢在第 2 层（**本次不动**，见 D1） |
| 3 | `song_lyrics` 建表（`indexer/src/index.ts:1192`） | 列只有 `id / song_id / timestamp / original_text / media_kind` |
| 4 | `songLibraryService.ts:69`、`SongLine`、`DisplayLyricLine` | 读侧不返回 end；消费方 `lyricLines.ts:85` 只能推"下一行 − 0.2" |

解析器侧无需改动：`SubtitleLine.endTime`（`subtitle/types.ts:16`）已存在，且 `mergeSameTimestampTextLines` 合并同时间戳正文轨时**取 max**（`subtitle/index.ts:61-63`）—— 这正是我们要的语义。

**视频试听现状**：`selectSearchHit`（`App.vue:786`）对视频走 `video.playVideoLine(songId, hit.time)`，只给起点；`useVideoPlayer` 的 `timeupdate` 只回写进度 → 连续播到片尾。这是 0.29.0 的**刻意设计**（`09-18-video-panel-and-badges/design.md` §5 差异表、`change-log/0.29.0.md:29`、`useVideoPlayer.ts:301`、`App.vue:766`），本次反转。

## 2. R1：字幕结束时间落库

### 2.1 数据流（一条链，五层）

```
parseSubtitle()             SubtitleLine.endTime            （已有，含同时间戳取 max）
  ↓ parseSongForIndex 字幕分支（带 endTime）
IndexRecord.endTime
  ↓ buildRecordsFromTokens → upsertWithDb
song_lyrics.end_sec (REAL NULL)
  ↓ GET /api/song-lines          （songLibraryService，readonly 连接）
SongLine.endTime: number | null
  ↓ buildDisplayLyricLines       （utils/lyricLines.ts）
DisplayLyricLine.endTime
  ↓ getDisplayLineEndTime
试听结束点（三级口径，见 §2.5）
```

### 2.2 逐层改动

| 文件 | 改动 |
| --- | --- |
| `packages/indexer/src/index.ts` | ① `parseSongForIndex` 字幕分支 `.map` 带 `endTime: line.endTime`；返回值类型 `lines` 加 `endTime?: number \| null`（LRC 分支不填）。② `IndexRecord` 加 `endTime?: number \| null`。③ `buildRecordsFromTokens` 的 `lines` 形参加 `endTime`，写进该行的**每一条**记录（含 `base:''` 哨兵与各 token 行）。④ `upsertWithDb`：insert 语句加 `end_sec` 列，值取 `first.endTime ?? null`。⑤ `ensureSchema`：建表语句加 `end_sec REAL`，并对既有库追加幂等 `ALTER TABLE song_lyrics ADD COLUMN end_sec REAL`（与 `media_kind` 同形、紧邻其下）。 |
| `apps/desktop/src/main/services/songLibraryService.ts` | `/api/song-lines` 的查询加 `end_sec AS end_time`，行对象返回 `endTime: row.end_time === null ? null : Number(row.end_time)`。**不**加列探测/兜底（D4）。 |
| `apps/desktop/src/renderer/types/media.ts` | `SongLine` 加 `endTime: number \| null`（必填、可为 null：端点一定返回该键）。 |
| `apps/desktop/src/renderer/types/lyrics.ts` | `DisplayLyricLine` 加 `endTime: number \| null`。 |
| `apps/desktop/src/renderer/utils/lyricLines.ts` | ① `buildDisplayLyricLines`：分组内取**非空 endTime 的 max**（否则 `null`）——同时间戳合并行的语义与解析器一致。② `getDisplayLineEndTime`：改为"**自带 end 优先**，否则下一行 − `LINE_END_GAP`，再否则 `null`"。③ 新增并导出 `FALLBACK_LINE_DURATION_SEC = 5`（见 §3.3）。 |
| `apps/desktop/src/renderer/composables/useShadowReading.ts` | 只把本地 `FALLBACK_DURATION = 5` 改为 import 共享常量（**值不变、行为逐字不变**），避免两处 5s 各自定义。 |

`song_lyrics` 的其余读取方（`packages/search` 的召回查询按列枚举、`useGojuuon` 走同一端点、`/api/line-tokens` 按时间容差查）**均不受影响**；`SELECT *` 无使用。

### 2.3 值的语义

- 字幕行：`end_sec` = 该行 `Dialogue` 的 `End`（同时间戳合并后取 max）。**原样入库**，不做任何修正。
- LRC 行：恒 `NULL` —— 不伪造。音频侧的三级口径因此在第二级命中（下一行 − 0.2s），行为与改动前逐字一致。
- 越界保护：`end_sec < timestamp` 的脏数据不由本次处理（字幕解析若不变量被破坏，`endTime` 会是 null 或更大值）；试听侧另有一层"边界不可达则自然播到片尾"的兜底（§3.4）。

### 2.4 C4 的显式记账：本次**有意跳过**的向后兼容

ADR-0030 §3 要求 schema 变更同时挂"读路径自愈点"与"只读双名/缺列兜底"，理由是"新代码 + 未迁移旧库"会查询不存在的列。**本次跳过**，因为项目未发布、升级路径不存在，唯一消费者是开发机（改完即重建）。

- 跳过的东西：① `songLibraryService` 的缺列探测（`NULL AS end_time` 兜底）；② 主进程可写打开处的 `ensureSongLyricsColumns`。
- 跳过的代价：**库未重建时** `/api/song-lines` 会因缺列报错（桌面端表现为歌词行加载失败）。因此 §6 的验证矩阵把"重建"列为 AC1/AC2 的前置步骤。
- 补回的触发条件：**第一次对外发布前**（届时按 ADR-0030 §3 的三处落点补齐，与 `media_kind` 的既有兜底并列）。

### 2.5 结束点的三级口径（唯一实现仍在 `getDisplayLineEndTime`）

1. 该展示行**自带** `endTime`（字幕）→ 直接用；
2. 否则**下一展示行时间 − `LINE_END_GAP`(0.2s)**（LRC，既有口径）；
3. 否则 `null` → 交给播放侧兜底：影子播放用 `start + FALLBACK_LINE_DURATION_SEC`（既有），视频试听同样用 `start + 5s`（§3.3）。

`useSearchHitContext.buildPreviewTarget` 的"展示行取不到就回退元信息 entries"那一段**保留不动**（它是 LRC 的备用路径；视频条目在重建后有第 1 级，用不到它）。

## 3. R2：视频命中行的单句试听

### 3.1 `useVideoPlayer` 契约变更

```ts
// 新增：只播一段（试听）。end 为 null 时用 start + FALLBACK_LINE_DURATION_SEC。
previewVideoLine: (songId: string, start: number, end: number | null, key: string) => Promise<void>;
// 不变：从这句开始连续播到片尾（入队播放/队列行/上一条下一条/▶ 都走它）
playVideoLine: (songId: string, time: number) => Promise<void>;
```

两者共用内部 `startVideoPlayback(songId, time, boundary: { endSec: number; key: string } | null)`：
现有 `playVideoLine` 的函数体**几乎逐行保留**（乐观落点、世代号、`nextTick`、`waitForMetadata`、失败回滚），只多一件事：把 `boundary` 写进模块级状态。

模块级新增状态（都是**非响应式**，元素属性才算真相）：

```ts
let lineEndSec: number | null = null;   // 已武装的句尾边界；null = 无
let previewKey = '';                    // 当前试听的行键（buildLinePlaybackKey）
let pendingTarget: VideoHitIdentity & { endSec: number | null; key: string } | null;  // 原 pendingTarget 扩两个字段
```

纪律（与既有注释逐条对齐）：

- **武装与解除都在第一个 `await` 之前**（`media_kind`/互斥那条教训的同一条纪律）：边界属于"请求"，不属于元素。
- **失败回滚也要清边界**：`ready === 'error'` 与 `play()` 被拒两条回滚分支在还原 `currentVideoHit`/`videoCurrentTime` 的同时清 `lineEndSec`/`previewKey`，否则会留下一个"下次播放莫名停住"的陈旧边界。
- 边界判定挂在既有 `handleElementTimeUpdate` 里（同一个监听器，不新增）：

```ts
const handleElementTimeUpdate = (event: Event): void => {
  const element = event.currentTarget as HTMLVideoElement;
  videoCurrentTime.value = element.currentTime;
  if (lineEndSec !== null && element.currentTime >= lineEndSec) {
    stopLinePreview(element);   // pause + 清边界与 key；保留 currentVideoHit / videoCurrentTime
  }
};
```

- `stopLinePreview` **不 seek 回句首**（D6）：画面停在句尾那一帧，底栏进度即句尾。

### 3.2 边界生命周期（D7 的可判定规则）

| 动作 | 边界 | 理由 |
| --- | --- | --- |
| `previewVideoLine`（点命中行） | **武装**（写入 end + key） | 试听请求 |
| `playVideoLine`（入队播放/队列行/上一条·下一条/▶ 对视频） | **解除** | 语义是"从这句播到曲末" |
| `seekVideo`（底栏拖进度、右栏点字幕行） | **解除** | 用户接管了位置 |
| `toggleVideo` 的**恢复**分支 | **保留** | 与音频影子一致："end-of-line stop stays effective after resume" |
| `pauseVideo`（互斥：别的路起播） | **保留** | 视频的互斥是"暂停"而非"终止"（既有语义）；恢复后仍在该句尾停 |
| `stopVideo` / `detachVideoElement`（宿主卸载、开关全屏面板） | **解除** | 元素与位置都已复位，留着就是陈旧边界 |
| 同一行再点（key 相同且正在播） | **停止**并解除 | D6，镜像 `useShadowReading.startPlayback` 的同 key 分支；该分支必须在取源/await 之前 |

### 3.3 组合根接线（`App.vue`）

```ts
if (hit.mediaKind === 'video') {
  const target = hitContext.buildPreviewTarget(hit.time);   // 与音频同一条口径
  if (!target) return;
  await video.previewVideoLine(target.songId, target.start, target.end, target.key);
  return;
}
playHitLine(hit.time);   // 音频：不变
```

- 复用 `hitContext.buildPreviewTarget`（`end` 已经过本节 §2.5 三级口径）与 `buildLinePlaybackKey` —— **不新造第二份结束时间/键的算法**。
- 仍**不写队列游标**、**不打开面板**（`selectSearchHit` 的既有边界，ADR-0023）。
- `previewVideoLine` 内部的 `end === null` 兜底 = `start + FALLBACK_LINE_DURATION_SEC`（镜像影子 `playSegment`）。

### 3.4 刻意保留的差异（防止后人"统一"）

| 维度 | 音频 | 视频 | 说明 |
| --- | --- | --- | --- |
| 点搜索命中行 | 单句试听（影子 `<audio>`，句尾自停） | **本次起也是**单句试听（`<video>`，句尾自停） | 本次收敛点 |
| 点**面板/右栏**行 | 面板队列行 = 从该行播到曲末（ADR-0024 D4） | 右栏字幕行 = 定位 + **保持 paused**（R2.7） | **不一致是刻意的**：右栏是"跳到这一句"，不是播放入口。改成播放会同时破坏"暂停态点行仍是暂停态" |
| 句尾边界不可达（脏数据） | —— | 播到片尾自然结束（`ended`），不额外处理 | 不加守卫（同"已知遗留不补守卫"的既有口径） |
| 元素归属 | 全局唯一 `<audio>` | 宿主持有 `<video>` + owner 协议 | 不动 |

## 4. R3 / R4

### 4.1 文案与图标（D8）

| 位置 | 现状 | 改为 |
| --- | --- | --- |
| `SearchResultsPanel.vue:68` label | `全局播放` | `入队播放` |
| `SearchResultsPanel.vue:64` `title` | `加入播放队列并打开全屏学习面板` | `装载本次搜索的全部命中、从这句开始播放、并打开学习面板` |
| `SearchResultsPanel.vue:67` icon | `ListMusic` | **不变**（"曲目列表"正好对上"入队"） |
| `PlaybackQueueList.vue:8` 空态 | `…点「全局播放」装载本次搜索的全部命中。` | `…点「入队播放」装载本次搜索的全部命中。` |
| `SearchView.vue:95` / `useViewBindings.ts:88` 注释里的按钮名 | 「全局播放」 | 同步（代码注释也是"文档"） |

**领域词不动**：`CONTEXT.md` 的「全局播放（Global Playback）」与 ADR-0023/0024/0025 保持原样 —— 它们命名的是交叉边。按既有先例（「单句播放」词条已写明界面文案是「试听这句」），在「全局播放」词条补一句界面文案映射到「入队播放」，避免"界面找不到这个词"的困惑。

### 4.2 移除「在全屏播放面板中打开」（D9）

| 文件 | 删除内容 |
| --- | --- |
| `components/VideoPlaybackPanel.vue` | 模板块（原 138-149）、`Props.onOpenNowPlaying`、`Maximize2` 的 import（唯一消费者） |
| `types/ui.ts` | `VideoPanelBinding.onOpenNowPlaying` 与其文档注释 |
| `composables/useViewBindings.ts` | `buildHitVideoPanelBinding` 里的 `onOpenNowPlaying: shell.openHitInNowPlaying`；`ShellBindings` 接口里的 `openHitInNowPlaying` 声明 |
| `App.vue` | `openSelectedHitInNowPlaying`（原 830-848）、绑定表投影项（原 1108）、import 里的 `mediaKindOfSongId`（唯一消费者就是它） |
| 校验 | `grep -rn "onOpenNowPlaying\|openHitInNowPlaying\|在全屏播放面板中打开" apps packages` 零命中（历史 change-log 与 `outputs/` 归档除外） |

**不动**：非宿主占位的「在此播放」按钮、`hosting`/`tookOverManually`/`canHost` 整套宿主协议、`ui.ts` 的 `VideoPanelBinding` 其余字段。移除后开面板的入口仍有：命中条目「入队播放」、底栏封面按钮、队列项。

## 5. 文档与版本

| 产出 | 内容 |
| --- | --- |
| `docs/adr/0032-*.md`（新） | 两个决策：①字幕自带结束时间落库（列名 `end_sec`、N7 依据、C4 跳过的兼容、三级口径）；②视频试听句尾自停（**反转** 0.29.0 的刻意设计）。含"被否决的替代方案"表（改 label 为「查看分词」/ 让右栏行也播一句 / 把 end 也塞进 metadata entries / 用 `.ass` 的 end 做行高亮）。 |
| `change-log/0.31.0.md`（新） | 三条改动的说明 + 表格化「实测对照」（实机数据，Phase 2 填）+「升级注意」（**需重建一次**才能拿到字幕真值边界；不重建则视频试听退回推断口径、功能不坏）。回滚口径已核实：旧代码的读写都**按列枚举**（不含 `end_sec`），因此 `git revert` 可用，多余列留空不影响；反过来，从旧版本升上来必须先重建，否则 `/api/song-lines` 因缺列报错（C4 的代价）。 |
| `CONTEXT.md` | 「单句播放」词条补"视频条目同样有单句试听（执行者是视频播放器）"；「字幕行」词条补"自带结束时间已入库并用于试听边界"；「全局播放」词条补界面文案映射。 |
| `AGENTS.md` | 新增两条回归要求：①视频命中行 = 单句试听（句尾自停）；右栏字幕行 = 定位不改 paused，**别统一**；②改字幕结束时间链路时回归"重建后 `end_sec` 有值 / LRC 行恒 NULL / `endTime` 过接口"。 |
| `.trellis/spec/frontend/index.md` | 「全局播放」按钮名更新；补一条视频试听与右栏行的差异说明。 |
| **不改** | `change-log/0.29.0.md`、`0.30.x`、`.trellis/tasks/archive/**`（历史不动，由 ADR-0032 声明取代）；`DESIGN.md` 不加视频章节（它本来不覆盖视频）。 |

版本号：**0.31.0**（行为 + 契约 + UI 变更，非修订）。

## 6. 验证矩阵

```bash
# 1. 包 dist（desktop 经 dist 解析包导出；改 core/lyric-parser/indexer 后必跑）
pnpm build

# 2. 字幕 / 索引 / 解析测试（含新增断言）
node node_modules/tsx/dist/cli.mjs --test "packages/lyric-parser/tests/*.test.ts" "packages/indexer/tests/*.test.ts"
# 全量基线：pnpm test（基线 186 tests / 181 pass / 0 fail / 5 skip；skip 数是环境量）

# 3. 前端门禁（唯一编译 .vue 的）
pnpm --filter @okashi/desktop build

# 4. 类型
pnpm typecheck
```

**重建（AC1/AC2 前置）**：走桌面端入口 —— `GET /api/settings` 取当前 `audioDirs/lyricsDirs/videoDirs` → `POST /api/settings/library` 原样回填。
⚠️ 不要裸跑 `pnpm dev:cli -- rebuild`（不读 `data/settings.json`，会清空索引）。

**实机（AC3–AC8，CDP）**：见 `.workbuddy/memory/MEMORY-verification.md` 的"视频播放的实机触发路径"一节（搜视频字幕里出现过的词 → 点视频卡片命中行按钮 → 媒体属性读数在 `visibilityState: hidden` 下可信）。判据一律用**媒体属性**（`paused` / `currentTime` / `readyState`），不用几何量。

## 7. 风险与回滚

| 风险 | 处置 |
| --- | --- |
| 改 schema 后忘记重建 → `/api/song-lines` 报错（C4 的代价） | implement.md 把重建写成显式步骤；AC1/AC2 的前置步骤即它 |
| 陈旧边界导致"播放莫名停住" | 边界只由 `previewVideoLine` 武装；失败回滚两条分支清边界；`stopVideo`/`detach`/`seek`/`playVideoLine` 解除；AC4 专门覆盖 |
| `timeupdate` 分辨率（~250ms）导致停在句尾后多播一点 | 与音频影子同一精度，**接受**；不引入 `requestVideoFrameCallback`（超范围）。ADR 里写明这是"停在半句话上"这一代价在当前精度下的实际表现 |
| 误把右栏字幕行也改成"播一句" | §3.4 的差异表 + ADR + AGENTS.md 三处留痕 |
| 旧库/新库列顺序分叉 | `end_sec` 写在 `CREATE TABLE` 末列、`ADD COLUMN` 亦追加在列尾（与 `media_kind` 同一处置），新建库与迁移库列序一致 |
| 回滚点 | **A** 包侧（parser/indexer/schema）落完即验证 AC1/AC2；**B** 播放器与接线落完即验证 AC3–AC6；**C** 文案与移除落完即验证 AC7/AC8。任一处失败可单独回退（A 需要连库一起重建回去） |

## 8. 被否决的替代方案

| 方案 | 否决理由 |
| --- | --- |
| 只把 endTime 冒泡到 `/api/lyrics-metadata`（不落库） | 视频面板那条路本来就重解析字幕文件，能拿到真值 —— 但搜索命中行走的是展示行（库），两条路会得到两个来源；且"字幕有自带结束时间"是**数据事实**，应当入库，而不是每次重解析现场算 |
| 在 renderer 里用 `entries[i+1].time` 现场推 | 就是现状的推断口径，没解决"字幕有真值却不用"的问题 |
| 音频侧一并改用自带 end | `.lrc` 格式没有结束时间（本次的出发点），无从改 |
| 给 `LyricsMetadataEntry` 加 `endTime` | 同一事实两处来源（文件重解析 vs 库），文件改了未重建就会分叉（D1） |
| 复用一个段播放的路子：把视频借给 `useShadowReading` | 影子是 `new Audio()`，播不了画面；视频必须由宿主的 `<video>` 承载 |
| label 改成「查看分词」 | 它描述的是**落点**（面板的分词页签），但动作含**起播**并会盖住搜索页 → 点下去预期落空；「入队播放」把真实动作（装载队列 + 从这句起播）说出来，且"队列"是面板左栏与空态文案都在用的领域词 |
| 顺手把右栏字幕行也改成"播一句" | 会破坏 R2.7（点行不改 paused）；右栏是定位面不是播放入口 |
| 用 `end_sec` 做右栏当前行高亮（"落在 [time,end) 区间"） | 与"播放时间早于第一行时仍定在第一行"的既有兜底语义冲突，且是另一件事 |
