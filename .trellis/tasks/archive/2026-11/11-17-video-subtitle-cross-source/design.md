# 视频与字幕跨来源配对 — 技术设计

## 1. 设计目标

把视频条目拆成两个独立来源维度：

- **媒体来源**：本地视频文件，或 WebDAV 视频根中的远端文件。
- **文本来源**：本地字幕文件，或 WebDAV 字幕根中的远端字幕。

这两个维度只在“配对”时相交；媒体身份、播放取源、文本缓存与读取分别归属各自来源。不要让 WebDAV 字幕源污染视频播放分支，也不要让本地字幕假设媒体一定在本地。

远程音乐、Subsonic、Jellyfin、Emby、WebDAV 音频/歌词明确不做。

## 2. 领域与字段

### 2.1 来源角色

```ts
type WebDavRootRole = 'video' | 'subtitle';

interface WebDavSourceRoot {
  remotePath: string;
  enabled: boolean;
  /** 新配置必须显式提供；不做旧 roots 迁移。 */
  roles: WebDavRootRole[];
}
```

- 一个根可同时拥有 `video` 与 `subtitle`。
- 只允许这两种角色；WebDAV 来源至少有一个启用的根。
- 本地对应两组扫描根：`videoDirs`、`subtitleDirs`。

### 2.2 `song_state` 来源列

```sql
song_state.source_id       -- 媒体来源；本地视频为 NULL，WebDAV 视频为 sourceId
song_state.text_source_id  -- 文本来源；本地字幕为 NULL，WebDAV 字幕为 sourceId
```

`source_id` 语义不变，避免把所有读取点改成新名字；`text_source_id` 是新增列。两者可以相同、不同或分别为 `NULL`。

现有列继续使用：

| 列 | 本地视频 + 本地字幕 | 本地视频 + 远程字幕 | 远程视频 + 本地字幕 | 远程视频 + 远程字幕 |
| --- | --- | --- | --- | --- |
| `source_id` | NULL | NULL | 视频来源 | 视频来源 |
| `text_source_id` | NULL | 字幕后端来源 | NULL | 字幕后端来源（可不同于视频来源） |
| `media_path` | 本地视频路径 | 本地视频路径 | 远端视频路径 | 远端视频路径 |
| `text_path` | 本地字幕路径 | 字幕缓存路径 | 本地字幕路径 | 字幕缓存路径 |
| `remote_text_path` | NULL | 远端字幕路径 | NULL | 远端字幕路径 |

`media_etag` / `media_last_modified` 只服务远端视频；`text_etag` / `text_last_modified` / `text_content_hash` 只服务远端字幕。本地侧继续使用 mtime/size。

### 2.3 扫描产物

`SongFile` / `ScannedSong` 增加：

```ts
textSourceId?: string;
```

`sourceId` 仍表示媒体来源。`videoResolver` 只读 `source_id`；`fileResolver.resolveTextPath` 只读 `text_path`，因此两者不会互相误用。

## 3. 路径配置与解析

### 3.1 配置层

在 `@okashi/core` 的 `WorkspacePathSettings`、`RuntimeLibraryPaths`、`ResolvedWorkspacePaths` 增加 `subtitleDirs`。

解析优先级与 `lyricsDirs` 同构：

```text
runtime.subtitleDirs
→ settings.subtitleDirs
→ OKASHI_SUBTITLE_DIR
→ []
```

- `runtime.subtitleDirs` 为 `null` 表示未覆盖；显式数组按运行时值使用。
- `subtitleDirs` 缺省为空；不把 `videoDirs` 复制成字幕根。视频同目录字幕由配对兜底处理。
- `subtitleDirs` 只做绝对路径 + 可访问校验；不检查目录内是否已有 `.ass` / `.srt`（视频目录本身允许为空，字幕可能稍后补）。
- 设置页字幕文件夹初始为空；扫描器的“视频同目录兜底”始终存在，因此空字幕列表不会关闭同目录字幕。

### 3.2 路径透传

以下链路必须同步加入 `subtitleDirs`，禁止只在 UI 或只在 indexer 单点生效：

```text
data/settings.json
→ @okashi/core resolveWorkspacePaths
→ apps/desktop workspaceConfig.getWorkspacePaths
→ /api/settings GET/POST
→ libraryIndexer.requestRebuild / buildIndexTaskRequest
→ indexWorker request
→ SqliteIndexer options
→ scanLibrary
```

同时更新：

- `setRuntimeLibraryPaths`
- `saveSettingsJson`
- `validateLibraryPaths`
- watcher 启动根（本地字幕根需要 `fs.watch`）
- CLI 的 `getWorkspacePaths` 与 index/rebuild 调用

