# 技术设计：批次 B —— schema 标识符改名与幂等迁移

> 父任务：`.trellis/tasks/09-19-index-schema-naming`
> 冻结形状：父 `design.md` §3.1（目标名）/ §3.2（迁移语句）/ §3.3（三层落点）
> 本文件只写**本批次的具体改动地图**与迁移实现细节。

## 1. 改动地图（含实测行号，`dist` 除外）

### 1.1 `packages/core`（无改动）

`MediaKind` / `MEDIA_KINDS` / `VIDEO_SONG_ID_PREFIX` 系列**都不变** —— 列名与 songId 命名空间是两件事。
`video:` 前缀的往返行为由批次 A 的契约测试锁住，本批次不得触碰。

### 1.2 `packages/indexer/src/scanner.ts`

| 行 | 现状 | 改为 |
| --- | --- | --- |
| `29` / `31` | `lrcPath` / `audioPath`（`SongFile` 形态） | `textPath` / `mediaPath` |
| `39` / `41` | `lrcMtimeMs` / `audioMtimeMs` | `textMtimeMs` / `mediaMtimeMs` |
| `50` | `export interface SubtitleSourceRecord` | `SubtitleFileRecord` |
| `70` | `subtitleSources: SubtitleSourceRecord[]` | `subtitleFiles: SubtitleFileRecord[]` |
| `276-277` | `normalizeSongId(rootDir, lrcPath)` 的形参名 | `textPath` |
| `501-502` / `556-557` / `587-590` / `637` / `643` / `702-703` / `705-706` / `713` | 同上各字段读写 | 同步改名 |
| `719-720` | `subtitleSources` 局部变量与返回 | `subtitleFiles` |
| `735` / `780` | `Promise<SubtitleSourceRecord[]>` / `const records: SubtitleSourceRecord[]` | `SubtitleFileRecord` |

⚠️ `:637` 的 `filePath: candidate.lrcPath` 与 `:643` 的 `filePath: candidate.audioPath` **只改取值来源**，
`StatJob.filePath` 本身不改名（它是中性字段）。

⚠️ `:636` / `:642` 的 `jobKind` 已在批次 A 改完，本批次不动。

### 1.3 `packages/indexer/src/index.ts`

| 行 | 现状 | 改为 |
| --- | --- | --- |
| `25` | `import { ... type SubtitleSourceRecord }` | `SubtitleFileRecord` |
| `67-68` / `75` | `lrcMtimeMs` / `audioMtimeMs` | `textMtimeMs` / `mediaMtimeMs` |
| `89-93` / `236` / `347` / `382` / `493` | `groupSubtitleSourcesBySong` / `subtitleSourcesBySongId` 命名 | `groupSubtitleFilesBySong` / `subtitleFilesBySongId`（连带注释里的 `subtitle_source` 表名） |
| `104-107` | `isExemptFromRemoval` 的 `Pick<SongState, 'lrcPath' \| 'audioPath'>` 与注释「ADR-0027 §3 的列名重载」 | `'textPath' \| 'mediaPath'`；**注释改写**（重载已不存在） |
| `410-414` | 增量变更判定比较的四个字段 | 同步改名 |
| `483-484` | 时长/大小复用判定 | 同步改名 |
| `571-605` | `circuit.isTripped(song.lrcPath)` / `readFile(song.lrcPath)` 等 6 处 | `song.textPath` |
| `825-834` | `SELECT song_id, lrc_path, audio_path, ...` 与行类型 | 新列名 |
| `845-849` | 映射到 `lrcPath` / `audioPath` / `lrcMtimeMs` / `audioMtimeMs` | 新属性名 |
| `862-869` | `INSERT INTO song_state (...)` 与 `ON CONFLICT ... excluded.*` | 新列名 |
| `877-881` | `.run(...)` 的实参顺序 | 只改属性访问 |
| `890-914` | `upsertSubtitleSources` 的入参类型、`DELETE FROM subtitle_source WHERE video_song_id = ?`、`INSERT INTO subtitle_source (video_song_id, path, ...)` | 表名 `song_subtitles`、列名 `song_id` / `subtitle_path`；函数名 `upsertSubtitleFiles` |
| `941-966` | `backfillDurations` 的 `SELECT s.song_id, s.audio_path` 与 5 处 `row.audio_path` | `media_path` |
| `1224-1227` | `CREATE TABLE song_state` 的四列定义 | 新列名 |
| `1236-1240` | 列旁「语义重载」注释块 | **整体改写**：说明这四列的中性语义 + 指向 ADR-0030（批次 A 已加的「改名在批次 B」提示在此处收获） |
| `1265-1273` | `CREATE TABLE subtitle_source` 与复合主键 | `CREATE TABLE song_subtitles`；列 `song_id` / `subtitle_path`；`PRIMARY KEY (song_id, subtitle_path)` |
| `276` / `295` | `DELETE FROM subtitle_source;` / `... WHERE video_song_id NOT IN (...)` | 表名与列名 |
| `432` / `894` | `DELETE FROM subtitle_source WHERE video_song_id = ?` | 同上 |

