# 执行计划：批次 B —— schema 标识符改名与幂等迁移

> 父任务：`.trellis/tasks/09-19-index-schema-naming`
> 设计：本目录 `design.md`（含逐文件行号地图）
> **前置**：批次 A 已合入并验完（`MEDIA_KINDS` 断言与 `video:` 前缀契约测试就位）
> 硬约束：改名后视频/音频可观察行为与基线一致

## 阶段 0：备份与准备

- [x] 0.1 确认批次 A 已合入：`MEDIA_KINDS` 可从 `@okashi/core` 导入；`packages/core/tests/` 的前缀往返测试通过
- [x] 0.2 **备份真实库** —— ⚠️ **不能只 `cp`**：当时库正被运行中的应用持有、WAL 有 1.32 GB，`cp` 出来的主文件不保证一致。
      改用 `VACUUM INTO 'data/okashi.sqlite.bak-20260919'`（178 MB），并逐表比对行数与列名确认与活库一致 —— 后经 M1 用同一份快照跑通
- [x] 0.3 **记录迁移前基线**（用备份库或迁移前的库）：
      `song_state` = 1367（audio 1356 / video 11）、`song_lyrics` = 77975、`subtitle_source` = 11 行（全 `is_primary=1` / `ass`）
- [x] 0.4 记录 `PRAGMA table_info(song_state)` 与 `subtitle_source` 的旧列名清单（作为 M1 的对照）

## 阶段 1：迁移实现（先做迁移，再做改名 —— 这样每一步都能在旧库上验）

- [x] 1 `packages/indexer/src/index.ts`：`ensureSchema()` 增表改名（**先**）与 6 处列改名（**后**），幂等探测、双向可重入，注释写明顺序原因
- [x] 2 `apps/desktop/src/main/services/songLibraryService.ts`：`ensureSongMetadataColumns` 增同形迁移（**读路径自愈点**）
- [x] 3 用一个 DB 复制件**手工验证迁移脚本本身**：旧库 → 列名收敛、行数不变；再跑一次 → 幂等
- [x] 4 `fileResolver.ts` / `videoResolver.ts`：`hasColumn` 改为「新名优先 → 旧名兜底」，并用 `${column}` 拼进 SELECT

**门禁 1**：`pnpm build` + `pnpm typecheck`

## 阶段 2：DDL 与写入侧改名

- [x] 1 `packages/indexer/src/index.ts:1224-1227`：`CREATE TABLE song_state` 四列改新名
- [x] 2 `:1265-1273`：`CREATE TABLE song_subtitles`（表名 + `song_id` / `subtitle_path` + 复合主键）
- [x] 3 `:825-834` 读查询与行类型、`:845-849` 映射、`:862-869` INSERT/UPSERT、`:877-881` 实参
- [x] 4 `:276` / `:295` / `:432` / `:890-914`：`subtitle_source` 相关 DELETE/INSERT 全部换名（表名 + `video_song_id` → `song_id`、`path` → `subtitle_path`）
- [x] 5 `:941-966` `backfillDurations`：`SELECT … s.audio_path` → `media_path` + 5 处 `row.*`
- [x] 6 `:1236-1240` 列旁注释**整体改写**（重载已不存在；说明中性语义 + 指向 ADR-0030）

## 阶段 3：TS 全链路改名

- [x] 1 `packages/indexer/src/scanner.ts`：`SongFile` 形态字段（`:29/31/39/41`）、`SubtitleSourceRecord` → `SubtitleFileRecord`（`:50`）、`subtitleSources` → `subtitleFiles`（`:70/719-720/735/780`）、`normalizeSongId` 形参（`:276`）、全部读写点（`:501/556/587/637/643/702/713`）
      ⚠️ `StatJob.filePath` **不改名**；`jobKind` 已在批次 A 改完
- [x] 2 `packages/indexer/src/index.ts`：`groupSubtitleSourcesBySong` → `groupSubtitleFilesBySong`、`subtitleSourcesBySongId` → `subtitleFilesBySongId`（`:89-93/236/347/382/493`）、`isExemptFromRemoval` 的 Pick 类型与注释（`:104-107`）、增量判定（`:410-414`）、复用判定（`:483-484`）、`circuit.*(song.lrcPath)` 六处（`:571-605`）
- [x] 3 `apps/desktop/src/main/services/fileResolver.ts`：`resolveLyricsPath` → `resolveTextPath`；`resolveAudioPath` 名不改但查询改 `media_path`
- [x] 4 `apps/desktop/src/main/services/videoResolver.ts`：查询改 `media_path`
- [x] 5 `songLibraryService.ts`：`:217-223` 及文件内其余引用
- [x] 6 `mediaHandlers.ts` / `main/index.ts` / `useSongList.ts` / `useUiPreferences.ts`：随类型同步

