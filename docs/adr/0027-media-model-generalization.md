# ADR-0027: 媒体模型泛化——`songId` 命名空间 + `mediaKind` 判别列

- **状态**：accepted（2026-09-18）
- **相关**：ADR-0016（两阶段扫描）、ADR-0017（歌词文字判定）、ADR-0018（曲库版本）、ADR-0024（播放队列）、`09-18-subtitle-video-support` 及其三个子任务

> ⚠️ **分叉说明（2026-09-19 追加，未删改原文）**
>
> 本 ADR 的 **§3（接受 `lrc_path` / `audio_path` 的列名语义重载）** 与 **§后果 · 后续重构方向** 条目
> 已被 **ADR-0030** 取代，原因是它们据以成立的前提是**事实错误**：
>
> 本 ADR §3 判断「重命名 + 迁移的成本明显高于收益」，依据是当时记录的「SQLite 不支持 drop column，需容忍」。
> 实测（SQLite 3.53.4 / better-sqlite3 13.0.2）：`ALTER TABLE … RENAME COLUMN`（3.25+）**保留数据、
> 自动改写依赖的索引与视图**；`RENAME TO`（3.1+）与 `DROP COLUMN`（3.35+）同样可用。改名成本因此
> = 一段与既有 `PRAGMA table_info` 探测同形的幂等 RENAME，**不需要重建索引库**。
>
> 另有一项本 ADR 未记录的真实成本，由 ADR-0030 §3 补齐：`ensureSchema()` 只在 indexer 侧调用，
> 而读路径是纯只读的、可能先于任何一次索引运行 —— 迁移必须同时挂到读路径自愈点。
>
> 原文按 ADR 惯例保留，供追溯当时的取舍语境。**当前有效的决策以 ADR-0030 为准。**
>
> 另：本 ADR 决策 4 提到的诊断表 `subtitle_source` 已在 0.30.0 改名为 **`song_subtitles`**
> （列 `video_song_id` / `path` → `song_id` / `subtitle_path`），理由见 ADR-0030 §2。
> 下文出现的 `subtitle_source` 一律指该表。

## 背景

到 0.28.x 为止，曲库的领域模型是**单一媒体形态**：一个条目 = 一个音频文件 + 一份 `.lrc`。这一点被写死在四处：

1. `packages/indexer/src/scanner.ts` 的配对产物是 `{ songId, lrcPath, audioPath }` 两槽封闭结构；
2. `song_state` 表的 `lrc_path` / `audio_path` 是 **NOT NULL** 的两列；
3. `scanner.ts:313` 的歌词扩展名判定是 `ext !== '.lrc'`（精确比较）；
4. `SearchHit` / `GroupedSearchResult` 只有 `songId`，没有任何「文本来源类型」字段。

`docs/glossary.md:122` 早已把「媒体 kind 维度缺失」登记为后续阶段的前置债务。

现在要支持「视频 + 外挂字幕（ASS/SRT）」，必须回答两个问题：**视频条目的身份怎么表达**、**它的文本存在哪里**。

## 决策

### 1. 身份 = `songId` + `mediaKind` 两维，视频条目的 `songId` 带 `video:` 前缀

- `mediaKind ∈ {'audio', 'video'}`，在 `@okashi/core` 定义，是全仓唯一来源。
- 视频条目的 `songId` = `'video:' + <视频文件相对视频根目录的路径、去扩展名、正斜杠>`。**以视频文件为基准**，不是字幕文件 —— 换一份字幕不应该换身份。
- 前缀的第二个作用：三个以 `songId` 为键的既有派生缓存（歌词行、歌词元信息、搜索上下文的行缓存）不用改键就天然不会命中视频条目。否则「视频条目与音频条目恰好同路径」时会发生静默串味（读到对方的歌词）。

### 2. 文本存储：复用 `song_lyrics` / `lyric_tokens`，只加一列判别

- 不给视频另建 `video_subtitles` 表。理由：搜索、分词、词频、命中分组、命中渲染这一整条链都建在 `song_lyrics` + `lyric_tokens` 上，而字幕行与歌词行在**入库后**是同一种东西（时间戳 + 文本 + token）。另建表等于把整条链复制一份。
- 迁移：`song_lyrics` 与 `song_state` 各加 `media_kind TEXT NOT NULL DEFAULT 'audio'`，走的仍是 `ensureSchema()` 里既有的「`PRAGMA table_info` → `ALTER TABLE`」幂等模式（与 `lang` / `file_size_bytes` / `modified_at_ms` / `duration_sec` 四处迁移同形）。旧行靠默认值自动归位，不需要回填脚本。

