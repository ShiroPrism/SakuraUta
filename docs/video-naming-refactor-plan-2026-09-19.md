# 视频/字幕功能的命名债务：修复与重构计划

> **历史结案横幅（2026-11-27）**：本计划对应的命名收敛重构已完成交付（ADR-0030），相关兼容迁移代码亦已在 0.85.0 零历史兼容基线下收口清理。本文仅作历史记录保留。

- **日期**：2026-09-19
- **输入**：`docs/video-naming-debt-audit-2026-09-19.md`（审计）、`docs/adr/0030-index-schema-naming-conventions.md`（规范与决策）
- **前置约束**：视频功能实测已正常，本次改造**不得**改变任何可观察行为；验收基线取自当前 `data/okashi.sqlite`
- **视频验证目录**：`D:\temp`（12 集 `.mp4` + 同名 `.ass`，喵萌奶茶屋 JPSC）

---

## 一、问题清单（摘要，证据见审计报告）

| 级 | 编号 | 问题 | 证据 |
| --- | --- | --- | --- |
| P0 | A-1 | `song_state.lrc_path` 存字幕、`audio_path` 存视频；列名对视频条目说谎 | `packages/indexer/src/index.ts:1236-1240`；`test/subtitle-pairing.test.ts:254-259` 已把谎言写成断言 |
| P0 | A-2 | 同一对象多名并存：列叫 `audio_path`，函数叫 `resolveVideoPath` | `videoResolver.ts:66` vs `index.ts:1225` |
| P0 | A-3 | `video:` 前缀靠「必须记得剥」的注释约定，类型层零强制 | `core/src/index.ts:37-53` + 4 处提醒注释 |
| P1 | A-4 | 常量不对称：`VIDEO_SONG_ID_PREFIX` vs `stripMediaPrefix`，无 `AUDIO_*` | `core/src/index.ts:37-53` |
| P1 | A-5 | `subtitle_source` 是主库唯一 `subtitle_` 词根；备选名 `video_subtitles` 只活在「被否决」表 | `index.ts:1265`；`ADR-0027:46` |
| P1 | A-6 | `subtitle_source.video_song_id` 是全仓唯一 `video_` 前缀列，与 `song_state.song_id` 同概念 | `index.ts:1266` |
| P1 | A-7 | 新表一次性引入三种风格漂移（`is_primary` / `mtime_ms` / 无代理键复合主键） | `index.ts:1269-1273` |
| P1 | A-8 | `media_kind` 裸 TEXT 无约束；`scanner.ts:598` 的 `StatJob.kind` 同词异义 | `index.ts:1154/1232`；`scanner.ts:598` |
| P2 | A-9 | `subtitle_source` 生产代码 0 读取点，有被当死表清理的风险 | 全仓 `FROM subtitle_source` 0 命中 |
| P2 | A-10 | `CONTEXT.md` 的 `Media Type` 搜不到 `MediaKind`；`docs/glossary.md:122` 已失效 | `CONTEXT.md:148`；`glossary.md:122` |

## 二、影响分析（摘要）

| 场景 | 触发方式 | 后果 | 现有防线 |
| --- | --- | --- | --- |
| 把重载当 bug 修 | 读 `resolveLyricsPath` 返回 `.ass` | 改坏 → 视频字幕读不到 | ADR + 注释（非强制） |
| 改名只改一处 | 漏改 search SQL / 黄金主测试 | **静默零命中** | `search/src/index.ts:108` 的 `hasSongLyricsMediaKind()` 兜底就是这种漂移的化石 |
| 新查询 join 错列 | 按直觉用 `song_id` 查 `subtitle_source` | 空结果或报错 | 无 |
| 清理「死表」 | 巡检发现无读取点 | 落选字幕信息永久丢失 | 无 |
| 改枚举误伤 | `grep kind` 改 `MediaKind` 逻辑 | 误改扫描任务分支 | 无 |
| 领域词搜不到代码 | 按 `CONTEXT.md` 搜 `Media Type` | 以为功能不存在 | 无 |

**补充发现（ADR-0027 未记录的真实成本）**：`ensureSchema()` 只在 indexer 侧调用（`index.ts:253/390/524/1011`），而读路径是纯只读的、可能先于任何一次索引运行。因此列改名不能只挂在 `ensureSchema` 上 —— 否则「新代码 + 未迁移旧库」会查询不存在的列名。这是本次计划里唯一**新增**的技术约束，方案见 §3.2。