## 4. 扫描架构

### 4.1 核心问题

当前 `scanLibrary` 与 `scanWebDavVideoSources` 各自配对：前者只看到本地视频/字幕，后者只看到远端视频/字幕。跨来源组合要求一个视频能看到所有本地/远端字幕候选，否则会出现：

- 本地视频已配同目录字幕，但远端字幕文件夹里还有一份更高优先级的字幕；
- 远端视频没有远端字幕，却有一份匹配的本地字幕；
- 同一个字幕候选被两套配对逻辑各选一次。

必须收敛为**一套候选枚举 + 一套配对实现**。

### 4.2 模块边界

新增/重构为以下职责：

```text
packages/indexer/src/scanner.ts
  - 基名、语言后缀、首选字幕比较、pairVideoCandidates()（纯函数，不认识本地/WebDAV）
  - collectLocalVideoCandidates()：从 videoDirs / subtitleDirs 收集本地候选，按最长前缀选根
  - 保留音频扫描/配对与公共 API；本地视频与远端共用同一 pairVideoCandidates()

packages/indexer/src/webdav/candidates.ts
  - 从 WebDAV 来源收集远端视频与字幕候选
  - 只返回路径、角色、最具体根与 sourceRank，不配对

packages/indexer/src/videoScan.ts
  - 合并本地/远端视频与字幕候选
  - 应用来源优先级并配对
  - stat 本地文件、缓存远端首选字幕
  - 返回 ScannedSong[] + SubtitleFileRecord[]
```

实际实现把 pairing 与本地候选收集留在 `scanner.ts`（不新增 `video/` 目录），
`webdav/candidates.ts` 只 import `scanner.ts` 的纯函数；`videoScan.ts` 在二者之上做合并，
因此依赖方向仍是 `scanner → webdav/candidates → videoScan`，没有循环。

### 4.3 统一扫描流程

`SqliteIndexer.runScan()`：

1. 本地候选：音频、歌词、视频、字幕。
2. WebDAV 候选：视频根、字幕根。
3. 音频按既有歌词优先逻辑配对（不变）。
4. 视频按本文 §5 的媒体优先逻辑配对。
5. 本地 stat；远端视频用 PROPFIND 的 size/ETag/Last-Modified；远端首选字幕读取并缓存。
6. 合并 `ScannedSong`，按 `songId` 排序。
7. 返回：
   - `unavailableDirs`：本地不可用根
   - `unavailableMediaSourceIds`：媒体侧不可用 WebDAV 来源
   - `unavailableTextSourceIds`：文本侧不可用 WebDAV 来源

为了不重复遍历本地根，统一扫描层先用 `resolveRootUsages` 合并 `audioDirs / lyricsDirs / videoDirs / subtitleDirs`；音频与视频共享同一份根文件列表。WebDAV 每个来源的每个启用根只 PROPFIND 一次，再按角色分类文件。

## 5. 配对算法

### 5.1 候选分类

视频候选：

```ts
interface VideoCandidate {
  songId: string;
  mediaPath: string;          // 本地绝对路径或远端路径
  mediaSourceId?: string;     // 本地缺省
  baseKey: string;            // 相对所属视频根
  sourceOrder: number;        // 本地/远端来源的稳定顺序
  root: string;
}
```

字幕候选：

```ts
interface SubtitleCandidate {
  textPath: string;           // 本地路径；远端候选在缓存后赋值
  remoteTextPath?: string;
  textSourceId?: string;
  baseKey: string;
  format: 'ass' | 'srt';
  langSuffix: string | null;
  sourceRank: number;         // 显式字幕来源优先级
  fallbackOnly: boolean;      // 视频根自己的同目录字幕
  root: string;
}
```

### 5.2 基名必须按角色选择最具体根

一个文件可能同时位于父级视频根和嵌套字幕根。例如：

```text
/Media/Show/01.mkv
/Media/Subtitles/Show/01.ass
video root = /Media
subtitle root = /Media/Subtitles
```

字幕文件的基名必须相对 `subtitle` 根计算为 `Show/01`，不能相对 `/Media` 计算成 `Subtitles/Show/01`。因此收集候选时：

- 视频：选择包含该文件的**最长前缀** video 根。
- 显式字幕：选择包含该文件的**最长前缀** subtitle 根；若同时被视频根覆盖，显式字幕根优先。
- 同目录兜底字幕：只在视频自己的媒体根下查找，并相对该视频根计算基名。

禁止用“遍历到该文件时正在处理的根”作为唯一基名；那会在嵌套根下产生错误相对路径。

