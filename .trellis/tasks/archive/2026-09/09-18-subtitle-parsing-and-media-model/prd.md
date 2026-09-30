# C1 · 字幕解析与媒体模型泛化（ASS/SRT 入库 + 搜索带媒体类型）

> Trellis 子任务：`.trellis/tasks/09-18-subtitle-parsing-and-media-model`
> 父任务：`.trellis/tasks/09-18-subtitle-video-support`
> 复杂度：复杂（`prd.md` + `design.md` + `implement.md`）
> **契约来源**：父任务 `design.md` §2.0–§2.4 / §3 / §4.1–§4.4 —— 本任务的类型、schema、解析口径**已在父任务冻结**，本任务只实现，不改形状。
> 前置：无（关键路径起点）。可与 C2 并行。

## Goal

让视频的外挂字幕（ASS / SRT）能被解析、配对、入库、分词，并让搜索结果能区分「音频」与「视频」。完成后，库里出现 `media_kind='video'` 的歌词行与 token，音频侧行为零变化。

## Requirements

### R1 媒体身份
- R1.1 `@okashi/core` 新增 `MediaKind`、`VIDEO_SONG_ID_PREFIX = 'video:'`、`isVideoSongId()`、`stripMediaPrefix()`、`mediaKindOfSongId()`（形状见父 `design.md` §4.1）。
- R1.2 视频条目的 `songId` = `'video:' + 视频文件相对视频根的去扩展名正斜杠路径`（**以视频为基准**，不是字幕，这样换字幕不换身份）。
- R1.3 展示层凡解析 `songId` 的地方（`main/services/songLibraryService.ts` 的 `parseSongIdFallback`、`renderer/utils/songId.ts`）必须先 `stripMediaPrefix`。

### R2 解析器（U4 的落地）
- R2.1 支持 `.ass` 与 `.srt`；**ASS 的字段映射必须由 `[Events]` 的 `Format:` 行驱动**，不得写死列序（真实文件的 10 字段顺序可能被其他发布组改成别的顺序）。
- R2.2 事件类型只取 `Dialogue`；`Comment` 一律 `excluded`（真实文件里它是制作声明与 `~Opening~` 章节标记）。
- R2.3 样式黑名单：`Sign`、`Ruby`，以及 `Name` 字段为 `Credit` 的行 → `excluded`（真实文件里 `Sign` + `Name=Credit` 是带 `\clip`/`\pos` 的片尾署名卡，`Ruby` 是注音）。
- R2.4 语言角色由**样式族**判定（不得靠「含假名」猜测 —— 纯汉字日文行会被误判）：
  - zh 族 = 样式名含 `CN`（覆盖 `Text - CN`、`Text - CN - top`、`OPCN`、`EDCN`）→ `role='translation'`
  - 其余（`Text - JP*`、`OPJP`、`EDJP`、`Default`）→ `role='text'`
- R2.5 SRT：UTF-8 **BOM 必须剥掉**（首行是 `\uFEFF1`）；`HH:MM:SS,mmm`；多行 cue 合并为一条行文本；说话人括号 `(まひろ)` 保留原样（它属于文本内容）。
- R2.6 文本清洗：剥 `{...}` 覆写块（真实文件里有 `\3c&H…&`、`\an1/\an8/\an9`、`\pos()`、`\clip()`、`\fn…`、`\fscx…`、`\fs36`）；`\N` / `\n` / SRT 换行统一归一成 `\n` **保留行内换行**；压掉 NBSP 与全角空格；`trim()`。清洗后无字符 → `excluded`。
- R2.7 时间统一为**秒（浮点）**：ASS `H:MM:SS.cc` → `h*3600+m*60+s+cc/100`（**厘秒**，注意小时位是 1 位数字）；SRT `HH:MM:SS,mmm` → `+mmm/1000`。`endTime` 一并保留。
- R2.8 产出 `timedCandidates`（`{time, rawText, order, role}` 数组），供展示层复用既有「同时间戳分组 + 挑主行」逻辑 —— **不得**在字幕链路上另写一份分组/译文配对实现。
- R2.9 解析器必须是纯函数（`content + format → result`），不碰文件系统、不依赖 Electron；能在 Node 下单测。