**成本纠偏（决定本计划可行性）**：归档 `09-18-subtitle-video-support/implement.md:118` 与 change-log 记的「SQLite 不支持 drop column，需容忍」是错的。实测 SQLite **3.53.4**：`RENAME COLUMN`(3.25+) 保留数据、自动改写依赖视图与索引，**无需重建索引库**。ADR-0027 §3 的取舍前提因此不成立。

实测改动规模：`lrc_path`/`audio_path` 字面量 **38 处**（4 文件）+ `lrcPath`/`audioPath` 属性 **77 处**（8 文件）＝ 115 处 / 11 文件。

---

## 三、重构方案

### 3.1 两批次，按「是否需要 schema 变更」切分

| | 批次 A | 批次 B |
| --- | --- | --- |
| 性质 | **零 schema 变更** | schema 标识符改名 + 迁移 |
| 内容 | 规范、文档、`StatJob.kind` 消歧、枚举断言、契约测试的前置部分 | 表/列/TS 全链路改名 + 幂等迁移 + 双名兜底 |
| 失败模式 | 不可能影响视频功能（不碰 DB） | 可能让查询查不到列 |
| 回滚 | `git revert` | **不能只 revert**，需反向 RENAME 或重建库（见 §5.4） |
| 验收 | 门禁 + 视频走查 | 门禁 + 迁移双向 + 视频/音频回归 + grep 断言 |

拆两批的理由：两者回滚方式完全不同。混在一起会让「视频功能没坏」这个验收条件说不清。

### 3.2 批次 B 的迁移落点（本计划的核心设计）

迁移写成**双向可重入的探测式 RENAME**，同时挂在两处：

```
① 读路径自愈点（打开即迁移）
   apps/desktop/src/main/services/songLibraryService.ts
   → 与既有 ensureSongMetadataColumns(db) 同位置、同形态
     （该函数已在读路径上 new Database(path) 读写并 ADD COLUMN，先例已存在）

② 写路径权威点（任何一次索引后必定收敛）
   packages/indexer/src/index.ts  ensureSchema()
     → 与既有 file_size_bytes / modified_at_ms / duration_sec / media_kind 四处迁移同形

③ 只读兜底（第二道防线）
   fileResolver.hasColumn / videoResolver.hasColumn
     → 读取 song_state 的 path/mtime 列时按「新名优先 → 旧名兜底」解析
```

收敛路径：

| 库状态 | 代码 | 行为 |
| --- | --- | --- |
| 旧库（`lrc_path`…） | 新代码首次打开 | ① 触发 RENAME → 收敛为新名；即使 ① 失败，③ 走旧名兜底 |
| 新库（`text_path`…） | 新代码 | ① 探测到新名，不动；③ 走新名 |
| 任意 | 旧代码（回滚后） | 需先反向 RENAME 或重建（见 §5.4） |

⚠️ **③ 是有期限的过渡态**：下一次任意索引运行后库必定收敛到新名，兜底分支应当删除。**必须留一条待办**，否则它会变成新的考古层（`docs/glossary.md` 的「考古层」条目）。

### 3.3 目标名一览

完整目标名与理由见 `ADR-0030 §2`。执行用的清单：

| 现名 | 目标名 | 计数（src，排除 dist） |
| --- | --- | --- |
| `song_state.lrc_path` | `text_path` | 38（与下一行合计，4 文件） |
| `song_state.audio_path` | `media_path` | 〃 |
| `song_state.lrc_mtime_ms` | `text_mtime_ms` | 7 |
| `song_state.audio_mtime_ms` | `media_mtime_ms` | 7 |
| `lrcMtimeMs` / `audioMtimeMs` | `textMtimeMs` / `mediaMtimeMs` | 6 / 8 |
| `lrcPath` / `audioPath` | `textPath` / `mediaPath` | 77（8 文件） |
| `resolveLyricsPath` | `resolveTextPath` | 4 |
| `subtitle_source` | `song_subtitles` | 15 |
| `subtitle_source.video_song_id` | `song_subtitles.song_id` | — |
| `subtitle_source.path` | `song_subtitles.subtitle_path` | — |
| `SubtitleSourceRecord` | `SubtitleFileRecord` | 8 |
| `ScanOutcome.subtitleSources` | `subtitleFiles` | 8 |
| `StatJob.kind`（批次 A） | `jobKind` | 5 |

