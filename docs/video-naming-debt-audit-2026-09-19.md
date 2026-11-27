# 视频/字幕功能的命名技术债审计

> **历史结案横幅（2026-11-27）**：本审计指出的 10 项命名债已依 ADR-0030 全部重构兑现，且 0.85.0 已按零历史兼容基线移除早期重命名兼容迁移（现行 DDL 一步到位）。本文仅作历史背景存档。

> 范围：0.29.0（ADR-0027/0028/0029）随「视频 + 外挂字幕」引入的命名债，以及被它放大/暴露的既有命名漂移。
> 结论：**视频功能运行正常，但命名层已有 10 处「读者会误解、改者会踩空」的点**，其中 3 处为 P0。
> 本文只做事实判定与影响分析；修复方案待决策轮拍板后另文。

---

## 一、事实基础（已核验）

| 项 | 值 | 来源 |
| --- | --- | --- |
| SQLite 版本 | **3.53.4**（better-sqlite3 13.0.2） | 本机实测 `select sqlite_version()` |
| 迁移机制 | 无 `user_version` runner；`PRAGMA table_info` 探测 + 幂等 `ALTER TABLE ADD COLUMN` | `packages/indexer/src/index.ts:1238-1260`；`user_version` 全仓 0 命中 |
| schema 定义点 | `ensureSchema()` @ `packages/indexer/src/index.ts:1147` | — |
| `lrc_path`/`audio_path` 字面量 | **38 处** SQL 列名，分布在 4 个文件 | grep（排除 dist） |
| `lrcPath`/`audioPath` 属性 | **77 处** TS 属性，分布在 8 个文件 | grep（排除 dist） |
| schema 知识拷贝数 | **3 份**（indexer DDL / search SQL / ranking 与 indexer 黄金主测试） | `docs/glossary.md`「契约多份拷贝」条目 + `packages/indexer/tests/indexer.test.ts:302-342` |

### 实测：`ALTER TABLE RENAME COLUMN` 可用

```
ALTER TABLE song_state RENAME COLUMN lrc_path TO text_path;
→ {"song_id":"s1","text_path":"a.ass","media_path":"a.mkv","media_kind":"video"}
→ 依赖视图 SQL 自动改写：CREATE VIEW v AS SELECT text_file_path FROM song_state
```

推论：`implement.md:118` 与 change-log 中「SQLite 不支持 drop column，需容忍」「改名要迁移、迁移复杂」的前提**不成立**。
`RENAME COLUMN` 自 SQLite 3.25 支持、`DROP COLUMN` 自 3.35 支持，两者都**保留数据、无需重建索引库**。
既有埋点会误导后人高估改名成本 —— 这是本次最值得优先纠正的事实性错误。

---

## 二、问题清单

### P0-1 列名对视频条目说谎（已固化为事实）

`song_state.lrc_path` 存**字幕**路径、`audio_path` 存**视频**路径。测试已把谎言变成断言：

```
packages/indexer/tests/subtitle-pairing.test.ts:254-259
  state.lrc_path.endsWith('.chs.ass')
  state.audio_path.endsWith('.mkv')
```

注释与 ADR-0027 §3 已记录，但**注释不参与编译**：任何按列名直觉写的新查询都会错。

### P0-2 同一对象并存多个名字

| 同一对象 | 名字 A（列） | 名字 B | 名字 C |
| --- | --- | --- | --- |
| 字幕文件路径 | `song_state.lrc_path` | `subtitle_source.path` | —— |
| 视频文件路径 | `song_state.audio_path` | `videoResolver.resolveVideoPath()` | `mediaHandlers.ts:111 const videoPath` |
| 歌词/字幕文件解析入口 | `fileResolver.resolveLyricsPath()` | `fileResolver.resolveAudioPath()`（含 `media_kind <> 'video'` 排除） | `videoResolver.resolveVideoPath()` |