### R3 扫描与配对
- R3.1 `ScanOptions` 加 `videoDirs: string[]`；`normalizeScanArgs` 补分支；视频扩展名 `.mkv` / `.mp4`，字幕扩展名 `.ass` / `.srt`。
- R3.2 字幕只在视频根内查找（不引入字幕目录）。
- R3.3 配对键 = 视频/字幕各自 `buildRelativeBaseKey()` 后，字幕侧再剥**语言后缀**（`.chs/.cht/.sc/.tc/.zh/.ja/.jp/.jpn/.chi/.eng` 等）再比较。
- R3.4 一份视频多个字幕时按优先级取首选：`.ass` > `.srt`；同格式 `ja/jp` > `chs/sc/zh` > `cht/tc` > 无后缀 > 其他；再按路径字典序。落选者写 `subtitle_source(is_primary=0)`，**不产生任何歌词行**。
- R3.5 孤儿规则：字幕无视频 → 丢弃；视频无字幕 → 不产生条目。
- R3.6 删除豁免：视频条目的 `lrc_path`（字幕）与 `audio_path`（视频）任一落在不可用根下即豁免（沿用 ADR-0016 语义）。
- R3.7 `ScanOutcome` 增加 `subtitleSources`，供调用方写 `subtitle_source`。

### R4 存储与入库
- R4.1 schema 迁移按父 `design.md` §2.2 / §3：`song_lyrics` + `song_state` 各加 `media_kind TEXT NOT NULL DEFAULT 'audio'`；新增 `subtitle_source` 表。迁移必须幂等（`PRAGMA table_info` → `ALTER TABLE`），与既有 4 处迁移同形。
- R4.2 只有 `role='text'` 的行写 `song_lyrics`（`media_kind='video'`），并照旧进入两阶段分词；`role='translation'` 的行**不入库**。
- R4.3 `song_state` 对视频条目写入：`lrc_path` = 首选字幕路径、`audio_path` = 视频路径、两个 mtime 与 `file_size_bytes`（视频大小）、`media_kind='video'`。列名按 §2.2 语义重载，**列旁必须加注释**说明。
- R4.4 增量判定沿用「路径 + mtime（视频含 size）」；字幕或视频变化都要被判为变更并重跑该条目。
- R4.5 重建/清空路径必须同时覆盖视频条目（`rebuild` 清 `song_lyrics` / `lyric_tokens` / `song_state` 时不分媒体类型）。

### R5 搜索与可观测
- R5.1 `packages/search` 的 `SearchHit` 增加 `mediaKind`（从 `song_lyrics.media_kind` 带出），`groupSearchResults` 的分组结果也带 `mediaKind`。
- R5.2 `apps/desktop/src/shared/types/search.ts` 的 `SearchHitItem` / `GroupedSearchResult` 同步加 `mediaKind`（跨层类型必须一致）。
- R5.3 `packages/cli`：新增 `OKASHI_VIDEO_DIR` 环境变量；`search` 输出里标出媒体类型。
- R5.4 桌面端设置项 `videoDirs` 全管线打通：`data/settings.json` 形状、`settingsHandlers` 的 GET/POST 与校验、`apiServer` 的读写、`libraryIndexer` 的扫描与子进程环境变量、**文件监听白名单**（`WATCHED_FILE_EXTENSIONS` 加 `.mkv/.mp4/.ass/.srt`）、`SettingsView` 的输入面。
- R5.5 `/api/lyrics-metadata` 在 `songId` 为视频条目时读**字幕文件**并走 `timedCandidates` + 既有分组逻辑，返回同一个 `LyricsFileMetadata` 形状（否则视频条目的「歌词元信息」视图会空）。

### R6 文档
- R6.1 `CONTEXT.md` 补 **媒体条目 / 媒体类型 / 字幕文件 / 字幕行**，并明确「字幕行 ≠ 歌词句」。
- R6.2 新增 **ADR-0027**（媒体模型泛化：`songId` 命名空间 + `mediaKind` 判别列 + 复用歌词表 + 列名重载的取舍）与 **ADR-0029**（字幕入库口径：Dialogue-only、样式族判定、日语入索引中文作译文）。
- R6.3 `AGENTS.md` 的验证要求补字幕解析/配对回归项。