### 5.3 选择顺序

对每个视频：

1. 收集所有 `baseKey` 相同的显式字幕候选（本地 `subtitleDirs` + WebDAV `subtitle` 根）。
2. 若存在显式候选：取 `sourceRank` 最小的来源；只在同一来源内用 `pickPrimarySubtitle()` 选首选。来源优先级高于格式/语言优先级。
3. 若没有显式候选：取该视频媒体根内的同目录字幕候选，按既有格式/语言规则选首选。
4. 仍没有：该视频不产生条目。

`sourceRank` 构造：

```text
本地 subtitleDirs:        0 .. L-1（按用户顺序）
WebDAV subtitle roots:    L .. L+R-1（来源顺序 → 根顺序）
同目录兜底:               fallbackOnly（不参与显式排名）
```

同一视频下可能同时存在本地与远端候选；一个字幕也可以被多个视频使用（例如同一路径的本地视频与远端视频各产生一个条目）。

### 5.4 配对实现

`pairVideoCandidates(videos, subtitles)`：

- 以 `songId` 作为视频唯一键；本地/远端同基名视频不被合并。
- 按 `baseKey` 建字幕索引。
- 每个视频独立选择 primary，返回 `{ video, primary, subtitles }`。
- 不假设 `baseKey → 单个视频`；现有 `pairVideoFiles` 的 Map 假设必须移除。
- 对字幕候选按 `sourceRank`、格式/语言、路径字典序稳定排序，保证重复扫描结果一致。

### 5.5 远端首选字幕缓存

- 只为每个视频的 `primary` 下载字幕；落选远端字幕只写诊断元数据，不读取正文。
- 缓存键包含 `textSourceId + remotePath + ETag/Last-Modified/size` 或内容哈希。
- 缓存目录：`data/webdav-cache/<textSourceId>/`。
- 若首选远端字幕读取失败：
  1. 标记 `textSourceId` 为不可用；
  2. 尝试同一视频的下一个候选（按优先级）；
  3. 全部失败时，新条目跳过；已有条目由删除豁免保留。

## 6. 数据库与索引

### 6.1 schema

`ensureSchema()` 增加幂等补列：

```sql
ALTER TABLE song_state ADD COLUMN text_source_id TEXT;
CREATE INDEX IF NOT EXISTS idx_song_state_text_source
  ON song_state(text_source_id);
```

沿用 ADR-0030 的 `PRAGMA table_info` + 按需 `ALTER TABLE`，不重建数据库。

### 6.2 读写

- `SongState` / upsert / select 增加 `textSourceId`。
- `songStateChanged` 比较 `sourceId`、`textSourceId`、`remoteTextPath`、媒体/文本 validators 与文本内容哈希。
- `hasRemoteChangeValidator` 分侧判断：

```ts
const mediaOk = !song.sourceId || Boolean(song.mediaEtag || song.mediaLastModified);
const textOk = !song.textSourceId || Boolean(song.textEtag || song.textLastModified);
return mediaOk && textOk;
```

- 文本读取熔断只看文本侧：`if (!song.textSourceId) circuit…`，不要把 `sourceId` 当作“本地文本”的判据。
- `isExemptFromRemoval` 分侧判断：

```ts
mediaUnavailable = sourceId
  ? unavailableMediaSourceIds.includes(sourceId)
  : unavailableDirs.some(root => isPathUnderRoot(mediaPath, root));
textUnavailable = textSourceId
  ? unavailableTextSourceIds.includes(textSourceId)
  : unavailableDirs.some(root => isPathUnderRoot(textPath, root));
return mediaUnavailable || textUnavailable;
```

### 6.3 来源移除

把 `deleteWebDavVideoSource` 改为语义准确的 `deleteWebDavSource`：

```sql
SELECT song_id FROM song_state
WHERE source_id = ? OR text_source_id = ?;
```

随后删除对应 `song_lyrics` / `lyric_tokens` / `song_subtitles` 行与 `webdav-cache/<sourceId>`。本地视频如果因此失去字幕，重建时按剩余候选重新配对；没有候选则不产生条目。

## 7. WebDAV 扫描

### 7.1 来源与根

- 项目未发布，`roots` 直接采用新形状：每项必须带 `roles`；不读取、不迁移旧的无 roles roots。
- 同一根同时有 `video` 和 `subtitle` 时，文件按扩展名分类：
  - `.mkv` / `.mp4` → 视频候选
  - `.ass` / `.srt` → 字幕候选（既是视频根又是字幕根时，字幕按显式候选处理）
