# 执行计划：C1 字幕解析与媒体模型泛化

> 契约来源：父 `design.md` §4.1–§4.4（冻结）。局部设计：本任务 `design.md`。
> 顺序原则：**先纯新增、后可验证、最后接线**。每个阶段末尾都有可独立执行的验证命令。

## 阶段 0：共享类型（纯新增，不接线）

- [ ] `packages/core/src/index.ts`：加 `MediaKind`、`VIDEO_SONG_ID_PREFIX`、`isVideoSongId` / `stripMediaPrefix` / `mediaKindOfSongId`；`LyricLine` 加 `endTime?: number | null`。
- [ ] `packages/core/src/index.ts` 导出后 **`pnpm build`**（包间解析走 `dist`）。
- [ ] 验证：
  ```bash
  pnpm --filter @okashi/core run build
  pnpm typecheck
  ```

## 阶段 1：解析器（纯函数 + 单测先行）

- [ ] 把既有 LRC 实现从 `packages/lyric-parser/src/index.ts` **纯搬迁**到 `src/lrc.ts`，`index.ts` 改为再导出；导出名与签名一字不改。
- [ ] 新增 `src/subtitle/text.ts`（覆写标签剥离、新行归一、空白压缩）与 `src/subtitle/style-role.ts`（样式族判定表，见本任务 `design.md` §3）。
- [ ] 新增 `src/subtitle/ass.ts`（`Format:` 行驱动）与 `src/subtitle/srt.ts`（BOM 剥离、多行 cue 合并）。
- [ ] 新增 `src/subtitle/index.ts`：`detectSubtitleFormat` / `parseSubtitle`（输出 `lines` + `counts` + `timedCandidates`）。
- [ ] 写单测 `packages/lyric-parser/tests/subtitle.test.ts`，夹具**直接读 `resource/` 下那两份真实文件**（路径用相对仓库根解析）：
  - ASS：`Comment` 全排除；`Sign`/`Ruby`/`Credit` 全排除；`role='text'` 与 `role='translation'` 行数落进预期区间；无 `rawText` 含 `{` 或字面 `\N`。
  - ASS：把 `Format:` 行的字段顺序打乱，解析结果保持不变。
  - SRT：首条 `rawText` 不含 `\uFEFF`；条数正确；多行 cue 合并为含 `\n` 的单条；`(まひろ)` 保留。
- [ ] 验证：
  ```bash
  pnpm --filter @okashi/lyric-parser run build
  node node_modules/tsx/dist/cli.mjs --test "packages/lyric-parser/tests/*.test.ts"
  ```
- [ ] **回滚点 A**：此阶段只新增文件 + 纯搬迁，若解析器方向有误可直接丢弃 `src/subtitle/`。

## 阶段 2：schema 迁移（先能存，再能写）

- [ ] `packages/indexer/src/index.ts` 的 `ensureSchema()`：`PRAGMA table_info` → `ALTER TABLE song_lyrics ADD COLUMN media_kind …` / `song_state ADD COLUMN media_kind …`；建 `subtitle_source` 表。迁移幂等（重复调用无副作用）。
- [ ] 在两列旁加注释，写明「视频条目下 `lrc_path` = 字幕路径、`audio_path` = 视频路径」（ADR-0027 的落地说明）。
- [ ] 验证：对**已有** `data/okashi.sqlite` 跑一次只读路径（例如桌面端启动或 `pnpm dev:cli -- search 食べる`），确认旧库被平滑加上列、既有行 `media_kind` 全为 `'audio'`：
  ```bash
  node -e "const D=require('better-sqlite3');const d=new D('data/okashi.sqlite',{readonly:true});console.log(d.prepare(\"SELECT media_kind,count(*) FROM song_lyrics GROUP BY media_kind\").all())"
  ```

## 阶段 3：扫描与配对

- [ ] `scanner.ts`：`VIDEO_EXTENSIONS` / `SUBTITLE_EXTENSIONS`、`normalizeSubtitleLanguageSuffix()`、`pickPrimarySubtitle()`、`videoByBaseKey`、第三个配对循环、`StatJob.kind` 扩为 4 值、`ScanOutcome.subtitleSources`。
- [ ] `normalizeScanArgs` 支持 `videoDirs`；`SongFile` / `ScannedSong` 加 `mediaKind`。
- [ ] 单测 `packages/indexer/tests/subtitle-pairing.test.ts`（临时目录造文件，不碰真数据）：
  - `…[01]…chs.ass` + `…[01]…cht.ass` + `…[01]….mkv` → 1 个候选、首选 chs、落选 1 条；
  - 只有 `.srt` → 首选该 srt；
  - 字幕无同名视频 → 0 个候选；
  - 视频无字幕 → 0 个候选。