**`backfillDurations` 的副产物（不改，但要记录）**：它不过滤 `media_kind`，改名后 `SELECT … s.media_path`
会让「拿视频文件喂 `music-metadata`」这件事在代码里**变得显眼**（原来藏在 `audio_path` 这个说谎的名字下）。
行为与改动前完全一致，**不修**；父任务在 change-log 的已知遗留里记一条。

### 1.4 `apps/desktop/src/main/services/songLibraryService.ts`

| 位置 | 改动 |
| --- | --- |
| `:207` 附近 | `ensureSongMetadataColumns(db)` 内**增**迁移（读路径自愈点，见 §2.2） |
| `:217-223` | `SELECT ... audio_path ...` → `media_path`；`mediaKindFilter` 逻辑不变 |
| 文件内其余 `audio_path` 引用 | 同步改名 |

### 1.5 `apps/desktop/src/main/services/fileResolver.ts`

- `resolveLyricsPath` → `resolveTextPath`（`SELECT lrc_path` → `text_path`）。
- `resolveAudioPath`：**函数名不改**，`SELECT audio_path` → `media_path`（`media_kind <> 'video'` 守卫不变）。
- `resolveSongMediaKind` / `hasColumn`：改为双名兜底（§2.3）。

### 1.6 `apps/desktop/src/main/services/videoResolver.ts`

- `resolveVideoPath`：`SELECT audio_path` → `media_path`；`resolveVideoPath` 名字不改。
- `hasColumn` 同 §2.3。

### 1.7 其余同步点

`apps/desktop/src/main/handlers/mediaHandlers.ts`、`apps/desktop/src/main/index.ts`、
`apps/desktop/src/renderer/composables/useSongList.ts`、`apps/desktop/src/renderer/composables/useUiPreferences.ts`
（后两者是 `lrcPath`/`audioPath` 属性的消费方）。

## 2. 迁移实现

### 2.1 语句形状

```ts
// 表改名（必须在列改名之前）
if (hasTable(db, 'subtitle_source') && !hasTable(db, 'song_subtitles')) {
  db.exec('ALTER TABLE subtitle_source RENAME TO song_subtitles;');
}

// 列改名（对每一对 old/new 独立判断，双向可重入）
const songStateCols = new Set(db.prepare('PRAGMA table_info(song_state)').all().map((c) => c.name));
for (const [oldName, newName] of [
  ['lrc_path', 'text_path'],
  ['audio_path', 'media_path'],
  ['lrc_mtime_ms', 'text_mtime_ms'],
  ['audio_mtime_ms', 'media_mtime_ms']
] as const) {
  if (songStateCols.has(oldName) && !songStateCols.has(newName)) {
    db.exec(`ALTER TABLE song_state RENAME COLUMN ${oldName} TO ${newName};`);
  }
}

// song_subtitles 的两列同理（video_song_id → song_id、path → subtitle_path）
```