**明确不改**（理由见 `ADR-0030 §2`）：`resolveAudioPath`、`resolveVideoPath`、`/api/audio-*`、`utils/audioUrl.ts`、`VIDEO_SONG_ID_PREFIX` 系列、`file_size_bytes`、`song_lyrics` / `lyric_tokens` / `line_token_cache` 表名。

---

## 四、分步执行

### 批次 A —— 零 schema 变更（可独立合入）

| 步 | 动作 | 落点 |
| --- | --- | --- |
| A1 | 新增 ADR-0030（本次已产出，待评审） | `docs/adr/0030-index-schema-naming-conventions.md` |
| A2 | `ADR-0027` 加「分叉说明」：§3 与「后续重构方向」条目已由 ADR-0030 取代，**保留原文供追溯** | `docs/adr/0027-media-model-generalization.md` |
| A3 | `AGENTS.md` 增一条事实性提示：SQLite 3.53.4 支持 `RENAME COLUMN` / `RENAME TO` / `DROP COLUMN`，改名**不需要重建**；历史上「改名要重建」的说法是错的 | `AGENTS.md` 验证要求节 |
| ~~A4~~ | ~~`CONTEXT.md` 增「领域词 ↔ 代码标识」映射列~~ → **撤回**（见下方说明）。改为：核对 `CONTEXT.md` 媒体与字幕节措辞，确认无与代码冲突的用词即可，**不在其中塞代码标识** | `CONTEXT.md` |
| A5 | `docs/glossary.md:122` 标失效：加「已于 0.29.0 兑现，见 ADR-0027」，**不改它的定位**（它是 ADR-0011 的审计债登记册） | `docs/glossary.md` |
| A6 | `.trellis/spec/guides/` 加一行指针 → ADR-0030 | `repository-architecture-and-operations.md` |
| A7 | `StatJob.kind` → `jobKind` 消歧（纯 TS） | `packages/indexer/src/scanner.ts` + 调用方 |
| A8 | `@okashi/core` 导出显式枚举集合 `MEDIA_KINDS` + 运行时断言；`media_kind` 读出后过断言（非法值按 `'audio'` 兜底并告警一次） | `packages/core/src/index.ts`、`packages/indexer/src/index.ts:825/847` |
| A9 | 补 `VIDEO_SONG_ID_PREFIX` 的注释：说明「无 `AUDIO_*` 对称常量、`stripMediaPrefix` 用泛称」是**有意为之** | `packages/core/src/index.ts:32-53` |
| A10 | 命名契约测试（非 schema 部分）：`video:` 前缀往返断言 | `packages/core/tests/` |
| A11 | `song_state` 两列旁注释加一句「目标名见 ADR-0030 §2，改名在批次 B」 | `packages/indexer/src/index.ts:1236-1240` |

A 的门禁：`pnpm build` → `pnpm typecheck` → `pnpm --filter @okashi/desktop build` → 相关包 `node --test` → 实机走一遍视频（不重建）。

> **A4 撤回说明**（对自己上一轮建议的修正）：决策轮曾经提议「在 `CONTEXT.md` 加领域词 ↔ 代码标识映射」。
> 复核后撤回 —— `CONTEXT.md` 是**纯词汇表**，按项目既有约定不含实现细节（含代码标识即违约）。
> 映射信息已落在 `ADR-0030 §2`（它本来就是「决策 + 目标名」的载体，是更合适的归属）。
> 审计报告的 P2-10 诉求（「按文档词搜不到代码」）由 ADR-0030 满足，`CONTEXT.md` 只需措辞不与代码冲突。

### 批次 B —— schema 标识符改名（A 合入并验完后再开）

