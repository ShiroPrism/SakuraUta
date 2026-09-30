# 技术设计：ASS/SRT 字幕解析与视频播放支持（父任务共享设计）

> 本文件是**跨子任务的共享设计**：数据模型、解析口径、跨层契约与验证策略在这里定死一次，C1/C2/C3 只实现、不各自改形状。
> 子任务自己的局部设计（若有）写进各自 `design.md`，但不得与本文件的 §3 / §4 冲突。
> 事实来源：2026-09-18 的三轮代码勘查（indexer / 前端 / 媒体能力）+ 一次 Electron 原生播放实测 + 对真实字幕文件的逐行阅读。
> 文档核对：Electron（`protocol.md` 的 `stream: true` 语义）、better-sqlite3（`pragma` / `exec` / 命名参数绑定）、VueUse（`useElementSize` / `useResizeObserver`）已用 context7 核对，结论见 §2.6 / §3 / C3 design。

## 1. 边界

**动**（本次会被触碰的文件/层）

| 层 | 位置 | 改什么 |
| --- | --- | --- |
| 核心类型 | `packages/core/src/index.ts`、`packages/core/src/lyric-text.ts` | `MediaKind`、`video:` 命名空间助手、`LyricLine` 增加可选 `endTime?` |
| 解析 | `packages/lyric-parser/src/*`（扩容）或新包 `packages/subtitle-parser` | ASS/SRT 解析器 + 格式探测 |
| 索引 | `packages/indexer/src/scanner.ts`、`src/index.ts` | 视频根、字幕配对、字幕首选、schema 迁移、`media_kind` 写入、字幕入库 |
| 搜索 | `packages/search/src/index.ts` | `SearchHit.mediaKind`；`groupSearchResults` 分组键 |
| CLI | `packages/cli/src/cli.ts` | `OKASHI_VIDEO_DIR`；`search` 打印媒体类型 |
| 桌面主进程 | `main/services/fileResolver.ts`、`songLibraryService.ts`、`main/handlers/{settings,media}Handlers.ts`、`main/services/libraryIndexer.ts`、`main/server/apiServer.ts` | 视频 MIME、`resolveVideoPath`、字幕分支的歌词元信息读取、`/api/video-file`、`videoDirs` 全管线、watcher 扩展名 |
| 渲染进程 | `renderer/utils/*`、`renderer/composables/*`、`renderer/components/*`、`renderer/views/SearchView.vue` | 视频 URL 规则、播放器 composable、视频组件、徽标、接线 |

**不动**（红线级）

- `packages/jp-nlp/**`：分词、语种路由、注音、罗马音一律不碰。
- `packages/core/src/lyric-text.ts` 的判定语义（ADR-0017）不变。
- `apps/desktop/src/renderer/composables/useLyricsTimeline.ts` 的居中/跟随实现不变（视频字幕是**另一块**滚动容器，不共用它）。
- 既有 10 条路由、`useViewBindings` 的 View 投影结构、`App.vue` 的组合根职责（ADR-0022）。

## 2. 决策记录

### 2.0 D0 真实字幕文件勘查结论（U4 交付物，实现前的事实基线）

**A. ASS**：`resource/[SweetSub&VCB-Studio] Oniichan ha Oshimai! [01][Ma10p_1080p][x265_flac_2ac3].chs.ass`（60,633 B）

