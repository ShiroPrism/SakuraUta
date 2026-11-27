# ADR-0030: 索引库 schema 命名规范与视频对象命名收敛

- **状态**：accepted（2026-09-19）
- **相关**：ADR-0027（媒体模型泛化 —— **本 ADR 推翻其 §3 的取舍与「后续重构方向」条目**）、ADR-0016（两阶段扫描 / 删除豁免）、ADR-0018（曲库版本）、ADR-0029（字幕入库口径）
- **输入**：`docs/video-naming-debt-audit-2026-09-19.md`（命名技术债审计）、`docs/video-naming-refactor-plan-2026-09-19.md`（执行计划）

> **修订注记（2026-11-27）**：在零历史兼容基线（ADR-0050「尚未发布无存量外部用户」）下，0.85.0 已移除 `packages/core/src/schema-migration.ts`、`migrateIndexSchemaIdentifiers` 及读侧 `PRAGMA table_info` / `hasColumn` 兜底；全部现行表结构与列（含 `song_state.meta_*`）由 `@okashi/indexer` DDL 一步建表。本 ADR 确立的命名规范与中性词根依然有效。

## 背景

0.29.0 交付了「视频 + 外挂字幕」支持（ADR-0027/0028/0029），功能实测正常，但它同时做了一笔**刻意的命名透支**：

- `song_state.lrc_path` 对视频条目存的是**字幕**路径、`audio_path` 存的是**视频**路径；
- 新增的 `subtitle_source` 表游离于既有 `song_` / `lyric_` / `line_` 词根族之外，且带全仓唯一的 `video_` 前缀列名 `video_song_id`。

命名审计在这批改动里定位出 10 处命名债（P0×3 / P1×5 / P2×2），并发现透支被「合理化」的依据是一个**事实性错误**：

> 归档 `09-18-subtitle-video-support/implement.md:118` 与 0.29.0 的 change-log 记录「SQLite 不支持 drop column，需容忍」；ADR-0027 §3 据此判断「重命名 + 迁移的成本明显高于收益」，并写下「后续重构方向」。
>
> **实测（本机）**：SQLite **3.53.4**（better-sqlite3 13.0.2）。
> - `ALTER TABLE … RENAME COLUMN`（3.25+）**保留数据、自动改写依赖的索引与视图**；
> - `ALTER TABLE … RENAME TO`（3.1+）同上；
> - `ALTER TABLE … DROP COLUMN`（3.35+）亦可。
>
> 即：列改名的成本不是「重建 + 迁移脚本」，而是**一段与既有 `PRAGMA table_info` 探测同形的幂等 RENAME**。

ADR-0027 §3 的取舍前提因此不成立。本 ADR 推翻它，并顺手把「schema 命名」这件一直没有权威依据的事立成规范 —— 因为审计显示，正因为没有规范，`subtitle_source` 一张新表就同时引入了三种既有风格漂移（布尔列、时间列、主键风格）。

**审计另外发现一处 ADR-0027 未记录的真实成本**（见 §3）：schema 迁移只在 indexer 侧发生，而读路径是只读的，可能先于任何一次索引运行。

## 决策

### 1. 索引库命名规范（本次立规，适用 `data/okashi.sqlite`）

规范的作用是**消除未来新建表/列时的自由裁量**，不是重写历史。九条：

| # | 规则 | 依据 / 既有反例 |
| --- | --- | --- |
| N1 | 表名 = `<主体>_<内容>`，主体优先取 `song`；主库表一律进 `song_` / `lyric_` 族 | `song_lyrics`、`song_state`；反例 `subtitle_source`（本次改掉）、`line_token_cache`（登记为债，见 §6） |
| N2 | 表名用**复数**；例外：一主体一行的状态表与缓存表用单数、`*_meta` 附属表用单数 | 复数：`song_lyrics` / `lyric_tokens`；单数：`song_state` / `line_token_cache` / `dictionary_term_meta`。**这条是对既有的追认**，目的是给新表一个可判定的落点 |
| N3 | 列名 snake_case；指向 `songId` 的外键一律叫 `song_id`，不加限定前缀 | 反例 `subtitle_source.video_song_id`（本次改掉） |
| N4 | 文件系统路径列一律 `<对象>_path`，不用裸 `path`；同一对象在全库用同一个列名 | 反例 `subtitle_source.path`（本次改掉为 `subtitle_path`） |
| N5 | mtime 列一律 `<对象>_mtime_ms`，对象前缀与其路径列一致 | `text_path` ↔ `text_mtime_ms`（本次建立） |
| N6 | 布尔列一律带 `is_` / `has_` 前缀，不用裸形容词 | 反例 `dictionaries.enabled`（登记为债） |
| N7 | 时间戳列名必须带单位（`*_ms`） | 反例 `song_state.updated_at`（**实际存毫秒**）、`dictionaries.imported_at`（TEXT），登记为债 |
| N8 | 枚举列 = 应用层枚举 + TS 显式枚举导出 + 运行时断言，**不加 DB CHECK**（理由见 §4） | `media_kind` |
| N9 | 代理主键 `id` 只在行需要被独立引用时使用；纯派生表 / 诊断表用自然复合主键 | `lyric_tokens`、`song_subtitles` 用复合主键 |

