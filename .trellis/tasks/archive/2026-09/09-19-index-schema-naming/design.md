# 共享设计：索引库 schema 命名规范与视频对象命名收敛（父任务）

> 本文件是**跨子任务的共享设计源**。规范正文在 `docs/adr/0030-index-schema-naming-conventions.md`，此处不复述，
> 只写「边界 + 子任务间冻结契约 + 迁移与回滚形状 + 验证策略 + 切分依据」。

## 1. 边界

### 1.1 本次改什么

- 索引库（`data/okashi.sqlite`）里**视频相关对象**的标识符：`song_state` 四列 + `subtitle_source` 表与其中两列。
- 与这些标识符同名的 TS 属性、类型、函数。
- 索引库 schema 命名规范（新文档，只约束未来）。
- 三处事实性文档错误（SQLite 改名能力、`glossary` 失效条目、ADR-0027 的失效方向条目）。

### 1.2 本次不改什么

| 不改 | 理由 |
| --- | --- |
| `resolveAudioPath` / `resolveVideoPath` / `/api/audio-*` / `utils/audioUrl.ts` | 复核后确认它们对视频条目不会返回行，**名字是准确的**；改名会引入新的不精确 |
| `VIDEO_SONG_ID_PREFIX` / `isVideoSongId` / `stripMediaPrefix` | 前缀是 video 专有的，audio 侧没有对称前缀 → 不存在「缺对称常量」；`stripMediaPrefix` 用泛称是有意为之（对任意 songId 都安全）。只补一条注释说明不对称是故意的 |
| `file_size_bytes` | 存的是「该条目媒体文件的大小」，对两类条目都成立 |
| `song_lyrics` / `lyric_tokens` / `line_token_cache` 表名与 `lyric_id` | 既有命名债，登记不改（N1/N2 的反例） |
| `updated_at` / `dictionaries.enabled` / `dictionary_*` | 同上；且属 ADR-0017/0018 冻结口径区 |
| `packages/lyric-parser` 包名 | ADR-0029 已登记「名不副实」，改名会打断 dist 解析链与 lockfile |
| `media_kind` 的 DB CHECK 约束 | 已存在的表加表级 CHECK 需整表重建；新库单独加会造成「升级库 / 新装库」约束能力分叉 |

## 2. 决策记录

8 项决策见父 `prd.md` §已确认决策，规范与理由的权威落点是 `ADR-0030`。
本文件只补充 **ADR 未覆盖的工程形状**：

### 2.1 为什么迁移要挂两处（ADR-0027 未记录的隐藏成本）

`ensureSchema()` 只在 indexer 侧调用：

```
packages/indexer/src/index.ts:253 / 390 / 524 / 1011
```

而读路径（`fileResolver` / `videoResolver` / `songLibraryService`）是**纯只读**的，**可能先于任何一次索引运行**。
若迁移只挂 `ensureSchema`，则「新代码 + 未迁移的旧库」会直接查询不存在的列名 —— 表现为打开应用就查不到歌，且无解释。

因此迁移落在两处 + 一层兜底（形状见 §3.3）。

### 2.2 为什么不做「视图别名」式半修

只改 SQL 侧（建 `CREATE VIEW` 暴露中性列名）会留下 `resolveLyricsPath` 这类继续说谎的函数名。
两套名字并存后，`grep lrcPath` 会同时命中和不命中 —— **半修比没修更难排查**。

## 3. 数据模型与迁移

### 3.1 目标名（冻结，子任务不得改形状）

| 现名 | 目标名 |
| --- | --- |
| `song_state.lrc_path` / `audio_path` | `text_path` / `media_path` |
| `song_state.lrc_mtime_ms` / `audio_mtime_ms` | `text_mtime_ms` / `media_mtime_ms` |
| `subtitle_source` | `song_subtitles` |
| `subtitle_source.video_song_id` / `.path` | `song_subtitles.song_id` / `.subtitle_path` |
| TS `lrcPath` / `audioPath` / `lrcMtimeMs` / `audioMtimeMs` | `textPath` / `mediaPath` / `textMtimeMs` / `mediaMtimeMs` |
| TS `resolveLyricsPath` | `resolveTextPath` |
| TS `SubtitleSourceRecord` / `ScanOutcome.subtitleSources` | `SubtitleFileRecord` / `subtitleFiles` |
| TS `StatJob.kind` | `StatJob.jobKind` |

`subtitle_source` 的 `format` / `lang_suffix` / `is_primary` / `mtime_ms` / `size_bytes` 与复合主键**均不变**。

### 3.2 迁移语句形状（幂等探测，双向可重入）

```sql
-- 对每一对 (old, new)：
--   if (has(old) && !has(new)) ALTER TABLE <t> RENAME COLUMN <old> TO <new>;
-- 表改名：
--   if (hasTable('subtitle_source') && !hasTable('song_subtitles')) ALTER TABLE subtitle_source RENAME TO song_subtitles;
```

`has()` 用 `PRAGMA table_info(<t>)`，与既有 `file_size_bytes` / `modified_at_ms` / `duration_sec` / `media_kind` 四处迁移同形。

**关键点**：表改名必须在列改名**之前**做，否则对 `subtitle_source` 的列改名会打在一个随后被改名的表上（顺序固定，写进 implement.md）。

### 3.3 三层落点