- 三个段落：`[Script Info]`（`ScriptType: v4.00+`、`PlayResX/Y: 1920/1080`、`YCbCr Matrix: TV.709`）、`[V4+ Styles]`、`[Events]`。
- `[V4+ Styles]` 的 `Format:` 有 **23 个字段**（`Name, Fontname, Fontsize, PrimaryColour, … Encoding`）；`[Events]` 的 `Format:` 是 **10 个字段**：`Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`。→ 解析必须**由 `Format:` 行驱动字段映射，不得写死列序**。
- 事件只有两种类型：`Comment:` 与 `Dialogue:`。`Comment` 的实际用途是**制作声明**、`~Credit~` / `~Opening~` / `~Ending~` **章节标记**，不是台词。
- 实际存在的 **11 个样式**：`Default`、`Text - CN`、`Text - JP`、`Text - CN - top`、`Text - JP - top`、`Ruby`、`Sign`、`OPJP`、`OPCN`、`EDJP`、`EDCN`。
  - `Sign` 用于**图形字幕**（片头卡、标题），其中 `Name=Credit` 的几条是**片尾署名卡**（`{\an2\fs36\pos(960,1063)\fn华康方圆体W7\clip(m 460 947 b …)}SweetSub／ 翻译：…`）。
  - `Ruby` 是**注音**行。
  - `OPJP` / `EDJP` 是 OP/ED 的**日文歌词**；`OPCN` / `EDCN` 是同一时间轴上的**中文译词**。
  - `Text - JP` / `Text - CN`（含 `- top` 变体）是对白的**日/中双语**，绝大多数同 `Start`/`End` 成对出现。
- `Text` 字段内含：`{...}` 覆写块（`\3c&H…&`、`\an1`、`\an8`、`\an9`、`\fs36`、`\pos(...)`、`\clip(...)`、`\fn…`、`\fscx90`）、`\N` **硬换行**、全角空格、`♪`、`♡`、以及 `(夜な夜な～)` 这类**伴唱括注**。
- 时间格式 `0:05:16.17` = `H:MM:SS.cc`，**小时位 1 位数字、小数是厘秒（2 位）**。

**B. SRT**：`resource/[NanakoRaws] Oni-chan wa Oshimai! - 01v2 (1080p).srt`（21,129 B）

- 文件以 **UTF-8 BOM** 开头（首行是 `\uFEFF1`）。
- 结构：序号行 / `HH:MM:SS,mmm --> HH:MM:SS,mmm` / 文本（**可以多行**）/ 空行。
- 无样式、无语言标签，是**纯日语单语**；文本里带说话人前缀 `(まひろ)`、效果音括注 `(目覚まし時計のｱﾗｰﾑ)`、半角片假名 `ｵﾚ`、半角句点 `｡`。
- 该文件的基名（`[NanakoRaws] Oni-chan wa Oshimai! - 01v2 (1080p)`）与 VCB 的 mkv **不同**，配不上 → 它只作**解析器格式样本**与独立入库用例（C1 prd 的 R2 验收里明确）。

**C. 由事实推出的四条硬约束**

1. 只取 `Dialogue`（`Comment` 全弃）。
2. 样式黑名单必须排除 `Sign` / `Ruby` / `Name=Credit`，否则会把署名卡与注音塞进词表。
3. 语言判定在 ASS 侧**由样式族给出**（`Text - JP` / `OPJP` / `EDJP` = 日文轨；`Text - CN` / `OPCN` / `EDCN` = 中文轨），**不靠「含假名」猜测**（纯汉字日文行会被误判成中文）。
4. `\N` 保留为行内换行，让「一条行文本」模型不变。

### 2.1 D1 媒体身份：`songId` 命名空间 + `mediaKind`

媒体条目身份 = `songId`（字符串）+ `mediaKind`（`'audio' | 'video'`）。

- 视频条目的 `songId` 统一加前缀 **`video:`**，值是「视频文件相对视频根目录的路径、去扩展名、正斜杠」。
- 为什么加前缀而不是只靠 `mediaKind`：① 三个以 `songId` 为键的既有派生缓存（`useSongLyrics` / `useLyricsMetadata` / `songLineStore`）不用改键就能天然不命中视频条目，避免「视频条目读到同名音频的歌词」这种静默串味；② 日志与 DOM 上一眼可辨。
- 前缀常量与助手放 `@okashi/core`：`VIDEO_SONG_ID_PREFIX`、`isVideoSongId()`、`stripMediaPrefix()`、`mediaKindOfSongId()`。
- 展示层（`parseSongIdFallback` / `renderer/utils/songId.ts`）必须先 `stripMediaPrefix` 再解析 `"artist - title"`，否则视频条目的标题会带前缀。