- 只枚举启用根；`source.roots` 为空或全部禁用时来源不参与扫描。
- 视频根的文件仍可产生同目录字幕兜底候选；字幕根只产生显式字幕候选，不产生视频。

### 7.2 枚举与缓存

- 每个来源的每个启用根只 `PROPFIND Depth: 1` 递归一次；按路径去重。
- 角色判定与基名选择按 §5.2 的最长前缀规则。
- 远端视频只保存 PROPFIND 元数据，不下载视频字节。
- 远端首选字幕走现有 `WebDavClient.readText()` 与缓存写入；不把正文放进 DB，`text_path` 指向缓存文件。
- 远端来源不可达时返回不可用集合；不要抛整轮失败。

## 8. API / UI

### 8.1 API

`GET /api/settings` 增加 `subtitleDirs`；`POST /api/settings/library` 接受 `subtitleDirs` 并透传给重建编排。

`WebDavSourceView` / `WebDavSourceInput` 的 roots 增加 `roles`；`WebDavSourceStatusView.roots` 增加 `roles` 以便 UI 展示。旧请求没有 `roles` 时按 `['video']` 归一化。

### 8.2 设置页

- 本地视频卡片改为两列/两组列表：
  - 视频根目录
  - 字幕文件夹
- 文案明确：“字幕文件夹未配置时仍读取视频同目录字幕”。
- WebDAV 来源卡片摘要显示视频根/字幕根数量。
- WebDAV 目录选择弹窗增加“添加为：视频根 / 字幕根”的选择；同一路径重复选择时合并角色。
- 编辑已有来源时，根条目显示角色标签；移除一个角色不等于删除另一个角色。
- 媒体库摘要增加字幕文件夹数量；`libraryDirty` 覆盖 `subtitleDirs` 与 WebDAV roles 的修改。

涉及文件（规划时列出，实施时以实际依赖为准）：

```text
apps/desktop/src/shared/types/webdav.ts
apps/desktop/src/renderer/components/WebDavSourcesPanel.vue
apps/desktop/src/renderer/components/settings/SettingsLibrarySection.vue
apps/desktop/src/renderer/composables/useSettings.ts
apps/desktop/src/renderer/composables/useUiPreferences.ts
apps/desktop/src/renderer/composables/useViewBindings.ts
apps/desktop/src/renderer/views/SettingsView.vue
apps/desktop/tests/settings-library-*.test.mjs
```

## 9. 升级方式与回滚

- 项目未发布，不写旧配置/旧索引兼容代码：`subtitleDirs` 缺省为空，WebDAV roots 必须带 `roles`，旧开发配置重新添加/保存即可。
- `text_source_id` 直接进入 `song_state` 新 schema；旧开发索引库可直接删除后重建，不写兼容分支。
- 远程音乐/Subsonic 不进入本期 schema、API 或 UI。
- 回滚代码时可以直接回退到旧版本；开发数据按旧版本重新配置/重建。
- 需要一次全新重建来生成新配对结果；提醒用户执行“保存并重建”。

## 10. 风险与取舍

| 风险 | 处理 |
| --- | --- |
| 本地/远端分别配对造成两套真相 | 统一候选枚举 + 单一 `pairVideoCandidates`；见 §4 |
| 嵌套根产生错误 baseKey | 按角色选最长前缀根；见 §5.2 |
| 本地视频 + 远程字幕时误走视频 WebDAV 分支 | `source_id` 保持 NULL；文本来源放 `text_source_id` |
| 远端字幕源不可用误删条目 | 分侧删除豁免；见 §6.2 |
| 字幕根为空时用户误以为同目录字幕关闭 | 设置页文案明确“同目录字幕始终兜底”；`subtitleDirs` 只表示额外字幕文件夹 |
| WebDAV 根重复枚举/限流 | 每来源每根只列一次；视频与字幕共享文件列表 |
| 远端首选字幕失败 | 标记来源不可用并尝试下一候选；已有条目保留 |

## 11. 文档

实现时同步更新：

- `CONTEXT.md`：把“扫描根”从音频/歌词/视频扩为四类；把“WebDAV 视频来源”升级为“WebDAV 来源”，说明视频根/字幕根；补充“视频字幕来源优先级”术语。
- 新增 ADR（按现有编号顺延）：记录“WebDAV 只做视频媒体源、字幕文本跨来源、媒体/文本 source 分离、统一配对”的决策与否决方案。
- `DESIGN.md`：媒体库设置页的来源卡片与列表描述。
- `.agents/skills/project-verify/references/desktop-index.md`：加入字幕根 / roles 的 WebDAV 回归项。
- `change-log/`：按实际版本在实现完成时补一条行为变更记录。
