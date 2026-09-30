# 索引库 schema 命名规范与视频对象命名收敛

> Trellis 任务：`.trellis/tasks/09-19-index-schema-naming`
> 复杂度：复杂（父任务持 `prd.md` + `design.md` + `implement.md`，下挂 2 个子任务）
> 目标版本：`0.30.0`（当前 `change-log` 最新为 `0.29.0`）
> 定位：本任务是**需求源与共享设计源**，不直接改代码；实现与逐项验收在两个子任务里，父任务负责集成验收与文档收尾。
> 决策评审：2026-09-19，8 项决策全部定稿（见 §已确认决策）。
> 规范落点：`docs/adr/0030-index-schema-naming-conventions.md`（本任务产出的规范性 ADR）

## Goal

偿还 0.29.0（ADR-0027/0028/0029）为交付「视频 + 外挂字幕」而做下的**命名透支**，并在同一批改动里把「索引库 schema 命名」这件此前没有权威依据的事立成规范。

0.29.0 的透支有三处：`song_state.lrc_path` 对视频条目存的是字幕、`audio_path` 存的是视频；新增的 `subtitle_source` 表游离于既有 `song_` / `lyric_` / `line_` 词根族之外且带全仓唯一的 `video_` 前缀列名；`media_kind` 是无约束的裸 TEXT。

命名审计（`outputs/video-naming-debt-audit-2026-09-19.md`）在这批改动里定位出 10 处命名债（P0×3 / P1×5 / P2×2），并**推翻了一个导致透支被合理化的前提**：

> ADR-0027 §3 判断「重命名 + 迁移的成本明显高于收益」，依据是归档 implement.md 与 change-log 记的「SQLite 不支持 drop column，需容忍」。
> **实测**：SQLite 3.53.4（better-sqlite3 13.0.2）。`ALTER TABLE … RENAME COLUMN`（3.25+）保留数据、自动改写依赖的索引与视图。
> 改名成本 = 一段与既有 `PRAGMA table_info` 探测同形的幂等 RENAME，**不是**「重建 + 迁移脚本」。

**硬约束**：视频功能实测已正常，本次改造不得改变任何可观察行为。

## 需求来源（用户原始要求）

| 编号 | 要求原文要点 |
| --- | --- |
| U1 | 梳理并总结上一个 trellis 任务（视频字幕解析搜索索引）遗留的潜在维护隐患，**重点聚焦表命名取舍、命名风格不一致等与命名相关的技术债务** |
| U2 | 说明这些债后续可能引发的**混淆或冲突** |
| U3 | 鉴于视频功能实测已正常，制定**针对性的修复与重构计划**：问题清单、影响分析、重构方案、分步执行步骤、验证方式 |
| U4 | 在解决遗留问题的同时**不影响现有视频功能** |
| U5 | 视频验证用 `D:\temp`（12 集 `.mp4` + 同名 `.ass`） |
| U6 | 计划文档新建为 trellis 任务后开始重构 |

## 已确认决策（2026-09-19 决策轮，用户全部采纳推荐）

| # | 决策 | 落点 |
| --- | --- | --- |
| Q1 | 范围包含 DB 列改名，但**拆两批次** —— A 零 schema 变更、B 含迁移。混在一起会让「视频功能没坏」的验收说不清 | §Task Map |
| Q2 | 命名基准：抽出 schema 命名规范，本次**只**把视频相关对象对齐规范，既有命名债**登记不改** | ADR-0030 §1/§6 |
| Q3 | `subtitle_source` → **`song_subtitles`**；`video_song_id` → `song_id`；`path` → `subtitle_path` | ADR-0030 §2 |
| Q4 | `lrc_path`/`audio_path` → **`text_path`/`media_path`**（`lrc_mtime_ms`/`audio_mtime_ms` 同步），**且 TS 侧一并改名**；不做「视图别名」式半修 | ADR-0030 §2 |
| Q5 | 迁移走**探测式双向幂等 RENAME**，不重建索引库；`user_version` 迁移 runner **另开任务** | ADR-0030 §3 |
| Q6 | `media_kind` **不加 DB CHECK**；改为 TS 显式枚举导出 + 运行时断言；顺手把 `StatJob.kind` → `jobKind` 消歧 | ADR-0030 §4/§5 |
| Q7 | 文档：新建 ADR-0030；`.trellis/spec/guides/` 加一行指针；`docs/glossary.md` 只标失效**不改编排定位** | §Task Map |
| Q8 | 验证：升级黄金主测试为命名契约测试（3 条断言）；任务拆成 A / B 两个 | §Task Map |