### 2.2 D2 存储：复用歌词表 + 一列判别

`lyric_tokens` 与搜索 SQL 完全复用；只在两张表各加一列：

```sql
ALTER TABLE song_lyrics ADD COLUMN media_kind TEXT NOT NULL DEFAULT 'audio';
ALTER TABLE song_state  ADD COLUMN media_kind TEXT NOT NULL DEFAULT 'audio';
```

- 迁移方式沿用 `packages/indexer/src/index.ts:1049` `ensureSchema()` 里既有的**幂等模式**：`PRAGMA table_info(<table>)` 读列名 → 缺哪列 `ALTER TABLE … ADD COLUMN`（better-sqlite3 的 `db.prepare(...).all()` 与 `db.exec()`，与既有代码一致）。
- **接受列名语义重载**：视频条目下 `song_state.lrc_path` 存**字幕文件**路径、`audio_path` 存**视频文件**路径、`lrc_mtime_ms` / `audio_mtime_ms` 分别是它们的 mtime、`file_size_bytes` 是视频大小。理由：这两列已被 `resolveLyricsPath` / `resolveAudioPath` / 删除豁免 / 增量判定共 4 条链路消费，改名要同步改 8 处以上且迁移复杂；本期把取舍写进 ADR-0027 并在列旁加注释，重命名留作后续重构。
- 新增一张**纯诊断**小表记录一份视频下的**全部**字幕源（决策 Q3 的「其余仅记录不索引」需要落点）：

```sql
CREATE TABLE IF NOT EXISTS subtitle_source (
  video_song_id TEXT NOT NULL,
  path          TEXT NOT NULL,
  format        TEXT NOT NULL,     -- 'ass' | 'srt'
  lang_suffix   TEXT,              -- 'chs' | 'cht' | 'ja' | null …
  is_primary    INTEGER NOT NULL DEFAULT 0,
  mtime_ms      INTEGER NOT NULL DEFAULT 0,
  size_bytes    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (video_song_id, path)
);
```

  该表**不参与任何查询路径**，只为「设置/调试里能看出用了哪份字幕」而存在。

### 2.3 D3 字幕入库口径

**解析产物**（统一中间结构，见 §4.2）：

| 概念 | 含义 |
| --- | --- |
| `role: 'text'` | 该条目的**正文轨**：进 `song_lyrics`、进分词、进词表 |
| `role: 'translation'` | 该条目的**译文轨**：不进 `song_lyrics`、不进分词，只在展示层作译文 |
| `role: 'excluded'` | 被排除的行（`Comment` / 黑名单样式 / 空文本），只计数 |

- ASS：样式属 **zh 族**（`Text - CN*`、`OPCN`、`EDCN`）→ `role='translation'`；`Sign` / `Ruby` / `Name=Credit` → `role='excluded'`；其余（`Text - JP*`、`OPJP`、`EDJP`、`Default`）→ `role='text'`。`Comment` 全部 `excluded`。
- SRT：全部 cue → `role='text'`（单语文件没有译文轨）。逐行语种交给**既有引擎路由**（ja/ko/zh/en），不在这里猜。
- 文本清洗：先剥 `{...}`（含 `\N` 之外的标签），再把 `\N` / `\n` / SRT 多行**归一成 `\n` 保留行内换行**，最后 `trim()`（同时把 NBSP、全角空格压成普通空格）。空行（清洗后无字符）→ `excluded`。
- 时间：统一**秒（浮点）**。ASS `H:MM:SS.cc` → `h*3600 + m*60 + s + cc/100`；SRT `HH:MM:SS,mmm` → `… + mmm/1000`。`endTime` 一并保留（字幕比 LRC 多这一维），但 **不写进 `song_lyrics`**（那张表只有 `timestamp`），只用于展示层「当前行」区间判定。
- 统计口径**零改动**：`lang='ja' + pos≠unknown + 非空 base_form + 歌词文字判定` 照旧。中文行根本没进 `song_lyrics`，所以「中文字幕污染词频」在结构上不可能发生（AC8 因此是结构性保证，而不是靠过滤）。
- 署名行排除仍走 ADR-0017 的 `isCreditLine`；字幕里若出现 `翻译：` / `校对：` 之类行，会被它顺带挡掉。