**列叫 `audio_path`、函数叫 `resolveVideoPath`** —— 同一读取链路两端名字对不上。

### P0-3 「必须记得剥前缀」是唯一防线

`video:` 前缀的判定/剥离只在注释与 ADR-0027:55 里约定，类型层面零强制：

- 定义：`packages/core/src/index.ts:37-53`（`VIDEO_SONG_ID_PREFIX` / `isVideoSongId` / `stripMediaPrefix` / `mediaKindOfSongId`）
- 提醒注释 4 处：`App.vue:846`、`SongHitsCard.vue:138-139`、`usePlaybackQueue.ts:26`、ADR-0027:55
- 生产侧唯一拼接点：`packages/indexer/src/scanner.ts:548`
- 测试硬编码字面量：`packages/search/tests/media-kind.test.ts:53,120`

### P1-4 常量命名不对称

`VIDEO_SONG_ID_PREFIX` / `isVideoSongId` 是 **video 特异**命名，而 `stripMediaPrefix` / `mediaKindOfSongId` 是 **Media 泛称**命名。全仓无 `AUDIO_*` 对称常量。读者无法从命名判断「是否存在 audio 侧的对称逻辑」（答案：不存在，audio 无前缀）。

### P1-5 表名取舍只在「否决表」里留下痕迹

`subtitle_source` 的实际情况：

- 主库唯一 `subtitle_` 前缀表、唯一不属于 `song_` / `lyric_` / `line_` 词根族的表
- 单数（与 `song_state` / `line_token_cache` 同风格，与 `song_lyrics` / `lyric_tokens` 反）
- `source` 一词表意模糊：指「字幕来源文件」还是「字幕素材」？
- 唯一备选名 `video_subtitles` **只出现在 ADR-0027 的「被否决的替代方案」表**（第 46 行），理由是「搜索/统计/命中/展示四条链都要分叉」

后果：未来读者只能读到「否决了 `video_subtitles`」，读不到「为什么 `subtitle_source` 更好、以及它属于哪一族」。

### P1-6 全仓唯一 `video_` 前缀列

`subtitle_source.video_song_id`（`index.ts:1266`）与 `song_state.song_id` 指同一种 id（路径派生的 songId，视频条目带前缀）。同概念两个列名。

### P1-7 既有风格漂移被新表一次性放大

`subtitle_source` 一张表同时新增了 3 种既有漂移：

| 维度 | 既有风格 | `subtitle_source` 选了 |
| --- | --- | --- |
| 布尔列 | `is_primary`（is_） / `enabled`（无前缀） / `meta_has_cover`（has_） | `is_primary` |
| 时间列 | `updated_at`（**实际存毫秒**，单位不显式） / `modified_at_ms`（显式） / `imported_at`（TEXT） | `mtime_ms` |
| 主键 | 自增 `id` / 复合主键 / 业务键 / 文本键 | 复合主键，无代理键 |
| 表名单复数 | 复数：`song_lyrics` `lyric_tokens` `dictionaries`…；单数：`song_state` `line_token_cache` `*_meta` | 单数 |
| 同实体词根 | `song_lyrics` ↔ `lyric_tokens.lyric_id` ↔ `line_token_cache`（三词根指同一「歌词行」） | 第四套词根 `subtitle_` |

### P1-8 枚举无 DB 约束 + `kind` 同词异义

- `media_kind` 是裸 `TEXT NOT NULL DEFAULT 'audio'`（`index.ts:1154` / `:1232`），无 `CHECK`；真源只在 TS（`packages/core/src/index.ts:27`）。DB 可存任意字符串。
- `scanner.ts:598` 的 `StatJob.kind = 'lrc' | 'subtitle' | 'audio' | 'video'` 也叫 `kind`，含义却是「stat 任务种类」。**`kind` 一词在同一仓内承担两种语义** —— 搜索 `kind` 会同时命中外键判定与媒体判定。