**决策轮中的两处自我修正**（已在计划文档记录）：

1. 撤回「给 `CONTEXT.md` 加领域词↔代码标识映射列」—— `CONTEXT.md` 是纯词汇表，不含实现细节；映射改由 ADR-0030 §2 承担。
2. 撤回「`resolveAudioPath` → `resolveMediaPath`」—— 复核源码后确认它的查询带 `media_kind <> 'video'`，对视频条目不会返回行，**名字是准确的**；改名后它读 `media_path` 列并仍只服务音频，与 `resolveVideoPath` 构成对称对。

## Requirements

### R1 命名规范（产出物 = ADR-0030）

- R1.1 立 9 条索引库命名规范（表名主体 / 单复数、外键、路径列、mtime 列、布尔列、时间戳单位、枚举列、代理主键）。
- R1.2 规范**只约束新对象**；既有反例（`line_token_cache` 词根、`updated_at` 单位、`dictionaries.enabled`）一律登记不改。
- R1.3 规范正文在 ADR-0030；`.trellis/spec/guides/` 只放一行指针。

### R2 视频相关对象命名收敛

- R2.1 `song_state`：`lrc_path` → `text_path`、`audio_path` → `media_path`、`lrc_mtime_ms` → `text_mtime_ms`、`audio_mtime_ms` → `media_mtime_ms`。
- R2.2 `subtitle_source` → `song_subtitles`；`video_song_id` → `song_id`；`path` → `subtitle_path`；其余列名不变。
- R2.3 TS 侧同步：`lrcPath`/`audioPath` → `textPath`/`mediaPath`；`lrcMtimeMs`/`audioMtimeMs` → `textMtimeMs`/`mediaMtimeMs`；`resolveLyricsPath` → `resolveTextPath`；`SubtitleSourceRecord` → `SubtitleFileRecord`；`ScanOutcome.subtitleSources` → `subtitleFiles`。
- R2.4 **明确不改**：`resolveAudioPath`、`resolveVideoPath`、`/api/audio-*`、`utils/audioUrl.ts`、`VIDEO_SONG_ID_PREFIX` 系列、`file_size_bytes`、`song_lyrics`/`lyric_tokens`/`line_token_cache` 表名。

### R3 迁移

- R3.1 探测式双向幂等 RENAME；老库自动收敛、新库直接建成新名、重复打开不报错。
- R3.2 迁移**同时**落在写路径权威点（`indexer.ensureSchema()`）与**读路径自愈点**（`songLibraryService.ensureSongMetadataColumns` —— 该函数已在读路径 `new Database(path)` 读写并 `ADD COLUMN`，先例已存在）。
- R3.3 只读路径保留「新名优先 → 旧名兜底」双名探针，作为迁移失败时的第二道防线。**该兜底是有期限的过渡态**，下一次索引运行后应删除。
- R3.4 **不需要重建索引库**；`duration_sec` 等回填值得以保留。

### R4 枚举与消歧

- R4.1 `@okashi/core` 导出显式枚举集合 `MEDIA_KINDS` 作为唯一真源。
- R4.2 从 DB 读出的 `media_kind` 过运行时断言；非法值按 `'audio'` 兜底并告警一次（不静默、不抛错）。
- R4.3 `StatJob.kind` → `jobKind`（消 `kind` 一词两义）。

### R5 文档

- R5.1 新建 `docs/adr/0030-index-schema-naming-conventions.md`（**已完成**）。
- R5.2 `ADR-0027` 加「分叉说明」：§3 与「后续重构方向」条目已被 ADR-0030 取代，**保留原文供追溯**。
- R5.3 `AGENTS.md` 增事实性提示：SQLite 支持 `RENAME COLUMN` / `RENAME TO` / `DROP COLUMN`，改名**不需要重建**。
- R5.4 `docs/glossary.md:122` 标失效（已由 0.29.0 兑现），**不改编排定位**。
- R5.5 `change-log/0.30.0.md` 含「升级注意」：**回滚不能只 `git revert`**（库已改名，旧代码读不到），需反向 RENAME 或重建。