| 层 | 落点 | 作用 |
| --- | --- | --- |
| ① 读路径自愈 | `apps/desktop/src/main/services/songLibraryService.ts` 的 `ensureSongMetadataColumns` | **打开即迁移**，用户无需重建。该函数已在读路径 `new Database(path)` 读写并 `ADD COLUMN`，先例已存在 |
| ② 写路径权威 | `packages/indexer/src/index.ts` 的 `ensureSchema()` | 任何一次 rebuild / index 之后 schema 必定收敛 |
| ③ 只读兜底 | `fileResolver.hasColumn` / `videoResolver.hasColumn` 的「新名优先 → 旧名兜底」 | 迁移失败 / 库只读时的第二道防线 |

收敛矩阵：

| 库状态 | 代码 | 行为 |
| --- | --- | --- |
| 旧名 | 新代码首次打开 | ① 触发 RENAME → 收敛；即使 ① 失败，③ 走旧名 |
| 新名 | 新代码 | ① 探测到新名不动；③ 走新名 |
| 任意 | 旧代码（回滚后） | 需反向 RENAME 或重建库（§5） |

⚠️ ③ 是**有期限的过渡态**：下一次任意索引运行后库必定收敛到新名，届时兜底分支应删除。必须留下待办，否则它会变成 `docs/glossary.md` 里说的「考古层」。

## 4. 跨子任务冻结契约

### 4.1 批次 A 必须交付、批次 B 直接消费

| 契约 | 形状 | 消费方 |
| --- | --- | --- |
| `MEDIA_KINDS` | `@okashi/core` 导出的显式枚举集合（`MediaKind` 的唯一真源） | B 的迁移与断言 |
| 枚举运行时断言 | 从 DB 读出 `media_kind` 后过断言；非法值按 `'audio'` 兜底并告警一次（不静默、不抛错） | B 改列名后仍须走同一断言 |
| `StatJob.jobKind` | 已改名完成 | B 不得回退或再次改名 |
| `video:` 前缀往返契约测试 | 前缀拼接 → 剥离 → 原值 | B 不得改动前缀行为（`video:` 前缀**不因列改名而变**） |
| 命名契约测试文件位置 | 与 §4.2 的列名清单测试同族、同模式 | B 在同一位置扩展 |

### 4.2 批次 B 必须交付

| 契约 | 形状 |
| --- | --- |
| 列名清单断言 | `song_state` 与 `song_subtitles` 的列名集合与 §3.1 完全一致 |
| 迁移幂等断言 | 同一库连续打开两次不报错、列名不变、行数不变 |
| 反向可重入断言 | 手工 RENAME 回旧名后，新代码仍能读到数据（兜底生效） |

### 4.3 构建顺序契约

- 改 `packages/core` 导出后**必须先 `pnpm build`**：包间运行时解析走 `dist`。
- 改 `main/**` 或 IPC 后**必须重启 dev**。
- 改 `core` 导出的 HMR 承不住 → 先 `location.reload()`。

## 5. 兼容性与回滚

| 批次 | 回滚方式 |
| --- | --- |
| A | `git revert` 即可（不碰 DB） |
| B | **不能只 `git revert`** —— 库已改名，旧代码读不到。两条退路：① 反向 RENAME（迁移双向可重入）；② 重建索引库（走桌面端「保存并重建」，代价 = 耗时 + `duration_sec` 回填丢失） |

必须写进 `change-log/0.30.0.md` 的「升级注意」，否则用户回滚时会遇到「打开就查不到歌」且无解释。

## 6. 验证策略

### 6.1 门禁（每批次收尾）

```bash
pnpm build                                     # 包间解析走 dist，改 core 导出后必须
pnpm typecheck
pnpm --filter @okashi/desktop build            # 唯一能编译 .vue 的门禁
node node_modules/tsx/dist/cli.mjs --test "packages/**/tests/*.test.ts"
```

⚠️ `.vue` 类型不被任何门禁覆盖 → 改了 `.vue` 后**唯一可信验收是实机走一遍该路径**。

### 6.2 基线（2026-09-19 实测 `data/okashi.sqlite`）

| 指标 | 基线 |
| --- | --- |
| `song_state` | 1367（audio 1356 / video 11） |
| `song_lyrics` | 77975（audio 74405 / video 3570） |
| `subtitle_source` | 11 行，全 `is_primary=1` / `format='ass'` |
| video `duration_sec` | 10 条 0，1 条 1480.085 |

⚠️ 两条**不是回归**的基线事实：① `D:\temp` 第 08 集 `.ass` 与 `[v2].mp4` 基名不同 → 天然不配对（video = 11 不是 12）；② video `duration_sec` 大多为 0 是既有现状（`backfillDurations` 不过滤 `media_kind`）。

### 6.3 迁移验收 M1–M5

见父 `prd.md` R6.2 与 `implement.md` §阶段 4。

### 6.4 操作纪律

⚠️ 验证**不要**用 CLI 裸跑 `pnpm dev:cli -- rebuild` / `index`：它们不读 `data/settings.json`，会**清空索引**。重建走桌面端「保存并重建」。

## 7. 子任务切分依据

| 维度 | 批次 A | 批次 B |
| --- | --- | --- |
| 是否碰 DB | 否 | 是（表与列改名） |
| 可观察行为 | 不可能变 | 可能变（漏改 → 静默零命中） |
| 回滚 | `git revert` | 反向 RENAME 或重建 |
| 前置 | 无 | A 合入并验完 |
| 价值 | 立规范 + 纠事实 + 补断言（B 的安全网） | 消除列名谎言 |

切分点在「**是否产生不可 `git revert` 的状态**」。这条线让「视频功能没坏」的验收可以分两次、各自说清。