`packages/dictionary` 的 `dictionaries.sqlite` 是独立库，本规范暂不适用（其内部命名另需一次审计）。

### 2. 视频相关对象的最终名

| 现名 | 目标名 | 类型 | 为什么 |
| --- | --- | --- | --- |
| `song_state.lrc_path` | `song_state.text_path` | 列 | 对视频条目存的是字幕；`text` 同时覆盖 lrc 与字幕，不预设格式 |
| `song_state.audio_path` | `song_state.media_path` | 列 | 对视频条目存的是视频文件；`media` 是正确的上位词 |
| `song_state.lrc_mtime_ms` | `song_state.text_mtime_ms` | 列 | N5：与 `text_path` 同前缀 |
| `song_state.audio_mtime_ms` | `song_state.media_mtime_ms` | 列 | N5：与 `media_path` 同前缀 |
| `subtitle_source` | `song_subtitles` | 表 | N1 + N2：主体是「歌（视频条目）」，内容是「它的全部字幕文件」，与 `song_lyrics` 同族同数 |
| `subtitle_source.video_song_id` | `song_subtitles.song_id` | 列 | N3；值仍带 `video:` 前缀（前缀是 **songId 命名空间**，不是列名的一部分） |
| `subtitle_source.path` | `song_subtitles.subtitle_path` | 列 | N4；与 `song_state.text_path` 的区别是：前者是**全部**字幕源，后者是**首选**那一份 |
| `fileResolver.resolveLyricsPath` | `fileResolver.resolveTextPath` | 函数 | 与 `text_path` 列同词；该函数对视频条目返回的确实是字幕 |
| `SubtitleSourceRecord` | `SubtitleFileRecord` | 类型 | 与 `CONTEXT.md` 的领域词「字幕文件（Subtitle File）」对齐 |
| `ScanOutcome.subtitleSources` | `ScanOutcome.subtitleFiles` | 字段 | 同上 |
| `StatJob.kind` | `StatJob.jobKind` | 字段 | §5：消 `kind` 一词两义 |

**明确不改**（改名会引入新的不精确，或不在本次范围）：

- `fileResolver.resolveAudioPath` —— 审计初稿把它列为「说谎的函数」，**复核后推翻**：它的查询带 `media_kind <> 'video'`，对视频条目根本不会返回行，名字是准确的。改名后它读 `media_path` 列并仍只服务音频条目 —— 函数可以比它读的列更具体，且与 `resolveVideoPath` 构成对称对。
- HTTP 路由 `/api/audio-path` `/api/audio-file`、`utils/audioUrl.ts` —— 同上，只服务音频条目，名字是准确的。且这批路由全是 kebab-case，无命名债。
- `VIDEO_SONG_ID_PREFIX` / `isVideoSongId` / `stripMediaPrefix` —— 前缀是 video 专有的，`audio` 侧没有对称前缀，因此不存在「对称常量」；`stripMediaPrefix` 用 `media` 泛称是**有意为之**（它对任意 songId 都安全）。本次只补一条 TS 文档注释说明这个不对称是故意的。
- `song_state.file_size_bytes` —— 它存的是「该条目媒体文件的大小」，对两类条目都成立，没说谎。
- `song_lyrics` / `lyric_tokens` / `line_token_cache` 的表名与 `lyric_id` 外键 —— N1/N2 的既有反例，登记为债（§6）。

### 3. 迁移 = 探测式幂等 RENAME，**不重建索引库**

`RENAME COLUMN` / `RENAME TO` 保留数据。迁移写成与既有 `PRAGMA table_info` → `ALTER TABLE` 同形的幂等探测，且**双向可重入**（老库有新名不动、新库直接建成新名、旧名存在则改名）：

```sql
-- 伪代码：对每一对 (old, new)
if (!has(new) && has(old)) db.exec(`ALTER TABLE song_state RENAME COLUMN ${old} TO ${new};`);
```