### 2.4 D4 扫描根与配对

- `ScanOptions` 增加 `videoDirs: string[]`；`normalizeScanArgs` 增加对应分支（既有支持 `{audioDirs, lyricsDirs}` 的并行数组形状）。
- 视频扩展名：`.mkv`、`.mp4`。字幕扩展名：`.ass`、`.srt`。**字幕不单独设目录**（Q3）：字幕只在 `videoDirs` 指向的根里被查找，与视频同目录树。
- 配对键：`buildRelativeBaseKey()` 之后再过一层 **`stripSubtitleLanguageSuffix()`**（去掉 `.chs/.cht/.sc/.tc/.zh/.ja/.jp/.jpn/.chi/.eng` 等后缀、`.5` 之类的序号后缀不动），与视频的 baseKey 比较。ASS/SRT 内部的多语（如 SweetSub 的 JP/CN 双轨）**不参与**配对，那是文件内的事。
- 一份视频多个字幕候选时按优先级取**首选**：`.ass` > `.srt`；同格式按 `ja/jp` > `chs/sc/zh` > `cht/tc` > 无后缀 > 其他；再按路径字典序。落选者写 `subtitle_source`（`is_primary=0`）且**不产生任何歌词行**。
- 孤儿规则沿用例：**字幕无对应视频 → 丢弃**；**视频无字幕 → 不产生条目**（它没有任何可搜文本，本期也没有「按名搜视频」）。
- 视频条目的 `songId` = `video:` + `normalizeSongId(videoRoot, videoPath)`（**以视频路径为基准**，不是字幕路径，这样「换一份字幕」不会换身份）。
- 增量判定沿用 `song_state` 的 path+mtime(+size) 三元组；字幕文件变化 → 该条目重跑（删旧行、插新行）。
- 删除豁免按既有语义扩大：视频条目判删除时，`lrc_path`（字幕）与 `audio_path`（视频）任一落在不可用根下即豁免。

### 2.5 D5 视频播放路线：原生直放，不转码

**实测依据（2026-09-18，本机）**：用项目自带的 `electron@42.8.0`（Chromium 148）起探针，通过 `http://127.0.0.1:<port>` 以 **206 Range** 提供该 `.mkv`，`<video>` 结果：

| 源 | `loadedmetadata` | 分辨率 | duration | `error` | 8s 内解出帧数 |
| --- | --- | --- | --- | --- | --- |
| 原 `.mkv`（HEVC Main10 + FLAC + 2×AC3 + PGS） | ✅ | 1920×1080 | 1421.984 s | `null` | 191（0 丢帧） |
| `-c:v copy` 重封装的 `.mp4` | ✅ | 1920×1080 | 20.361 s | `null` | 191 |
| `libx264` 转码的 `.mp4` | ✅ | 1920×1080 | 20.020 s | `null` | 195 |

画面正确性交叉验证：对 canvas 采样亮度与 `ffmpeg signalstats` 解同一文件的结果比对，误差 **<1%**（不是黑屏/乱码）。`navigator.mediaCapabilities.decodingInfo()` 对 HEVC 1080p 报 `supported=true, powerEfficient=true`（AMD 集显硬解）。