### R6 验证

- R6.1 命名契约测试三条：`song_state`/`song_subtitles` 列名清单、`media_kind` 取值域与 `MEDIA_KINDS` 一致、`video:` 前缀往返。
- R6.2 迁移验收 M1–M5（数据不丢 / 幂等 / 表改名保数据 / 反向可重入 / 不需要重建）。
- R6.3 行为回归：视频（`D:\temp`）与音频（AGENTS.md 词表 + 跨语言组）。
- R6.4 grep 断言：旧标识符 0 命中（白名单 = 迁移代码里的旧名字面量）。

## Task Map

| 任务 | 内容 | 开工前置 |
| --- | --- | --- |
| **父任务**（本任务） | 需求源、共享设计、跨子任务冻结契约、集成验收、文档收尾、`change-log/0.30.0.md` | —— |
| `09-19-naming-batch-a-docs-contracts` | **批次 A**：零 schema 变更。ADR-0027 分叉说明、`AGENTS.md` 事实纠偏、glossary 标失效、`StatJob.jobKind` 消歧、`MEDIA_KINDS` + 断言、`video:` 前缀往返契约测试 | 无（可立即开工） |
| `09-19-naming-batch-b-schema-rename` | **批次 B**：schema 标识符改名 + 幂等迁移 + 双名兜底 + 命名契约测试 + 行为回归 | **批次 A 合入并验完** |

拆两批的理由：两者**回滚方式完全不同**（A = `git revert`；B = 反向 RENAME 或重建库）。混在一起会让「视频功能没坏」这个验收条件说不清。

## 已知限制

- K1 `subtitle_source` / `song_subtitles` 改名后仍是**只写不读**表；本任务只保证它不会被误删，不给它读路径。
- K2 双名兜底是**有期限的过渡态**，需留下「下次索引后删除」的待办。
- K3 批次 B 完成后，回滚不再是 `git revert`。
- K4 `packages/dictionary` 的 `dictionaries.sqlite` 不在本规范适用范围内。
- K5 `D:\temp` 第 08 集 `.ass` 与 `[v2].mp4` 基名不同 → 天然不配对；video 计数是 **11 不是 12**，不是回归。
- K6 video `duration_sec` 基线大多为 0（仅实测播放过的那一集经 `PUT /api/song-duration` 回写为 1480.085）；`backfillDurations` 不过滤 `media_kind`，会拿视频文件喂 `music-metadata` —— 既有行为，不修。

## 不在范围（Out）

1. 收敛既有命名债（`line_token_cache` 词根、`updated_at` 单位、`dictionaries.enabled`、`dictionary_*` 风格）。
2. 给 `subtitle_source` / `song_subtitles` 加读路径（设置页展示落选字幕）。
3. 引入 `user_version` 迁移 runner。
4. 改 HTTP 路由与 `utils/audioUrl.ts`。
5. `packages/lyric-parser` 包名改名（ADR-0029 已登记「名不副实」）。
6. 重建索引库、重扫视频目录（验证走查除外）。
7. 碰 `packages/jp-nlp`、改 `LINE_TOKEN_KEY_PREFIX`。
8. 视频进曲库列表 / 歌单 / 最近播放，按视频文件名搜索（0.29.0 的既有 Out）。

## Acceptance Criteria

- [ ] A1 ADR-0030 存在，且 9 条规范 + 目标名总表 + 迁移设计 + 被否决方案齐备。
- [ ] A2 批次 A 门禁全绿，且对 `D:\temp` 走查视频路径**无行为变化**。
- [ ] A3 批次 B 的 M1–M5 全过：老库迁移后列名收敛、行数不变（`song_state` 1367 / `song_lyrics` 77975 / `song_subtitles` 11）、幂等、反向可重入、**未触发重建**。
- [ ] A4 迁移后视频走查与音频回归全部与基线一致；grep 断言 0 命中（白名单除外）。
- [ ] A5 `change-log/0.30.0.md` 的「升级注意」写明回滚方式。

## Notes

- 执行细节见 `outputs/video-naming-refactor-plan-2026-09-19.md`；规范与目标名见 `docs/adr/0030-index-schema-naming-conventions.md`。
- 审计证据见 `outputs/video-naming-debt-audit-2026-09-19.md`（10 条债 + 6 个咬人场景）。
