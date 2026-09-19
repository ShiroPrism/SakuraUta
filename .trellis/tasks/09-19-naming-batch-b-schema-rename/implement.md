# 执行计划：批次 B —— schema 标识符改名与幂等迁移

> 父任务：`.trellis/tasks/09-19-index-schema-naming`
> 设计：本目录 `design.md`（含逐文件行号地图）
> **前置**：批次 A 已合入并验完（`MEDIA_KINDS` 断言与 `video:` 前缀契约测试就位）
> 硬约束：改名后视频/音频可观察行为与基线一致

## 阶段 0：备份与准备

- [ ] 0.1 确认批次 A 已合入：`MEDIA_KINDS` 可从 `@okashi/core` 导入；`packages/core/test/` 的前缀往返测试通过
- [ ] 0.2 **备份真实库**：`cp data/okashi.sqlite data/okashi.sqlite.bak-20260919`（迁移不可逆时唯一无损退路）
- [ ] 0.3 **记录迁移前基线**（用备份库或迁移前的库）：
      `song_state` = 1367（audio 1356 / video 11）、`song_lyrics` = 77975、`subtitle_source` = 11 行（全 `is_primary=1` / `ass`）
- [ ] 0.4 记录 `PRAGMA table_info(song_state)` 与 `subtitle_source` 的旧列名清单（作为 M1 的对照）

## 阶段 1：迁移实现（先做迁移，再做改名 —— 这样每一步都能在旧库上验）

- [ ] 1.1 `packages/indexer/src/index.ts`：`ensureSchema()` 增表改名（**先**）与 6 处列改名（**后**），幂等探测、双向可重入，注释写明顺序原因
- [ ] 1.2 `apps/desktop/src/main/services/songLibraryService.ts`：`ensureSongMetadataColumns` 增同形迁移（**读路径自愈点**）
- [ ] 1.3 用一个 DB 复制件**手工验证迁移脚本本身**：旧库 → 列名收敛、行数不变；再跑一次 → 幂等
- [ ] 1.4 `fileResolver.ts` / `videoResolver.ts`：`hasColumn` 改为「新名优先 → 旧名兜底」，并用 `${column}` 拼进 SELECT

**门禁 1**：`pnpm build` + `pnpm typecheck`

## 阶段 2：DDL 与写入侧改名

- [ ] 2.1 `packages/indexer/src/index.ts:1224-1227`：`CREATE TABLE song_state` 四列改新名
- [ ] 2.2 `:1265-1273`：`CREATE TABLE song_subtitles`（表名 + `song_id` / `subtitle_path` + 复合主键）
- [ ] 2.3 `:825-834` 读查询与行类型、`:845-849` 映射、`:862-869` INSERT/UPSERT、`:877-881` 实参
- [ ] 2.4 `:276` / `:295` / `:432` / `:890-914`：`subtitle_source` 相关 DELETE/INSERT 全部换名（表名 + `video_song_id` → `song_id`、`path` → `subtitle_path`）
- [ ] 2.5 `:941-966` `backfillDurations`：`SELECT … s.audio_path` → `media_path` + 5 处 `row.*`
- [ ] 2.6 `:1236-1240` 列旁注释**整体改写**（重载已不存在；说明中性语义 + 指向 ADR-0030）

## 阶段 3：TS 全链路改名

- [ ] 3.1 `packages/indexer/src/scanner.ts`：`SongFile` 形态字段（`:29/31/39/41`）、`SubtitleSourceRecord` → `SubtitleFileRecord`（`:50`）、`subtitleSources` → `subtitleFiles`（`:70/719-720/735/780`）、`normalizeSongId` 形参（`:276`）、全部读写点（`:501/556/587/637/643/702/713`）
      ⚠️ `StatJob.filePath` **不改名**；`jobKind` 已在批次 A 改完
- [ ] 3.2 `packages/indexer/src/index.ts`：`groupSubtitleSourcesBySong` → `groupSubtitleFilesBySong`、`subtitleSourcesBySongId` → `subtitleFilesBySongId`（`:89-93/236/347/382/493`）、`isExemptFromRemoval` 的 Pick 类型与注释（`:104-107`）、增量判定（`:410-414`）、复用判定（`:483-484`）、`circuit.*(song.lrcPath)` 六处（`:571-605`）
- [ ] 3.3 `apps/desktop/src/main/services/fileResolver.ts`：`resolveLyricsPath` → `resolveTextPath`；`resolveAudioPath` 名不改但查询改 `media_path`
- [ ] 3.4 `apps/desktop/src/main/services/videoResolver.ts`：查询改 `media_path`
- [ ] 3.5 `songLibraryService.ts`：`:217-223` 及文件内其余引用
- [ ] 3.6 `mediaHandlers.ts` / `main/index.ts` / `useSongList.ts` / `useUiPreferences.ts`：随类型同步