⚠️ 硬编码的列名字符串是**白名单豁免**：grep 断言允许旧名只出现在这里。
⚠️ 「表改名必须在列改名之前」写进注释 —— 顺序反了会打在一个随后被改名的表上。

### 2.2 三层落点

| 层 | 落点 | 必要性 |
| --- | --- | --- |
| ① 读路径自愈 | `songLibraryService.ensureSongMetadataColumns` | `ensureSchema()` 只在 indexer 跑（`index.ts:253/390/524/1011`），而读路径是只读的、**可能先于任何一次索引**。缺这层 = 用户升级后打开应用就查不到歌 |
| ② 写路径权威 | `indexer.ensureSchema()` | 任何一次 rebuild / index 后 schema 必定收敛 |
| ③ 只读兜底 | `fileResolver.hasColumn` / `videoResolver.hasColumn` | 迁移失败 / 库只读时的第二道防线 |

### 2.3 双名兜底的形状

读取路径类列时按「新名优先 → 旧名兜底」：

```ts
const textColumn = hasColumn(db, 'song_state', 'text_path') ? 'text_path' : 'lrc_path';
const row = db.prepare(`SELECT ${textColumn} AS p FROM song_state WHERE song_id = ? LIMIT 1`).get(songId);
```

列名来自**内部白名单**（不是用户输入），无注入面。
保留既有 `hasColumn(db, 'song_state', 'media_kind')` 兜底（老库缺列时不可能有视频条目）。

### 2.4 过渡态待办

③ 的旧名分支在**下一次任意索引运行后**必定失效（库已收敛）。必须在 change-log 的已知遗留里留一条，
否则它会变成 `docs/glossary.md` 说的那种「考古层」。

## 3. 契约测试

| 测试 | 落点 |
| --- | --- |
| `song_state` 列名清单 | `packages/indexer/tests/indexer.test.ts:302-342`（既有「schema 黄金主」，升级为新列名） |
| `song_subtitles` 列名清单 | 同上（既有条目已含 `subtitle_source` 7 列，同步改名） |
| 迁移幂等 | 新增：建旧 schema → 迁移 → 断言列名；再迁移一次 → 断言不变 |
| 反向可重入 | 新增：建新 schema → 手工 RENAME 回旧名 → 走双名兜底断言仍可读 |
| `media_kind` 取值域 | 沿用批次 A 的 `packages/core/tests/` 断言，**不新写** |

## 4. 风险

| 风险 | 缓解 |
| --- | --- |
| 漏改一处 → **静默零命中**（不报错） | 三份 schema 拷贝逐处点名 + 列名清单断言 + grep 断言 |
| 「新代码 + 未迁移旧库」窗口 | 读路径自愈点 + 双名兜底 |
| 表改名与列改名顺序写反 | 顺序写进注释 + 幂等测试覆盖「表名已是新名但列名还是旧名」的中间态 |
| 真实库迁移不可逆 | B0 强制备份；M1 用备份库演练 |
| `backfillDurations` 拿视频文件喂 music-metadata 被误当 bug 修 | 父任务 change-log 记一条；行为与改动前一致 |
| 触碰 `fileResolver` / `useLyricsTimeline` 敏感区 | 只做「改名 + 探针」，不改重试结构、不改触发点 |
| `.vue` 改动无门禁覆盖 | 实机走查为唯一验收 |

## 5. 回滚

- 代码：`git revert` **不够** —— 库已改名，旧代码读不到列。
- 两条退路：① 反向 RENAME（迁移双向可重入，逐对反过来跑）；② 重建索引库（丢 `duration_sec` 回填）。
- 必须写进 `change-log/0.30.0.md` 的「升级注意」。