因此：**直放原文件即可，不转码、不重封装、不引入 ffmpeg**（也即不引入「首次等待 + 磁盘缓存 + 打包体积」三笔账）。

**但必须处理的四条附带事实**：

1. **`canPlayType` 不可作判据**：`video/x-matroska` 返 `"maybe"`、`video/mp4; codecs="hvc1"` 返**空串**，而实际都能播。→ 降级判定只能依据真实 `error` 事件（`MediaError.code`）。
2. **AC-3 解不了**（`audio/ac3` 的 `canPlayType` 为空、`decodingInfo.supported=false`），而 Chromium **不提供音轨切换 API**（`audioTracks` 在 Chromium 中不存在）。本片默认音轨是 FLAC（`default=1`）所以正常；若用户选到评论轨将静音且无法自救。→ 不切轨，写进已知遗留。
3. **内嵌 PGS 字幕不暴露为文本轨**（`textTracks.length = 0`），`<video>` 不渲染它。→ 与「只用外挂字幕」一致，无需处置。
4. **依赖平台解码器**：换一台没有 HEVC 解码能力的机器会失败。→ 承接 K1 的降级提示。

### 2.6 D6 媒体服务通道：沿用进程内 HTTP + Range，不新增自定义协议

现有约定是唯一一处：`renderer/utils/audioUrl.ts` → `http://localhost:3001/api/audio-file?songId=…`，由主进程 `handleAudioFileRequest`（`main/handlers/mediaHandlers.ts:31`）以 `createReadStream(path, {start,end})` + `206/Content-Range/Accept-Ranges` 提供。视频沿用同一形状，新增 `/api/video-file`。

- 不换自定义协议的理由有两个，其一是**零架构改动**（Range 逻辑、CORS 白名单 `null` 来源、缓存策略都已就绪），其二是 Electron 文档里明确：`<video>` / `<audio>` **默认期望协议把响应缓冲起来**，用自定义协议服务流式媒体必须把 scheme 注册为 `privileged` 并加 `stream: true`（`protocol.md`）——多一处易错点而收益为零。
- 端点要按扩展名给 MIME：`.mkv → video/x-matroska`、`.mp4 → video/mp4`、`.webm → video/webm`（现有 `getAudioMimeType` 只认音频，`.mkv` 会落到 `application/octet-stream`）。
- 现有 Range 解析是简化版（只有 `bytes=A-B` 形式，不支持 `bytes=-N` 后缀式）。实测 Chromium 只发三种请求：`bytes=0-`、`bytes=<近尾部>-`、`bytes=<偏移>-`，**都在简化版覆盖范围内**，因此本期不重写 Range 解析，只复用。

### 2.7 D7 播放互斥：三路扩到四路

ADR-0026 定的「同一时刻只有一个音频在响」扩为**四路**：模板主 `<audio>`、影子实例一（搜索/歌词单句）、影子实例二（五十音单句）、**视频播放器**。

- 接线仍全部在组合根（`App.vue`）：视频播放器暴露 `pauseVideo()`，被前三路的 `stopOtherPlayback` 调用；视频播放器的 `stopOtherPlayback` 调用三路的停止函数。
- 视频播放器也要有**自己的世代号**（`videoPlayGeneration`），跨挂起点后写状态前必须判自己是否仍是最新请求 —— 与 `useAudioPlayer.playGeneration` 同形，理由同 ADR-0026（否则陈旧请求会把 `currentTime` 写回旧值，且其 `AbortError` 会被当播放失败弹给用户）。
- 视频播放器的 `play()` 也必须在第一个 `await` 之前完成互斥调用。

### 2.8 D8 视频命中行的播放语义：seek 并继续播

音频侧「点命中行 = 单句试听（播到句尾自停）」**不适用于视频**：视频是线性媒体，停在句尾会让画面断在半句话上。所以：