### P2-9 `subtitle_source` 只写不读

生产代码 **0 个读取点**（仅 `DELETE`/`INSERT`）；只有测试读（`packages/indexer/tests/subtitle-pairing.test.ts:261-263,318,325`）。
三处文档均已承认：`ADR-0027:55`、`ADR-0029:120`、`change-log/0.29.0.md:66`。

风险不是功能缺陷，而是**它会被当成"没人用的表"清理掉** —— 而它是唯一记录落选字幕的地方（换字幕诊断的唯一入口，不重建不可恢复）。

### P2-10 文档用词与代码无映射，且已有失效陈述

| 位置 | 问题 |
| --- | --- |
| `CONTEXT.md:148` | 词条「媒体类型（**Media Type**）」vs 代码 `MediaKind` / 列 `media_kind` |
| `CONTEXT.md:144` | 词条「媒体条目（Media Item）」在代码中**无对应标识** |
| `CONTEXT.md:152` | 词条「字幕文件（Subtitle File）」vs 代码 `SubtitleSourceRecord`（`scanner.ts:50`） |
| `docs/glossary.md:122` | 「**媒体 kind 维度**缺失…Phase 3 的前置工作」= **已失效**（0.29.0 已实现） |
| `docs/glossary.md` | 与 `CONTEXT.md` 两份「术语表」职责重叠、词汇不一致 |
| 归档 `09-18-subtitle-video-support/design.md` | §2.4 写 `stripSubtitleLanguageSuffix()`，§4.3 与子任务写 `normalizeSubtitleLanguageSuffix()`（落地的是后者）→ 归档契约漂移 |
| `ADR-0029:117` | `packages/lyric-parser` 包名名不副实（现含字幕解析），改名留后续 |

---

## 三、影响分析：会以什么形式咬人

| 场景 | 触发方式 | 后果 | 现有防线 |
| --- | --- | --- | --- |
| **A. 把重载当 bug 修** | 新 agent/贡献者读 `resolveLyricsPath` 返回 `.ass` | 去"修"这个"错误" → 视频字幕无法读取 | ADR-0027 §3 + 列旁注释（非强制） |
| **B. 改名只改一处** | 只改 indexer DDL，漏改 search SQL / 黄金主测试 | **静默零命中**（不报错，结果为空） | 已被迫加过兜底：`search/src/index.ts:108 hasSongLyricsMediaKind()` |
| **C. 新查询 join 错列** | 给 `subtitle_source` 加读路径时按直觉用 `song_id` | 运行时报错或空结果（实际列名 `video_song_id`，值带 `video:` 前缀） | 无 |
| **D. 清理"死表"** | 巡检发现 `subtitle_source` 无读取点 → 删除 | 落选字幕信息永久丢失，不重建不可恢复 | 无（三处文档声明不足以阻止） |
| **E. 改枚举时误伤** | 搜索 `kind` 改 `MediaKind` 相关逻辑 | 误改 `StatJob.kind` 分支 → 扫描性能/正确性退化 | 无 |
| **F. 领域词搜不到代码** | 按 `CONTEXT.md` 的 "Media Type" 检索 | grep 零命中，读者以为功能不存在 | 无 |

---

## 四、待落盘的文档缺口

1. **无 schema 命名规范**：`.trellis/spec/` 下只有 `frontend/` 与 `guides/`，没有任何「表/列命名约定」文档。P1-7 的漂移没有任何权威判定依据。
2. **ADR-0027「后续重构方向」未闭环**：`ADR-0027:56` 写明「`lrc_path`/`audio_path` → `text_path`/`media_path`，并让 `media_kind` 成为显式枚举约束」，但该条既未被实施也未被排期，处于「承诺了但没主」的状态。
3. **`docs/glossary.md` 定位不清**：名为术语表，实为「术语 + 工程审计债登记」（ADR-0011 追加）。至少 1 条已失效。
