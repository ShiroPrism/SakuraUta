# 批次 B：schema 标识符改名与幂等迁移

> Trellis 任务：`.trellis/tasks/09-19-naming-batch-b-schema-rename`
> 父任务：`.trellis/tasks/09-19-index-schema-naming`
> **前置**：批次 A（`09-19-naming-batch-a-docs-contracts`）已合入并验完。这不是形式要求 —— A 产出的
> `MEDIA_KINDS` 断言与 `video:` 前缀往返测试是本批次的安全网；反过来做，改名失败时无法区分「命名问题」与「数据问题」。
> 定位：消除 `song_state` 列名对视频条目的**语义说谎**与 `subtitle_source` 的**词根游离**。
> 风险等级：三个批次里唯一可能改变可观察行为的（漏改一处 → 静默零命中，不报错）。

## Goal

1. `song_state` 的四个列名不再对视频条目说谎（`lrc_path` 存字幕、`audio_path` 存视频）。
2. `subtitle_source` 归入 `song_` 词根族，列名不再带全仓唯一的 `video_` 前缀。
3. 迁移**不需要重建索引库**：老库打开即收敛，`duration_sec` 等回填值保留。
4. 全链路 TS 标识符与列名同词（半修比没修更难排查，故不做「视图别名」式方案）。

## Requirements

### R1 schema 标识符改名（冻结形状见父 `design.md` §3.1）

- R1.1 `song_state`：`lrc_path` → `text_path`、`audio_path` → `media_path`、`lrc_mtime_ms` → `text_mtime_ms`、`audio_mtime_ms` → `media_mtime_ms`。
- R1.2 `subtitle_source` → `song_subtitles`；`video_song_id` → `song_id`；`path` → `subtitle_path`。
- R1.3 `subtitle_source` 的 `format` / `lang_suffix` / `is_primary` / `mtime_ms` / `size_bytes` 与复合主键**不变**。
- R1.4 `song_state` 其余列（`file_size_bytes` / `modified_at_ms` / `duration_sec` / `updated_at` / `media_kind` / `meta_*`）**不变**。

### R2 幂等双向迁移

- R2.1 探测式：`PRAGMA table_info` / `sqlite_master` 判存在性，**老名存在且新名不存在**才 RENAME。
- R2.2 双向可重入：老库 → 新名；新库 → 不动；重复打开 → 不报错。
- R2.3 顺序固定：**先表改名，再列改名**（否则列改名会打在随后被改名的表上）。
- R2.4 落三处：写路径权威点 `indexer.ensureSchema()`、读路径自愈点 `songLibraryService.ensureSongMetadataColumns`、只读双名兜底（`fileResolver` / `videoResolver`）。
- R2.5 读路径自愈点必须让「打开应用即迁移」成立，用户**不需要**任何手动重建。

### R3 全链路 TS 改名

- R3.1 属性：`lrcPath`/`audioPath` → `textPath`/`mediaPath`；`lrcMtimeMs`/`audioMtimeMs` → `textMtimeMs`/`mediaMtimeMs`。
- R3.2 函数：`resolveLyricsPath` → `resolveTextPath`。
- R3.3 类型/字段：`SubtitleSourceRecord` → `SubtitleFileRecord`；`ScanOutcome.subtitleSources` → `subtitleFiles`。
- R3.4 **不改**：`resolveAudioPath`、`resolveVideoPath`、`/api/audio-*`、`utils/audioUrl.ts`、`VIDEO_SONG_ID_PREFIX` 系列（理由见父 `design.md` §1.2）。

### R4 契约测试

- R4.1 `song_state` 列名清单断言（升级既有「schema 黄金主」测试，`packages/indexer/tests/indexer.test.ts:302-342`）。
- R4.2 `song_subtitles` 列名清单断言。
- R4.3 迁移幂等断言：同库连续打开两次，列名与行数不变。
- R4.4 反向可重入断言：手工 RENAME 回旧名后，新代码经双名兜底仍能读到数据。
- R4.5 `media_kind` 取值域与批次 A 的 `MEDIA_KINDS` 一致（沿用 A 的断言，不新写一份）。

### R5 三份 schema 拷贝同步

- R5.1 `packages/indexer/src/index.ts` 的 DDL（`CREATE TABLE` + `ensureSchema` 迁移）。
- R5.2 `packages/indexer/tests/indexer.test.ts` 的黄金主列清单。
- R5.3 `packages/search` —— **已核实不引用这两列**（只引用 `media_kind`），无需改动；需在 implement 里留一条核对记录。

### R6 回归与文档

- R6.1 视频回归（`D:\temp`）：`song_state` video = 11、`song_lyrics` video = 3570。
- R6.2 音频回归：AGENTS.md 词表（`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます`）+ 跨语言组（`梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風`）；`song_lyrics` audio = 74405。
- R6.3 grep 断言：`lrc_path|audio_path|lrcPath|audioPath|subtitle_source|SubtitleSourceRecord` 在 `packages/*/src` 与 `apps/desktop/src`（排除 dist）**0 命中**；白名单 = 迁移代码里的旧名字面量。
- R6.4 变更日志与文档由父任务阶段 4 收口；本任务提供素材（改变清单、实测结果、回滚方式）。

## Acceptance Criteria

- [ ] AC1 备份库存在（`data/okashi.sqlite.bak-*`），且迁移演练基于备份库进行
- [ ] AC2 M1 老库迁移后列名收敛为 `text_path`/`media_path`/`text_mtime_ms`/`media_mtime_ms`，`song_state` 行数 = **1367**（数据不丢）
- [ ] AC3 M2 连续打开两次不报错、列名不变（幂等）
- [ ] AC4 M3 `song_subtitles` 行数 = **11**，`is_primary=1` / `format='ass'` 分布与迁移前一致
- [ ] AC5 M4 手工改回旧名后新代码仍能读到数据（反向可重入 / 兜底生效）
- [ ] AC6 M5 迁移后直接实机播放视频，**未触发全量重建**，audio 侧 `duration_sec` 回填值仍在
- [ ] AC7 R6.1 / R6.2 回归全部与基线一致
- [ ] AC8 R6.3 grep 断言 0 命中（白名单除外）
- [ ] AC9 门禁全绿：`pnpm build` / `pnpm typecheck` / `pnpm --filter @okashi/desktop build` / 全量 `node --test`
- [ ] AC10 视频实测去掉 `--disable-gpu`

## Notes

- **回滚**：不能只 `git revert`。库已改名，旧代码读不到 → 需反向 RENAME（迁移双向可重入）或重建索引库（丢 `duration_sec` 回填）。
- **双名兜底是过渡态**：下一次任意索引运行后库必定收敛，届时旧名分支应删。留待办。
- 验证**不要**用 CLI 裸跑 `rebuild` / `index`（不读 `data/settings.json`，会清空索引）；重建走桌面端「保存并重建」。
- 基线两条「不是回归」：第 08 集 `.ass` 与 `[v2].mp4` 基名不同 → video 11 不是 12；video `duration_sec` 大多为 0 是既有现状。