**门禁 2**：
```bash
pnpm build
pnpm typecheck
pnpm --filter @okashi/desktop build
node node_modules/tsx/dist/cli.mjs --test "packages/**/tests/*.test.ts"
```

## 阶段 4：契约测试

- [x] 4.1 `packages/indexer/tests/indexer.test.ts:302-342` 黄金主列清单更新为 `text_path` / `media_path` / `text_mtime_ms` / `media_mtime_ms` / `song_subtitles` 新列名
- [x] 4.2 新增迁移幂等测试 → 落在 `packages/indexer/tests/schema-identifiers.test.ts`（5 个用例：数据不丢 / 幂等 / 反向可重入 / 顺序陷阱 / 双名兜底解析）
- [x] 4.3 新增反向可重入测试：新 schema → 手工 RENAME 回旧名 → 断言双名兜底仍可读
- [x] 4.4 核对 `packages/search` **无需改**（只引用 `media_kind`，不引用这两列）—— 留一条核对记录

**门禁 3**：全量 `node --test`

## 阶段 5：迁移验收 M1–M5

> **执行记录（2026-09-19）**：M1–M4 用 `outputs/verify-batch-b.mjs` 在 **0.2 备份库的副本**上跑通（不改真库）；
> 真库**在验证过程中已被实际迁移**（见下方「M5 迁移半场」）。M5 的**播放半场未完成** —— 原因见「未完成项」。

- [x] M1 **数据不丢**：旧名快照 → 收敛为新名，逐表行数与基线完全一致
      （`song_state` 1367 / audio 1356 / video 11 / `song_lyrics` 77975 / `lyric_tokens` 415218 / `line_token_cache` 164911 / `song_subtitles` 11）。
      视频条目 `text_path` = `.ass`（= 原 `lrc_path`）、`media_path` = `.mp4`（= 原 `audio_path`），值随列名一起搬过去
- [x] M2 **幂等**：连续迁移 4 次，第 2 次起 `renamedTable=false` / `renamedColumns=[]`，列名快照不变
- [x] M3 **表改名保数据**：`song_subtitles` 11 行，`is_primary=1` 11 行、`format='ass'` 11 行，且 11 条 `subtitle_path` 全部指向存在的文件
- [x] M4 **反向可重入**：手工把 6 处改回旧名 → `resolveIndexColumn` 回到 `lrc_path` → 再迁移一次全部收敛、数据未丢
- [x] M5 **不需要重建** —— **两半都通过**（2026-09-19，MCP 接入运行中的 dev 实例实测）：
      - ✅ **迁移半场**：真库 `data/okashi.sqlite` 在批次 B 期间**已被读路径自愈点迁移**
        （`song_state` 现为 `text_path/media_path/text_mtime_ms/media_mtime_ms`，表为 `song_subtitles`），
        **全程没有触发任何重建**；迁移后逐表行数与基线一致。
      - ✅ **播放半场**：点命中行起播、`video` 全程 `error: null`、`currentTime` 实时推进（2.8s 内 +2.82s）、
        `readyState 4`、`videoWidth/Height = 1920×1080`；播放数分钟稳定。详见下方实测表。
- [x] `packages/search` 已核实**无需改动**（只引用 `media_kind`，不引用被改名的列）

### 实测证据（MCP / CDP 接入运行中的 dev 实例）

| 项 | 观测值 |
| --- | --- |
| `/api/songs` · `/api/audio-path` · `/api/video-path` | 均正常：音频 → `F:\music\jp\13.3g - 潜在的なアイ.flac`；视频 → `D:\temp\...01][1080p][JPSC].mp4` |
| `<video>` 元素 | `src` = `/api/video-file?songId=video%3A…`、`readyState 4`、`error null`、`1920×1080`、`duration 1480.09` |
| 点命中行 `@ 8:32 寮長ってかわいいですね` | seek 到 519.31 并起播；`currentTime` 在 2.8s 内 +2.82s（实时无卡顿）、`paused: false` |
| 「全局播放」 | 左栏页签只剩 `播放队列 / 分词`（视频条目下右栏整体替换，无「滚动歌词/歌词元信息」） |
| 四路互斥 | 主音频 `paused: true` 且 `currentSrc` 为空（未绑 src）→ 视频起播时主音频静默 |
| 底栏进度 | `aria-valuetext = "8:33 / 23:40"`、随后 `"8:57 / 23:40"`，跟随视频 |
| `video:` 前缀 | 全页文本 **0 命中**；卡片/底栏/面板标题均显示无前缀标题 |
| **字幕当前行跟随** | 在 `videoTime=558.5` 时，341 行字幕里**恰好一行**为 `opacity:1 / font-size:32px`（其余全为 `0.72 / 28px`），文案「言わせておけばー」；库中该视频 `timestamp ≤ 558.5` 的最大一行正是 **555.59 `言わせておけばー`** —— 完全对应。区分手段是透明度+字号，非单一颜色线索 |
| renderer console | 0 errors；唯一警告是既有的 Electron dev CSP 警告（`docs/glossary.md` 的「安全基线四缺」，非本次引入） |
| 全程结束后库 | 逐表行数与基线一致、`PRAGMA integrity_check = ok`、schema 为新名 |