| 步 | 动作 |
| --- | --- |
| **B0** | **备份真实库**：`cp data/okashi.sqlite data/okashi.sqlite.bak-20260919`（迁移不可逆时的唯一退路） |
| B1 | `packages/core` 若涉及类型名改动 → 先 `pnpm build`（包间运行时解析走 `dist`） |
| B2 | `packages/indexer/src/index.ts`：`CREATE TABLE song_state` 改新列名；`CREATE TABLE song_subtitles` 改新表名 + 新列名；`ensureSchema()` 增 RENAME 迁移（4 列 + 表 + 2 列，双向探测）；读写点全部换新名 |
| B3 | `packages/indexer/src/scanner.ts`：`ScannedSong.lrcPath/audioPath` → `textPath/mediaPath`；`lrcMtimeMs/audioMtimeMs` → `textMtimeMs/mediaMtimeMs`；`SubtitleSourceRecord` → `SubtitleFileRecord`；`subtitleSources` → `subtitleFiles`（含 `:501-502/548/556-558/730-800`） |
| B4 | `apps/desktop/src/main/services/songLibraryService.ts`：`ensureSongMetadataColumns` 内加同形 RENAME 迁移（**读路径自愈点**）；曲库列表查询换新列名 |
| B5 | `apps/desktop/src/main/services/fileResolver.ts`：`resolveLyricsPath` → `resolveTextPath`；`hasColumn` 探针改为「新名优先 → 旧名兜底」；`readLyricsMetadataFile` 换新名 |
| B6 | `apps/desktop/src/main/services/videoResolver.ts`：同上双名兜底 |
| B7 | `apps/desktop/src/main/handlers/mediaHandlers.ts`、`apps/desktop/src/main/index.ts`、`renderer/composables/useSongList.ts`、`renderer/composables/useUiPreferences.ts`：随类型改名同步（`lrcPath`/`audioPath` 属性） |
| B8 | 三份 schema 拷贝同步：① indexer DDL；② `packages/indexer/tests/indexer.test.ts:302-342` 黄金主测试改新列名清单；③ 已核实 `packages/search` 不引用这两列（只引用 `media_kind`），无需改 |
| B9 | 命名契约测试：断言 `song_state` 列名清单、`song_subtitles` 列名清单、`media_kind` 取值域与 `MEDIA_KINDS` 一致 |
| B10 | 反向迁移测试：手工造旧 schema DB → 新代码打开 → 断言列名已收敛且行数/内容不变；再打开一次断言幂等 |

⚠️ **操作纪律**：验证**不要**用 CLI 裸跑 `pnpm dev:cli -- rebuild` / `index` —— 它们不读 `data/settings.json`，会清空索引。需要重建时走桌面端「保存并重建」。

---

## 五、验证方式

### 5.1 门禁（每批次必过）

```
pnpm build                                    # 包间解析走 dist，改 core 导出后必须
pnpm typecheck
pnpm --filter @okashi/desktop build           # 有效前端门禁（唯一覆盖 .vue 的构建）
node node_modules/tsx/dist/cli.mjs --test "packages/**/tests/*.test.ts"
```

⚠️ `.vue` 类型不被任何门禁覆盖 → 改了 `.vue` 后**唯一可信验收是实机走一遍该路径**。

### 5.2 迁移验收（批次 B 专属）

| # | 断言 | 方法 |
| --- | --- | --- |
| M1 | 老库 → 新名，**数据不丢** | 用 §4 B0 的备份库（列名仍是旧名）：新代码打开 → `PRAGMA table_info(song_state)` 出现 `text_path`/`media_path`/`text_mtime_ms`/`media_mtime_ms`，且 `SELECT COUNT(*) FROM song_state` 与迁移前一致（1356 + 11 = **1367**） |
| M2 | **幂等** | 再打开一次，不报错、列名不变 |
| M3 | 表改名保数据 | `song_subtitles` 行数 = **11**，且 `is_primary=1` / `format='ass'` 分布与迁移前一致 |
| M4 | 反向可重入 | 手工 `RENAME` 回旧名 → 新代码仍能通过双名兜底读到数据 |
| M5 | **不需要重建** | 迁移后直接实机播放视频，确认没有触发全量重建、audio 侧 `duration_sec` 回填值仍在（video 侧基线本就多为 0，见 §5.3） |

### 5.3 行为回归（两批次都要，批次 B 重点）

**视频回归（`D:\temp`）** —— 当前基线：

| 指标 | 基线值（2026-09-19 实测 `data/okashi.sqlite`） |
| --- | --- |
| `song_state` 总行 | **1367**（audio 1356 + video 11） |
| `song_state` video 条目 | **11** |
| `song_lyrics` 总行 | **77975**（audio 74405 + video 3570） |
| `song_subtitles`（现 `subtitle_source`）行 | **11**（全部 `is_primary=1`、`format='ass'`） |
| video `duration_sec` | 11 条中 **10 条为 0**，1 条 `1480.085` |