- **搜索页点视频命中行** = 切换右侧为视频组件 + `currentTime = line.time` + `play()` + **继续往下播**（不设停止点）。
- 这个差异要在代码注释与 C3 的 prd 里写明是**刻意的**（同 ADR-0024 决策 4 那种「同形不同交互」的处理方式），防止后人「统一」掉。
- 视频**不参与** `useShadowReading`（影子播放是「按区间播放」的语义），也不触发任何单句播放状态。

### 2.9 D9 队列与游标：视频命中是普通队列项

- 播放队列的项仍是「命中句」（`songId + time`），视频条目照旧进入队列、游标照旧是 `songId + time`。**队列模型不改**（红线：别改成歌级）。
- 全屏面板打开时若当前条目是视频 → 右栏整体换成视频组件；左栏「播放队列 / 分词」保持原样（分词面板按 `songId` 取行，视频条目**能正常分词**，因为它的行就在 `song_lyrics` 里）。
- 底栏播放条在视频条目下：标题取 `stripMediaPrefix(songId)` 派生的展示名，封面走既有的「目录封面/无封面」兜底（本期**不**抽视频帧，见 Out）。

### 2.10 D10 术语

新增领域词（写进 `CONTEXT.md`）：**媒体条目**、**媒体类型**、**字幕文件**、**字幕行**、**字幕正文轨 / 译文轨**（后者可合并进「字幕行」定义）。
明确两条不得混用：**字幕行 ≠ 歌词句**（来源与用途不同，前者来自字幕文件、带结束时间、可作译文；后者来自歌词文件）；**视频播放面板 ≠ 命中上下文**（前者是播放上下文的呈现面，后者是搜索上下文的呈现面）。

## 3. 数据模型与迁移

（schema 全貌见 `packages/indexer/src/index.ts:1049` `ensureSchema()`；本次只增量改动）

```
song_lyrics      + media_kind TEXT NOT NULL DEFAULT 'audio'
lyric_tokens     不变（lang 列照旧由引擎路由写入）
song_state       + media_kind TEXT NOT NULL DEFAULT 'audio'
subtitle_source   新增（纯诊断，见 §2.2）
line_token_cache 不变
```

迁移必须**幂等**且对旧库安全：`PRAGMA table_info` 检查后再 `ALTER TABLE`，与既有 `lang` / `file_size_bytes` / `modified_at_ms` / `duration_sec` 四处迁移同形。既有行靠 `DEFAULT 'audio'` 自动归位，不需要数据回填脚本。

## 4. 跨子任务契约（冻结，子任务不得改形状）

### 4.1 `@okashi/core`

```ts
export type MediaKind = 'audio' | 'video';
export const VIDEO_SONG_ID_PREFIX = 'video:';
export function isVideoSongId(songId: string): boolean;
export function stripMediaPrefix(songId: string): string;
export function mediaKindOfSongId(songId: string): MediaKind;
```

`LyricLine`（`{songId, time, rawText}`）与其余既有类型**一律不加字段**：字幕的结束时间只活在解析器内部（见 §4.2），不污染入库模型与展示模型 —— 避免引入「没人读的死状态」。

### 4.2 字幕解析（`packages/lyric-parser` 扩容或新包）

```ts
export type SubtitleFormat = 'ass' | 'srt';
export type SubtitleLineRole = 'text' | 'translation' | 'excluded';

export interface SubtitleLine {
  time: number;                  // 秒（浮点）
  endTime: number | null;        // 秒（浮点）
  rawText: string;               // 已剥覆写标签；行内换行保留为 \n；已 trim
  role: SubtitleLineRole;
  styleName?: string;            // ASS 才有，供诊断
  excludedReason?: 'comment' | 'style' | 'empty';
}

export interface SubtitleParseResult {
  format: SubtitleFormat;
  lines: SubtitleLine[];
  counts: { text: number; translation: number; excluded: number; invalid: number };
  /** 字幕 → 与 LRC 同形的归一化候选，供展示层复用既有「同时间戳分组 + 挑主行」逻辑 */
  timedCandidates: Array<{ time: number; rawText: string; order: number; role: SubtitleLineRole }>;
}

export function detectSubtitleFormat(filePath: string): SubtitleFormat | null;
export function parseSubtitle(content: string, format: SubtitleFormat): SubtitleParseResult;
```