## Acceptance Criteria

- [ ] AC1 单测：用 `resource/[SweetSub&VCB-Studio] …[01]…chs.ass` 断言 → `Comment` 行数、`Sign`/`Ruby`/`Credit` 被排除、`role='text'` 行数与 `role='translation'` 行数符合文件实际；断言**没有任何** `rawText` 含 `{` 或 `\N` 字面量。
- [ ] AC2 单测：用 `resource/[NanakoRaws] … 01v2 (1080p).srt` 断言 BOM 已剥（首条 `rawText` 不是 `\uFEFF1`）、条数正确、多行 cue 合并成含 `\n` 的单条、`(まひろ)` 保留。
- [ ] AC3 单测：ASS 的 `Format:` 行被打乱字段顺序后解析结果不变（证明是行驱动而非列序写死）。
- [ ] AC4 单测：`normalizeSubtitleLanguageSuffix` 与 `pickPrimarySubtitle` —— `…[01]…chs.ass` / `…cht.ass` → 首选 `chs`；`.ass` 与 `.srt` 并存 → 首选 `.ass`。
- [ ] AC5 真数据入库：配 `F:\Videos\[SweetSub&VCB-Studio] Oniichan ha Oshimai! [Ma10p_1080p]` 为视频目录 → 重建 → 12 条 `media_kind='video'` 的 `song_state`；`subtitle_source` 里 12 行 `is_primary=1`（chs）+ 12 行 `is_primary=0`（cht）。
- [ ] AC6 口径：`song_lyrics` 里 `media_kind='video'` 的行**不含**任何中文轨独有串（抽查「有吧」「没吧」「带把」零命中）；分词已跑完（`lyric_tokens` 有非 `unknown` 的 pos）。
- [ ] AC7 搜索：搜一个只在字幕里出现的日文词 → 结果命中视频条目且带 `mediaKind='video'`。
- [ ] AC8 增量：改一份字幕文件的 mtime → 再跑增量索引 → 该条目重跑（行数变化可观测）；删除一份视频 → 该条目被移除（非不可用根时）。
- [ ] AC9 音频零回归：`pnpm test` 全绿；`pnpm dev:cli -- search 可愛い / 押し寄せる` 结果与改动前一致；`song_lyrics` 里 `media_kind='audio'` 的行数与改动前一致。
- [ ] AC10 门禁：`pnpm typecheck` + `pnpm --filter @okashi/desktop build` 通过；改过 `packages/*` 导出后先 `pnpm build` 再验桌面端。
- [ ] AC11 文档：`CONTEXT.md` 四词条 + ADR-0027 + ADR-0029 + `AGENTS.md` 验证项。

## 红线

1. 不写第二份「同时间戳分组 / 挑主行 / 译文配对」实现（必须复用 `readLyricsMetadataFile` 的既有逻辑，靠 `timedCandidates` 供料）。
2. 不让 `role='translation'` 的行进 `song_lyrics` 或分词。
3. 不改 `packages/jp-nlp`。
4. 不改 `LINE_TOKEN_KEY_PREFIX`（`lindera-v8:` 不动 —— 引擎与映射口径没变）。
5. 不顺手重命名 `song_state` 的 `lrc_path` / `audio_path`（列名重载写进 ADR，重命名留后续）。
6. 不引入第三方字幕解析依赖（解析器自己写，两个格式都是行级文本）。

## Notes

- 真实文件的勘查结论在父 `design.md` §2.0，实现前请先读那一节，不要凭 ASS/SRT 的通用印象写解析器。
- `resource/README.md` 讲的是 Lindera 用户词典，与本任务无关；`resource/` 下那两份字幕文件只是**格式样本与单测夹具**，不要把它们配成扫描目录。
- `docs/archive/temp.md` 里有一份旧视频蓝图（推荐 mpv + 新建 `video_subtitles` 表），**已废弃**，不要照它做。