### 3. **接受** `song_state.lrc_path` / `audio_path` 的列名语义重载

> ⚠️ **本节已被 ADR-0030 §背景推翻**（前提「SQLite 改名要重建」是错的）。原文保留供追溯。

视频条目下：`lrc_path` 存**字幕文件**路径、`audio_path` 存**视频文件**路径，`lrc_mtime_ms` / `audio_mtime_ms` 是它们各自的 mtime，`file_size_bytes` 是视频大小。

这两列已经被四条链路消费：`resolveLyricsPath` / `resolveAudioPath`（`fileResolver.ts:184,203`）、增量变更判定、以及 ADR-0016 的不可用目录删除豁免。**重命名 + 迁移的成本明显高于收益**，而语义重载的代价只是「列名对视频条目而言不精确」。取舍明确写入本 ADR，并在两个列旁加注释，避免后人把它当 bug「修」掉。

### 4. 一份视频可以有多份字幕，但只有一份是「首选」

首选规则按优先级：`.ass` > `.srt`；同格式按 `ja/jp` > `chs/sc/zh` > `cht/tc` > 无语言后缀 > 其他；再按路径字典序。落选者写进新表 `subtitle_source`（纯诊断，不参与任何查询路径），且**不产生任何歌词行**。

**语言后缀的识别与复合形态**（2026-09-21 补，见 `change-log/0.32.3.md`）：

- 字幕基名末尾的点分 token 只要是**语言码的组合**即认定为语言后缀 —— `scjp`（简体+日语，DBD-Raws 式双语外挂）、`tcjp`（繁体+日语）、`jpsc`、`chsjp` 等一律支持，剥掉后与视频基名比较。判定方式是「末位 token 可由原子码**完全切分**」，**不是**枚举具体组合（枚举每遇到一种新发布形态就要打一次补丁，`scjp`/`tcjp` 的漏配 bug 正由此而来）。
- **只剥一层**（不递归）：递归会把 `Show.ja.chs` 吃成 `Show`，把配对判据从「键相等」放宽成「前缀相等」，误配风险随之升高。真·双层后缀（`Show.ja.chs.ass`）不在支持范围。
- 复合码的优先级按**向量**比较（各码 rank 升序后逐元素比、短前缀先于长前缀），完整序为
  `ja/jp` > `scjp` > `tcjp` > `chs/sc/zh` > `cht/tc` > 无后缀 > 其他 —— 与上面的标量序同构。
  压成单一标量会让 `scjp`/`tcjp` 双双落入「其他」档（比无后缀还低），两者同值只能靠路径字典序分胜负，语义是错的。

## 被否决的替代方案

| 方案 | 否决理由 |
| --- | --- |
| 新建 `video_subtitles` 表 + 搜索期 UNION | 搜索/统计/命中/展示四条链都要分叉；命中句身份会变成「表名 + songId + time」，与既有 `songId + time` 不一致 |
| 把 `song_state` 的两列改名为 `text_path` / `media_path` | 触碰 4 条消费链 + 迁移脚本；本期的收益只有「列名精确」 |
| 只靠 `mediaKind` 维度、`songId` 不加前缀 | 以 `songId` 为键的三个既有派生缓存会出现跨媒体类型的串味；要新建「songId + kind」复合键并改动三个 composable |
| 视频条目用一个平行命名空间但改 `songId` 生成函数 | 与第三条等价，但缺少「一眼可辨」的调试价值 |
| 让视频条目走全新的表 + 全新的搜索接口 | 与「一次搜索里音频与视频命中混排」的用户要求直接冲突（U1） |

## 后果

- **正面**：搜索、分词、词频、五十音、命中渲染、分词面板**全部免费**支持视频条目；改动面收在「扫描 / 配对 / 入库 / 一列判别」里。
- **负面**：① `song_state` 的列名对视频条目说谎（已用注释与 ADR 固定）；② `subtitle_source` 是一张只写不读的表（目前只有诊断价值）；③ 视频条目的 `songId` 在展示层必须先剥前缀再解析 `artist - title`，这是一条**必须记得**的调用约定（`parseSongIdFallback` / `renderer/utils/songId.ts` 两处）。
- **后续重构方向**（不在本次范围）：把 `lrc_path` / `audio_path` 改名为中性的 `text_path` / `media_path`，并让 `mediaKind` 成为显式的枚举列约束（当前是 TEXT + 应用层校验）。
  → **已由 ADR-0030 承接**：改名目标名与迁移设计见 ADR-0030 §2/§3；枚举约束改为「TS 显式枚举导出 + 运行时断言」而非 DB `CHECK`（ADR-0030 §4）。