- `SubtitleLine.endTime` **只活在解析器内部**：用于解析器自测（断言时间区间）与将来可能的「精确区间判定」，本期**不**写进 `song_lyrics`（那张表只有 `timestamp`）、**不**进 `LyricLine`、**不**进 `LyricsMetadataEntry`。展示层的「当前字幕行」沿用全应用既有规则：**最后一个 `time <= 当前播放时间` 的条目**（与音频歌词跟随同一规则，不新造语义）。
- `timedCandidates` 是为了**避免写第二份分组逻辑**（红线 3）：`fileResolver.readLyricsMetadataFile` 里的「同时间戳分组 + 含假名者当主行 + 另一条当译文」那段代码直接吃它。注意这条启发式服务于**展示**（挑主行），与入库口径（样式族判定角色）是两条独立判定，**刻意不同源**。

### 4.3 索引器 / 扫描器

```ts
export interface SongFile  { songId, lrcPath, audioPath, mediaKind }        // mediaKind 新增
export interface ScannedSong extends SongFile { lrcMtimeMs, audioMtimeMs, fileSizeBytes }
export interface ScanOptions … | { audioDirs; lyricsDirs; videoDirs? }
export interface ScanOutcome { songs; unavailableDirs; circuit; subtitleSources }  // 末尾字段新增
export function normalizeSubtitleLanguageSuffix(baseKey: string): string;
export function pickPrimarySubtitle(candidates: string[]): string;
```

命名沿用旧列名（`lrcPath` / `audioPath`）以缩小 diff，语义按 §2.2 重载；**不得**在本次顺手改名。

### 4.4 搜索

```ts
// packages/search
export interface SearchHit { songId; time; rawText?; mediaKind: MediaKind; tokens: … }
// apps/desktop/src/shared/types/search.ts
export interface SearchHitItem { songId; time; rawText?; mediaKind: MediaKind; tokens: … }
export interface GroupedSearchResult { songId; mediaKind: MediaKind; hits: SearchHitItem[] }
```

卡片标题行的徽标直接读 `mediaKind`，不必再查库。

### 4.5 桌面主进程 HTTP 端点

| 端点 | 变更 |
| --- | --- |
| `GET /api/video-file?songId=` | **新增**；与 `/api/audio-file` 同形状（Range/206/`Accept-Ranges`），MIME 按扩展名 |
| `GET /api/video-path?songId=` | **新增**（调试用，返回绝对路径 JSON） |
| `GET /api/audio-file` | 不变 |
| `GET /api/song-lines` | 不变（按 `song_id` 查库，视频条目自动可用） |
| `GET /api/lyrics-metadata` | 行为扩展：`songId` 是视频条目时读**字幕文件**并走 §4.2 的 `timedCandidates`，返回同一个 `LyricsFileMetadata` 形状 |
| `GET /api/settings` / `PUT /api/settings/library` | 增加 `videoDirs` 字段 |
| `PUT /api/song-duration` | 不变（视频条目也回写，供底栏进度用） |

### 4.6 渲染进程契约

```ts
// utils/mediaUrl.ts（新增，与既有 utils/audioUrl.ts 并列；两侧都必须唯一）
export const getSongVideoUrl = (songId: string) => `http://localhost:3001/api/video-file?songId=${encodeURIComponent(songId)}`;

// composables/useVideoPlayer.ts（新增）
export interface UseVideoPlayer { /* 见 C2 design §4；含 videoRef, isVideoPlaying, videoCurrentTime,
  videoDuration, videoError, videoDecodeFailed, currentVideoSongId, playVideoLine(songId, time),
  toggleVideo, seekVideo(time), pauseVideo(), stopOtherPlayback 注入点, videoPlayGeneration */ }