- [ ] 验证：
  ```bash
  pnpm --filter @okashi/indexer run build
  node node_modules/tsx/dist/cli.mjs --test "packages/indexer/tests/*.test.ts"
  ```

## 阶段 4：入库与增量

- [ ] `index.ts` 的解析入口按 `mediaKind` 分派：音频走 `parseLrcWithStats`，视频走 `parseSubtitle` 并只取 `role='text'` 的行。
- [ ] `upsertSongState` / `readSongStates` 带上 `media_kind`；视频条目的 `lrc_path`/`audio_path`/mtime/size 按父 `design.md` §2.2 写。
- [ ] 写 `subtitle_source`（首选 `is_primary=1`、落选 `is_primary=0`）；增删改时同步（视频被删则清该 `video_song_id` 的所有行）。
- [ ] 确认「变化判别」对字幕文件生效（改字幕 mtime → 该条目重跑）。
- [ ] `rebuild` 的清理路径不分媒体类型（一次清干净）。
- [ ] 验证（真数据，桌面端入口）：
  - 在设置里把 `F:\Videos\[SweetSub&VCB-Studio] Oniichan ha Oshimai! [Ma10p_1080p]` 加为视频目录 → 触发重建；
  - 查库断言 12 条 `media_kind='video'`、`subtitle_source` 24 行（12 primary chs + 12 non-primary cht）；
  - 抽查中文轨独有串零命中。

## 阶段 5：搜索与设置管线

- [ ] `packages/search`：`SearchHit` 加 `mediaKind`；`searchAny` 的 SELECT 带出 `sl.media_kind`；`groupSearchResults` 带 `mediaKind`。
- [ ] `apps/desktop/src/shared/types/search.ts`：`SearchHitItem` / `GroupedSearchResult` 同步加 `mediaKind`。
- [ ] `packages/cli`：`OKASHI_VIDEO_DIR`；`search` 打印媒体类型。
- [ ] `videoDirs` 全管线（本任务 `design.md` §6 的表格逐行走一遍）。
- [ ] `fileResolver.readLyricsMetadataFile` 加字幕分支（本任务 `design.md` §7）。
- [ ] 验证：
  ```bash
  pnpm build
  pnpm dev:cli -- search 可愛い        # 音频侧回归：结果与改动前一致
  pnpm dev:cli -- search <字幕里出现的日文词>   # 视频侧：命中并标出 video
  pnpm --filter @okashi/desktop build  # 唯一能编译 .vue 的门禁
  ```

## 阶段 6：文档与收尾

- [ ] `CONTEXT.md`：补 **媒体条目 / 媒体类型 / 字幕文件 / 字幕行**；在「字幕行」词条里写 `_Avoid_: 歌词句`。
- [ ] `docs/adr/0027-*`：媒体模型泛化（命名空间 + 判别列 + 复用歌词表 + 列名重载取舍 + 被否决的替代方案）。
- [ ] `docs/adr/0029-*`：字幕入库口径（Dialogue-only / 样式族判定 / 日语入索引中文作译文 / 解析层不做 ADR-0017 过滤）。
- [ ] `AGENTS.md` 验证要求补两条（字幕解析配对回归 + 重建提醒）。
- [ ] 全量门禁（父 `implement.md` 的门禁命令）跑一遍。

## 回滚点

| 位置 | 回滚方式 |
| --- | --- |
| 阶段 1 后 | 丢弃 `src/subtitle/`（纯新增） |
| 阶段 2 后 | `media_kind` 列留着无害（默认 `'audio'`）；`subtitle_source` 空表 |
| 阶段 3–4 后 | 清空视频目录设置 + 一次重建 → 音频侧完好 |
| 阶段 5 后 | 代码回滚；需要一次重建以清掉视频条目 |

## 提交前自查

- [ ] `git diff` 里 `packages/lyric-parser/src/lrc.ts` 只应有搬迁产生的 import/export 变化。
- [ ] 没有新增第三方依赖（`pnpm-lock.yaml` 的 diff 为空）。
- [ ] `LINE_TOKEN_KEY_PREFIX` 未改。
- [ ] `packages/jp-nlp/**` 的 `git diff` 为空。