⚠️ **第 08 集天然不配对（已对库核实：`song_id LIKE '%[08]%'` 命中 0 行）**：
`[08][1080p][JPSC].ass` 与 `[08][1080p][JPSC][v2].mp4` 基名不同（`[v2]` 后缀），
video 计数是 **11 不是 12**。**这不是回归**，验收时不要「修」它。

⚠️ **video `duration_sec` 大多为 0 是既有现状**：视频时长只在实测播放时经 `PUT /api/song-duration` 回写
（那条 1480.085 就是 0.29.0 实测播过的那一集）。`backfillDurations`（`index.ts:941`）**不过滤 `media_kind`**，
会拿 `media_path`（视频文件）去喂 `music-metadata` 且拿不到时长 —— 既有行为，本次不改，验收时不要当成回归。

走查项：搜索一个出现在字幕里的词 → 视频卡片带「视频」徽标 → 点命中行 → 右栏切视频组件并起播 →
seek 到该句并继续往下播 → 字幕列表当前行居中跟随 → 「全局播放」→ 全屏面板右栏整体替换 →
底栏进度与标题（无 `video:` 前缀）。

⚠️ 实机验证视频**必须去掉 `--disable-gpu`**（开发机 `pnpm dev:desktop` 既有参数带它），否则会误判成「播不了」。

**音频回归**：`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます` 结果与改动前一致；
跨语言 `梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風` 不变；`song_lyrics` audio 行数 = **74405** 不变。

### 5.4 grep 断言与回滚

**grep 断言**（批次 B 完成后）——以下应为 **0 命中**：

```bash
grep -rn "lrc_path\|audio_path\|lrcPath\|audioPath\|subtitle_source\|SubtitleSourceRecord" \
  --include=*.ts --include=*.vue packages/*/src apps/desktop/src | grep -v /dist/
```

**白名单例外**：迁移代码里的旧名字面量（探测式 RENAME 必须提到旧名）—— 集中在 `ensureSchema()` 与 `ensureSongMetadataColumns()` 两处，其余任何命中都是漏改。

**回滚**（重要，与以往不同）：

- 批次 A：`git revert` 即可。
- 批次 B：**不能只 revert** —— 库已被改名，旧代码读不到。两条退路：
  1. **反向 RENAME**：迁移是双向可重入的，用同形脚本把新名改回旧名；
  2. **重建索引库**：数据是派生的，走桌面端「保存并重建」（代价：耗时 + `duration_sec` 回填丢失，需再回填一次）。
- 必须把这句写进 change-log 的「升级注意」，否则用户回滚时会遇到「打开就查不到歌」且无解释。

---

## 六、风险与缓解

| 风险 | 缓解 |
| --- | --- |
| 漏改一处 → **静默零命中**（不报错） | grep 断言 + 命名契约测试 + 三份 schema 拷贝逐一点名 |
| 「新代码 + 未迁移旧库」窗口 | 迁移挂读路径自愈点（B4）+ 双名兜底（B5/B6） |
| 双名兜底变成新的考古层 | `ADR-0030 §后果` 已登记为**有期限**；change-log 里留待办 |
| 真实库迁移不可逆 | B0 强制备份；M1 用备份库演练 |
| 触碰 `fileResolver` / `useLyricsTimeline` 等敏感区 | 只做「改名 + 探针」，不改重试结构、不改触发点；实机走查音频歌词首屏落位与跟随 |
| `.vue` 改动无门禁覆盖 | 实机走查为唯一验收 |
| 顺手把 `subtitle_source` 当死表删掉 | 改名后它进 `song_` 族；本计划不给它读路径，但明确它**不是**死表 |

## 七、明确不做的事

1. 不收敛既有命名债（`line_token_cache` 词根、`updated_at` 单位、`dictionaries.enabled`、`dictionary_*` 风格）—— 只在审计里登记。
2. 不给 `subtitle_source` / `song_subtitles` 加读路径（设置页展示落选字幕）—— 独立特性。
3. 不引入 `user_version` 迁移 runner —— 独立任务（`docs/glossary.md` 的 Phase 2 诉求）。
4. 不改 HTTP 路由与 `utils/audioUrl.ts`（名字准确，且无命名债）。
5. 不改 `packages/lyric-parser` 包名（ADR-0029 已登记为「名不副实」，改名会打断 dist 解析链与 lockfile）。
6. 不重建索引库、不重扫视频目录（除验证需要的实机走查）。
7. 不碰 `packages/jp-nlp`、不改 `LINE_TOKEN_KEY_PREFIX`。