```

## 5. 数据流

```
视频目录 ──scanLibrary(videoDirs)──► 配对(视频×字幕, 去语言后缀基名)
                                        │  首选字幕 → 入库候选
                                        │  落选字幕 → subtitle_source
                                        ▼
                          parseSubtitle(字幕内容) → { text / translation / excluded }
                                        │  role='text' → song_lyrics(media_kind='video') → 既有两阶段分词
                                        ▼
                      搜索（SQL 不变，命中后带出 media_kind）→ GroupedSearchResult(mediaKind)
                                        ▼
        搜索页：徽标 + 点命中行 → selectSearchHit → 视频组件（seek+播）/ 音频（单句试听）
                                        ▼
        全局播放：队列(命中句) → 全屏面板 → 视频条目 → 右栏整体 = 视频组件
                                        ▼
        右栏组件：上 = <video src=/api/video-file>；下 = song_lyrics 的行（含 endTime 区间判定）
                 译文来自 /api/lyrics-metadata（字幕分支，同时间戳分组）
```

## 6. 兼容性与回滚

- **旧库兼容**：`media_kind` 默认 `'audio'`，老行归位无需回填；`subtitle_source` 是新表；`ensureSchema` 幂等，首次启动即完成迁移。
- **不重建索引也能跑**：不配视频目录时，扫描路径与行为与改动前完全一致（`videoDirs` 为空数组）。这给了「先合代码、后配目录」的安全顺序。
- **回滚点**：C1 落地后若视频解析口径有误 → 只需清空视频目录设置 + 执行一次重建，音频侧不受影响；C2/C3 是纯增量（新端点 / 新组件），代码回滚不影响索引数据。
- **缓存口径**：本次不动 `LINE_TOKEN_KEY_PREFIX`（`lindera-v8:`），因为分词引擎与映射口径没变，字幕文本走的还是同一套路由。

## 7. 验证策略

| 层 | 手段 |
| --- | --- |
| 解析器 | `node node_modules/tsx/dist/cli.mjs --test packages/*/tests/*.test.ts`；用 `resource/` 两份真实字幕做夹具，断言行数 / 首行时间 / 被排除行数 / 译文轨条数 |
| 索引 | 真数据：把 `F:\Videos\[SweetSub&VCB-Studio] Oniichan ha Oshimai! [Ma10p_1080p]` 配成视频目录 → 桌面端重建 → 直接查库断言 `media_kind` 分布与 `subtitle_source` |
| 搜索 | `pnpm dev:cli -- search <字幕里出现过的日文词>`；再跑音频侧五词回归 |
| 前端 | **`pnpm --filter @okashi/desktop build`**（唯一能编译 `.vue` 的门禁）+ 实机逐条走 AC2–AC6 |
| 实机注意 | 验证视频时必须**去掉 `--disable-gpu`**（K8）；`<video>` 不能只信 `canPlayType`（K4），要看 `error` 事件与是否有画面 |
| 文档 | AC10 |

## 8. 子任务切分依据

- **C1（解析与模型）** 是唯一改 `packages/*` + schema 的，必须独立可验收（单测 + 查库），且它的契约（§4.1–4.4）先冻结，C3 才能在稳定地基上做 UI。
- **C2（媒体服务与播放器）** 只依赖「有一个 `songId` 能解析出视频路径」与「设置项里有 `videoDirs`」这两件事，可与 C1 并行；它的技术风险最高（解码/互斥/世代号），所以单独成篇、单独实机验收。
- **C3（组件与接线）** 是呈现层收口，依赖 C1 的类型与 C2 的播放器；它承担 U1 与 U2 全部可见验收，因此单独成篇，避免与后端改动混在一个 diff 里。