**关键约束（ADR-0027 未记录的成本）**：`ensureSchema()` 只在 indexer 侧调用（`packages/indexer/src/index.ts:253/390/524/1011`），而读路径（`fileResolver` / `videoResolver` / `songLibraryService`）是纯只读的、**可能先于任何一次索引运行**。若迁移只挂在 indexer 上，则「新代码 + 未迁移的旧库」会直接查询不存在的列名。

因此迁移同时落在两处：

1. **读路径自愈点**：`apps/desktop/src/main/services/songLibraryService.ts` 的 `ensureSongMetadataColumns`（它在读路径上 `new Database(path)` 读写并 `ADD COLUMN`，**先例已存在**）。把 RENAME 放在同一处 → 「打开即迁移」，用户无需重建。
2. **写路径权威点**：`packages/indexer/src/index.ts` 的 `ensureSchema()` 照旧，保证任何一次 rebuild / index 之后 schema 一定收敛。

另加**双名兜底**：只读探针（`fileResolver.hasColumn` / `videoResolver.hasColumn`）在读取 `song_state` 的路径/mtime 列时，按「新名优先 → 旧名兜底」解析，作为「迁移失败 / 库只读」时的第二道防线。窗口的收敛点是**下一次任意一次索引运行**。（ⓘ 0.37.1 收网：兜底探针 `resolveIndexColumn` 已删除 —— C2 之后库句柄必经 `indexDb` 收敛才可拿到（迁移失败时打开即报错，不再有「降级可读」路径），兜底在结构上不可达；同批把「读路径自愈点」的现状更正为上文的 `services/indexDb.ts`（ADR-0038 决策 2），`migrateIndexSchemaIdentifiers` 与顺序硬约束不变。见 `change-log/0.37.1.md`。）

#### 3.1 改名清单的实现位置：`@okashi/core`，单点实现

实施时发现上述「两处」若各写一份改名清单，就有了**两份会漂移的改名表** —— 而消除这类漂移正是本 ADR 的目的。desktop 又刻意不依赖 `@okashi/indexer`（那会把 `jp-nlp` / lindera 原生绑定与 `music-metadata` 一起打进 main 进程）。

因此清单与迁移器落在 **`packages/core/src/schema-migration.ts`**（`migrateIndexSchemaIdentifiers()` + `resolveIndexColumn()`），由 indexer 与 desktop 共用：
- `core` 无运行时依赖、已是 desktop 依赖；
- 它本来就持有 `MEDIA_KINDS`（`media_kind` 列的值域契约），把「列该叫什么」放在同一处属同一类归属；
- 迁移器只依赖**结构化类型** `SchemaMigrationDb`（`prepare().all()` + `exec()`），因此 `core` 不引入 `better-sqlite3` 依赖。

⚠️ 与之配套的**顺序硬约束**（写进函数文档与调用点注释）：迁移必须在**任何 `CREATE TABLE IF NOT EXISTS` 之前**执行。否则 `CREATE TABLE IF NOT EXISTS song_subtitles` 会先建出一张空的新表，使 `RENAME TO` 因「现名已存在」被跳过，旧数据被留在没人读的表里。

### 4. 不在 DB 层加枚举 CHECK 约束

`media_kind` 保持裸 `TEXT NOT NULL DEFAULT 'audio'`。

给**已存在**的表加表级 CHECK 需要整表重建（`ADD COLUMN` 加不了表级约束）；只在新库的 `CREATE TABLE` 里加 CHECK 会让「升级库」与「新装库」的约束能力分叉 —— 那种分叉比「约束缺失」更难排查。替代方案是 TS 层的两件事：

1. `@okashi/core` 从 `MediaKind` 派生并导出**显式枚举集合**（`MEDIA_KINDS`），作为唯一真源；
2. 从 DB 读出的 `media_kind` 过一道**运行时断言**（非法值不静默降级为 `'audio'`，而是按 `'audio'` 兜底并记录一次告警）。

### 5. `kind` 消歧：`StatJob.kind` → `StatJob.jobKind`

`packages/indexer/src/scanner.ts` 的 `StatJob.kind = 'lrc' | 'subtitle' | 'audio' | 'video'` 表示「stat 任务的种类」，与 `MediaKind` 的「媒体种类」是两个概念，却共用 `kind` 一词。后果是改 `MediaKind` 相关逻辑时 `grep kind` 会同时命中扫描任务分支。本次改名消歧。纯 TS 标识符改动，无 schema 影响。