**门禁 2**：
```bash
pnpm build
pnpm typecheck
pnpm --filter @okashi/desktop build
node node_modules/tsx/dist/cli.mjs --test "packages/**/test/*.test.ts"
```

## 阶段 4：契约测试

- [ ] 4.1 `packages/indexer/test/indexer.test.ts:302-342` 黄金主列清单更新为 `text_path` / `media_path` / `text_mtime_ms` / `media_mtime_ms` / `song_subtitles` 新列名
- [ ] 4.2 新增迁移幂等测试：旧 schema → 迁移 → 断言列名 + 行数；再迁移一次 → 断言不变
- [ ] 4.3 新增反向可重入测试：新 schema → 手工 RENAME 回旧名 → 断言双名兜底仍可读
- [ ] 4.4 核对 `packages/search` **无需改**（只引用 `media_kind`，不引用这两列）—— 留一条核对记录

**门禁 3**：全量 `node --test`

## 阶段 5：迁移验收 M1–M5

- [ ] M1 **数据不丢**：用 0.2 备份库（旧列名）→ 新代码打开 → 列名收敛、`song_state` = 1367、`song_lyrics` = 77975
- [ ] M2 **幂等**：再打开一次，不报错、列名不变
- [ ] M3 **表改名保数据**：`song_subtitles` = 11 行，`is_primary=1` / `format='ass'` 分布与 0.3 一致
- [ ] M4 **反向可重入**：手工 `RENAME` 回旧名 → 新代码经兜底仍读到数据
- [ ] M5 **不需要重建**：迁移后直接实机 `pnpm dev:desktop`（**去掉 `--disable-gpu`**）→ 播视频成功、未触发全量重建、audio 侧 `duration_sec` 仍在

⚠️ **不要**用 CLI 裸跑 `rebuild` / `index`（不读 `data/settings.json`，会清空索引）。需要重建时走桌面端「保存并重建」。

## 阶段 6：行为回归

- [ ] 6.1 **视频（`D:\temp`）**：`song_state` video = **11**、`song_lyrics` video = **3570**；
      ⚠️ 第 08 集 `.ass` 与 `[v2].mp4` 基名不同 → **天然不配对，11 不是 12，不是回归**
- [ ] 6.2 视频走查：搜索字幕里的词 → 视频徽标 → 点命中行 → 右栏切视频组件并起播 → seek 到该句并继续播 → 字幕居中跟随 → 「全局播放」→ 面板右栏整体替换 → 底栏进度与标题（无 `video:` 前缀）
- [ ] 6.3 **音频回归**：`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます`；跨语言 `梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風`；`song_lyrics` audio = **74405**
- [ ] 6.4 **grep 断言**（应为 0 命中，白名单 = 迁移代码里的旧名字面量）：
```bash
grep -rn "lrc_path\|audio_path\|lrcPath\|audioPath\|subtitle_source\|SubtitleSourceRecord" \
  --include=*.ts --include=*.vue packages/*/src apps/desktop/src | grep -v /dist/
```

## 回滚点

| 位置 | 回滚 |
| --- | --- |
| 阶段 1 后（迁移已写但 DDL 未改） | `git revert` 迁移代码；库若已被迁移，反跑反向 RENAME |
| 阶段 2–3 后 | `git revert` **+ 反向 RENAME**（或从 0.2 备份恢复） |
| 任意 | 从 `data/okashi.sqlite.bak-20260919` 恢复后重建 |

## 提交前自查

- [ ] `data/okashi.sqlite.bak-*` 存在（**不要**提交进 git；核对 `.gitignore`）
- [ ] `packages/jp-nlp/**` diff 为空；`LINE_TOKEN_KEY_PREFIX` 未改；无新增第三方依赖
- [ ] `dist` 与新 `src` 一致（已 `pnpm build`）
- [ ] 白名单外 0 命中（6.4）
- [ ] change-log 素材备齐：逐文件改变清单、M1–M5 实测结果、**回滚方式**、双名兜底待删待办

## 交给父任务的产出

- M1–M5 全过记录（含备份库路径与前后行数）
- 视频/音频回归记录（含「11 不是 12」与 video `duration_sec` 为 0 的解释）
- grep 断言输出
- 逐文件改变清单（供 `change-log/0.30.0.md` 的「改动清单（按层）」）