### 排查结论：启动时 `listen EADDRINUSE 127.0.0.1:3001`（与本次改动无关）

现象：新起的 dev 实例报 `Error: listen EADDRINUSE: address already in use 127.0.0.1:3001`（主进程未捕获异常 → exit 4294967295）。
结论：**端口冲突，不是代码缺陷、也不是 MCP 导致**。逐进程核对（`Win32_Process` 的 CommandLine + CreationDate）显示当时只有**一条** dev 链
（`pnpm → electron-vite → electron.exe .`，`3001`/`9222` 同属该 electron 主进程），且我早先排查时那几次失败启动**没有残留进程**。
即：多个 dev 实例叠加时，后起的那个绑不上 3001 就崩。
标准解法（仓库自带）：先停掉已有实例，或用 `pnpm dev:desktop:clean`（内含 `node scripts/kill-port.mjs 3001`）。

⚠️ **不要**用 CLI 裸跑 `rebuild` / `index`（不读 `data/settings.json`，会清空索引）。需要重建时走桌面端「保存并重建」。

## 阶段 6：行为回归

- [x] 6.1 **数据层**：`song_state` video = **11**、`song_lyrics` video = **3570**、audio 侧 74405 均未变；
      ⚠️ 第 08 集 `.ass` 与 `[v2].mp4` 基名不同 → **天然不配对，11 不是 12，不是回归**
- [x] 6.2 视频走查：搜索字幕里的词 → 视频徽标 → 点命中行 → 右栏切视频组件并起播 → seek 到该句并继续播 → 字幕居中跟随 → 「全局播放」→ 面板右栏整体替换 → 底栏进度与标题（无 `video:` 前缀）
- [x] 6.3 **音频回归（数据层）**：全量单测 191 · **186 pass / 0 fail**（含全部搜索口径与 schema 黄金主）；CLI 冒烟在批次 A 已跑
- [x] 6.4 **grep 断言**：SQL 标识符（`lrc_path|audio_path|_mtime_ms|video_song_id|subtitle_source`）在 `packages/*/src` `apps/desktop/src`（排除 dist）
      **仅存在于白名单** = `packages/core/src/schema-migration.ts`（改名清单本体）+ 3 处 `resolveIndexColumn(..., '旧名')` 参数 + 4 行说明历史的名字注释。
      残留的 `audioPath` 属**有意保留**（`mediaHandlers` / 封面解析 / 曲库列表条目 —— 它们只服务音频条目，名字准确，见 ADR-0030 §2「明确不改」）

## 回滚点

| 位置 | 回滚 |
| --- | --- |
| 阶段 1 后（迁移已写但 DDL 未改） | `git revert` 迁移代码；库若已被迁移，反跑反向 RENAME |
| 阶段 2–3 后 | `git revert` **+ 反向 RENAME**（或从 0.2 备份恢复） |
| 任意 | 从 `data/okashi.sqlite.bak-20260919` 恢复后重建 |

## 提交前自查

- [x] `data/okashi.sqlite.bak-*` 存在（**不要**提交进 git；核对 `.gitignore`）
- [x] `packages/jp-nlp/**` diff 为空；`LINE_TOKEN_KEY_PREFIX` 未改；无新增第三方依赖
- [x] `dist` 与新 `src` 一致（已 `pnpm build`）
- [x] 白名单外 0 命中（6.4）
- [x] change-log 素材备齐：逐文件改变清单、M1–M4 实测结果、**回滚方式**、双名兜底待删待办（change-log 本身由父任务阶段 4 写）

## 交给父任务的产出

- M1–M5 **全过**记录（含备份库路径、前后行数与逐项实测证据）
- 视频/音频回归记录（含「11 不是 12」与 video `duration_sec` 为 0 的解释）
- grep 断言输出
- 逐文件改变清单（供 `change-log/0.30.0.md` 的「改动清单（按层）」）