### 6. 既有命名债：**登记不改**

N1/N2/N6/N7 的既有反例（`line_token_cache` 的第三套词根、`updated_at` 单位不明、`dictionaries.enabled` 裸形容词、`dictionary_*` 风格）本次**一律不动**。

理由：它们的改动面与「视频命名收敛」无关，且部分位于 ADR-0017 / ADR-0018 的冻结口径区。本规范的作用是**冻结未来**，不是追溯历史 —— 追溯会让一次可验证的小改造成全库手术。审计报告已逐条登记，作为后续独立任务的输入。

## 被否决的替代方案

| 方案 | 否决理由 |
| --- | --- |
| 保持 `lrc_path` / `audio_path` 重载不变，只加注释（ADR-0027 §3 的原决策） | 注释不参与编译；审计已确认测试把谎言写成了断言。而推翻它的前提（改名要重建）是事实错误 |
| 用 SQL 视图暴露中性别名，列名不动 | 只解决 SQL 侧；`resolveLyricsPath` 之类的函数名继续说谎，两套名字并存后 `grep` 会同时命中和不命中 —— 半修比没修更糟 |
| 改造名为自描述长名（如 `lyrics_or_subtitle_path`） | 列名编码的是「值是什么」，不是「它可能是什么」。`text` / `media` 已是正确的上位词 |
| 一次性收敛全库命名（含 `line_token_cache`、`updated_at`） | 改动面与收益不成比例，且侵入 ADR-0017/0018 的冻结区 |
| 用 `RENAME` 之外的手段：导出重建整库 | 派生数据本可重建，但会清空 `duration_sec`（indexer 既有行为）、耗时随曲库规模增长，且与「不影响现有视频功能」的验收条件直接冲突 |
| 给 `media_kind` 加 DB CHECK（新库加、老库不加） | 升级库与新装库的约束能力分叉，比约束缺失更难排查（见 §4） |
| 把 `subtitle_source` 直接删掉（它只写不读） | 它是**唯一**记录「落选字幕」的地方（换字幕诊断的唯一入口）。审计把它列为 P2 债务的形态是「有被误删的风险」，不是「无用」 |
| 把 `StatJob.kind` 与 `MediaKind` 合并成一个类型 | 两者取值域重合是巧合：前者是扫描阶段的文件分类（含 `.lrc` 与字幕的区分），后者是入库后的媒体身份。合并会把扫描期概念泄漏进领域模型 |

## 后果

- **正面**
  - `song_state` 的列名不再对视频条目说谎；「一条读取链两端名字对不上」的问题消失。
  - 新增 `subtitle_source` 查询（例如设置页展示落选字幕）不再需要记住「列叫 `video_song_id` 且值带前缀」。
  - 索引库有了命名规范，`subtitle_source` 那种「一张新表引入三种风格漂移」不再发生。
  - **纠正了一个会持续误导后人的事实**：「SQLite 改名要重建」被证伪并写入 `AGENTS.md`。下一个 agent 不会再据此把可做的收敛判为「成本高于收益」。
  - 迁移不需要重建：用户升级后直接可用，`duration_sec` 等回填数据保留。

- **负面 / 代价**
  - 一次性触碰 ~160 处标识符（列名 38 + TS 属性 77 + mtime 14 + mtime 属性 14 + 解析函数 4 + 表/类型/字段 31）。这是**机械但量大**的改动，靠命名契约测试与 grep 断言兜底。
  - 引入了「双名兜底」这一过渡态代码（新名优先 → 旧名兜底）。它是**有期限的**：下一次索引运行后库必定收敛到新名，届时兜底分支可删。**必须留一条待办**，否则它会变成新的考古层。
  - **回滚不再是 `git revert`**：库已被改名，旧代码读不到。回滚必须反向 RENAME（迁移是双向可重入的）或重建索引库。README / change-log 需写明。
  - `ADR-0027` §3 与「后续重构方向」条目失效 —— 已在同文件加分叉说明指向本 ADR，保留原文以便追溯当时的取舍。
  - `song_subtitles` 仍是只写不读；本 ADR 只保证它**不会被误删**（名字进了 `song_` 族、有规范席位），不给它读路径。

- **对文档分工的影响**：「领域词 ↔ 代码标识」的映射由**本 ADR §2 承担**，不写进 `CONTEXT.md` ——
  `CONTEXT.md` 是纯词汇表（不含实现细节），塞代码标识即违反其定位。`CONTEXT.md` 只需保证措辞不与代码冲突。

