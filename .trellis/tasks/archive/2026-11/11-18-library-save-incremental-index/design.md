# 媒体库目录保存改为增量索引 — 技术设计

## 1. 目标与不变量

本设计只改变「保存媒体库目录」的编排：从 `rebuild()` 改为 `index()`，并把全量重建收口到
分词词典页底部的低强调维护入口。索引器内部的扫描、配对、token、删除豁免算法保持不变。

不变量：

1. 目录保存不得清空 `song_lyrics` / `lyric_tokens` / `song_state` / `song_subtitles`。
2. 未变歌曲的 `duration_sec`、`first_seen_at`、歌词行与 token 不得被重写。
3. 词典待生效（`desired !== effective`）时不得运行 `index()`；否则会把新词典口径写进旧库。
4. 重建仍是词典切换、解析口径升级、schema 回填与索引修复的唯一收敛手段。
5. 媒体库页只有一个保存主操作；重建不在媒体库页与保存并排出现。
6. 扫描范围仍是当前配置的全部根；本任务不实现根级增量。
7. 索引库 schema、`@okashi/indexer` 的公开语义、CLI 行为均不改变。

## 2. 现状与目标链路

### 2.1 现状

```
useSettings.applyLibraryPath
  → POST /api/settings/library
  → settingsHandlers.handleSettingsLibraryRequest
  → libraryIndexer.requestRebuild(paths)
      保存路径 → 停 watcher → rebuild worker（清表 + 全量逐曲重写）
```

`handleSettingsLibraryRequest` 当前在 `rebuildInProgress || autoIndexInProgress` 时直接 409。
`/api/settings/rebuild-status` 只返回重建状态，renderer 也只按 `isRebuilding` 轮询。

### 2.2 目标

```
useSettings.applyLibraryPath
  → POST /api/settings/library
  → settingsHandlers.handleSettingsLibraryRequest
  → libraryIndexer.requestLibraryApply(paths)
      保存路径 / 运行时 / watcher
      ├─ 词典待生效 → 标记 pending，返回 deferred-rebuild
      └─ 否则 → scheduleAutoIndex('settings-save', { immediate: true })
                 → 当前 index 结束后合并再跑一轮

分词词典页底部索引重建入口 / 待重建横幅动作
  → POST /api/settings/rebuild
  → settingsHandlers.handleSettingsRebuildRequest
  → libraryIndexer.requestRebuildCurrent()
      → 现有 requestRebuild(paths) / rebuild worker
```

## 3. 主进程服务设计

### 3.1 词典待生效判定

在 `workspaceConfig.ts` 增加单一判定：

```ts
export async function hasPendingDictionaryRebuild(): Promise<boolean>;
```

实现只读一次 `tokenizerDictionary` 设置，用现有 `resolveJaDictKind` / `resolveZhDictKind`
分别取 `prefer: 'desired'` 与 `prefer: 'effective'`，比较两侧。不得在 renderer 或其他服务里
再写一份 desired / effective 比较。

### 3.2 `requestLibraryApply`

新增导出：

```ts
export type LibraryApplyMode = 'index' | 'deferred-rebuild';

export interface LibraryApplyResult {
  mode: LibraryApplyMode;
  deferredReason?: 'dictionary-rebuild-required';
}

export async function requestLibraryApply(paths: {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs?: string[];
  subtitleDirs?: string[];
  webdavConnections?: WebDavRootUpdateInput[];
}): Promise<LibraryApplyResult>;
```

顺序：

1. `prepareRootUpdates` → `setRuntimeLibraryPaths` → `commitRootUpdates` → `saveSettingsJson`
   （与现有 `requestRebuild` 的保存顺序一致）。
2. 停旧 watcher，按新路径启动 watcher。启动失败只写 `watcherError`，不回滚已保存配置。
3. `hasPendingDictionaryRebuild()`：
   - `true`：`autoIndexPending = true`、`indexDeferredReason = 'dictionary-rebuild-required'`，
     返回 `{ mode: 'deferred-rebuild', deferredReason: ... }`；不启动 index。
   - `false`：清空 `indexDeferredReason`，立即 `scheduleAutoIndex('settings-save', { immediate: true })`，
     返回 `{ mode: 'index' }`。

`requestRebuild` 的保存段抽成共享 helper，避免 `requestLibraryApply` 与 `requestRebuild`
出现两份「运行时 + settings + WebDAV 根」写入顺序。

### 3.3 索引排队与合并

扩展现有 `scheduleAutoIndex`：

```ts
scheduleAutoIndex(reason: string, options?: { immediate?: boolean })
```

- 仍先设 `autoIndexPending = true`。
- `rebuildInProgress` 时只保留 pending，不排定时器。
- `immediate` 时清掉防抖定时器并直接 `triggerAutoIndexNow()`；否则维持现有 2s 防抖。
- `triggerAutoIndexNow` 已有 `autoIndexInProgress` 守卫；运行中的任务在 `finally` 里
  `if (autoIndexPending) scheduleAutoIndex('pending-change')`，天然实现「当前任务结束后再跑一轮」。

`triggerAutoIndexNow` 新增词典守卫：

```ts
if (await hasPendingDictionaryRebuild()) {
  autoIndexPending = true;
  indexDeferredReason = 'dictionary-rebuild-required';
  return;
}
```

守卫放在 `autoIndexInProgress = true` 之前，避免把 deferred 记成一次失败索引。

### 3.4 重建成功后的 pending 索引

当前 `launchLibraryRebuildTask` 在 `finally` 里无条件根据 `autoIndexPending` 排索引。
若重建失败且词典仍待生效，这会制造一次混合口径索引。改为：

- `launchLibraryRebuildTask` 维护 `rebuildSucceeded`（`commitTokenizerDictionaryEffective`、
  `initializeServices`、watcher 重启全部成功后才置 true）。
- `finally` 只在 `rebuildSucceeded && autoIndexPending` 时 `scheduleAutoIndex('rebuild-finished')`。
- 失败时保留 `autoIndexPending` 与 `indexDeferredReason`；下一次成功重建或显式保存再消费。

### 3.5 显式重建入口

新增：

```ts
export async function requestRebuildCurrent(): Promise<void>;
```

读取 `getWorkspacePaths()` 的当前四类本地路径，调用现有 `requestRebuild`。WebDAV 根不传，
由 `prepareRootUpdates(undefined)` 读取当前已保存连接；不经过 renderer 重发路径。

`requestRebuild` 增加 `if (rebuildInProgress) throw` 防御；HTTP 层仍需先做 409。

### 3.6 状态快照

`getStatusSnapshot()` 保留既有字段，新增：

```ts
indexDeferredReason: '' | 'dictionary-rebuild-required';
lastIndexError: string;
```

`getRebuildStatusSnapshot()` 新增：

```ts
indexInProgress: boolean;   // 复用 autoIndexInProgress
indexPending: boolean;      // 复用 autoIndexPending
indexDeferredReason: '' | 'dictionary-rebuild-required';
lastIndexSummary: IndexSummaryState | null;
lastIndexError: string;
```

既有 `rebuildInProgress` / `rebuildProgress` 字段名与语义不变。`lastIndexError` 与
`watcherError` 分离：前者是索引任务失败，后者是目录监听失败。

## 4. HTTP 契约

### 4.1 `POST /api/settings/library`

- 运行中检查改为只看 `rebuildInProgress`：
  - 重建中 → 409 `{ error: 'Rebuild in progress' }`；
  - 索引中 → 允许进入保存流程。
- 成功响应保持现有路径字段，新增：

```json
{
  "success": true,
  "mode": "index",
  "deferredReason": null,
  "audioDirs": [],
  "lyricsDirs": [],
  "videoDirs": [],
  "subtitleDirs": []
}
```

词典待生效时 `mode: "deferred-rebuild"`、`deferredReason: "dictionary-rebuild-required"`。

### 4.2 `POST /api/settings/rebuild`

- 无请求体。
- `rebuildInProgress` 或 `autoIndexInProgress` 时 409；索引任务不能被 `rebuild` 抢占。
- 成功 200 `{ success: true }`，重建通过既有状态端点轮询。
- `requestRebuildCurrent` 抛错时 500，并写明确错误体。

### 4.3 `GET /api/settings/rebuild-status`

保留现有字段，新增 `indexInProgress`、`indexPending`、`indexDeferredReason`、
`lastIndexSummary`、`lastIndexError`。renderer 仍用同一端点，不新增第二套进度机制。

## 5. Renderer 设计

### 5.1 `useSettings`

新增状态：

```ts
isIndexing: Ref<boolean>;
indexPending: Ref<boolean>;
indexDeferredReason: Ref<'' | 'dictionary-rebuild-required'>;
lastIndexError: Ref<string>;
isApplyingLibrary: Ref<boolean>;
libraryNotice: Ref<string>;
```

`applyRebuildStatus` 应用新字段。轮询条件改为
`isRebuilding || isIndexing || indexPending`，任一为真就续轮询。

`applyLibraryPath()`：

- 只在 `isRebuilding` 时提前返回；索引中允许保存。
- `isApplyingLibrary = true`；POST 成功后按 `mode` 设置 `libraryNotice`：
  - `index`：`'已保存，正在索引…'`
  - `deferred-rebuild`：`'路径已保存；词典待重建，重建完成后会自动索引新目录。'`
- 成功后清草稿；失败保留草稿并走现有错误文案。
- `finally` 重新 `loadRebuildStatus()` 并按需启动轮询。

新增 `rebuildLibraryIndex()`：

- `isRebuilding` 时直接返回；`isIndexing` 时设置错误提示「索引进行中，请完成后再重建」。
- `isRebuilding = true` 作为提交中的本地锁，POST `/api/settings/rebuild`；失败时回读状态并报错。

### 5.2 媒体库页

`LibrarySaveBar.vue` props：

```ts
summary: string;
isRebuilding: boolean;
isIndexing: boolean;
indexPending: boolean;
indexDeferredReason: '' | 'dictionary-rebuild-required';
isApplying: boolean;
notice: string;
onApply: () => void;
```

行为：

- 仍只有一个按钮，文案恒为「保存并索引」（重建中显示「重建中…」，但该状态来自别处）。
- 仅 `isRebuilding || isApplying` 时禁用；索引中允许再次保存并排队。
- 状态行优先级由 `utils/librarySaveStatus.ts` 的单一函数决定：
  重建中 → 保存中 → 索引中 → 词典延迟 notice → 等待当前任务结束后自动索引 → notice → 目录摘要。

`SettingsLibrarySection.vue` 更新说明文案：
「目录修改后保存并索引；需要全量重建时前往词典页底部的重建入口」。

### 5.3 分词词典页

`SettingsView` / `SettingsDictionarySection` / `TokenizerDictionaryPanel` 增加：

```ts
isIndexing: boolean;
onRebuildLibraryIndex: () => void;
```

`TokenizerDictionaryPanel.vue`：

- 在词典列表底部增加一条低强调 footer，以上分隔线隔开：说明文案覆盖词典切换、索引规则升级、
  schema 回填、索引异常修复；右侧提供 ghost / secondary 的「重建整个曲库索引」。
- 待重建横幅改为单条汇总提示（可列出多个待切换语言），并承载唯一上下文动作
  「应用词典并重建索引」；此状态下 footer 不重复提供按钮，改为「完成上方词典重建后可用」。
- 横幅说明改为「应用词典并重建索引后，切换才会生效」，不再指向独立「索引维护」区域。
- `rebuilding || isIndexing` 时禁用重建动作；选用 / 删除在 `index` 或重建中禁用。
  后台富化 / 回填 / 重投影不阻塞词典选用（服务端只对真正的 `index` 任务返回 409）。
- 重建进度继续由全局面板 / 状态轮询呈现。
- `useTokenizerDictionaries.select()` 的 notice 改为
  `'已切换。请在上方待重建提示中点击「应用词典并重建索引」。'`。

## 6. 数据流与并发

### 6.1 保存目录

```
点击保存并索引
  → 校验路径
  → 保存 settings / runtime / WebDAV roots
  → 重启 watcher
  ├─ 词典待生效 → pending，提示使用待重建横幅的动作
  └─ 否则 → 立即排 index
       ├─ 无任务 → 启动 index
       └─ index 运行中 → autoIndexPending=true；结束后再跑
```

### 6.2 索引运行中再次保存

1. 新路径已落盘并重启 watcher。
2. 当前 index 用旧路径快照完成。
3. `triggerAutoIndexNow` 的 `finally` 看到 pending，排下一轮。
4. 下一轮 `getWorkspacePaths()` 读到新路径，收敛到最新配置。

### 6.3 词典待生效

```
保存目录 → 落盘 + watcher + autoIndexPending
  → 用户到词典页点「应用词典并重建索引」
  → rebuild 全量使用 desired 词典
  → commitTokenizerDictionaryEffective()
  → initializeServices() / watcher / emit('rebuild')
  → finally: rebuildSucceeded && pending → scheduleAutoIndex
  → 增量索引收敛 rebuild 期间新增/变更的文件
```

## 7. 错误处理

- 保存路径校验失败：沿用 `validateLibraryPaths` 文案与 400。
- watcher 启动失败：保存成功、`watcherError` 可见；不启动 index 前不阻塞路径落盘。
- index 失败：`lastIndexError` 写入，状态端点可见；renderer 在设置页显示错误，不伪装成功。
- rebuild 失败：保留 `autoIndexPending`，不执行 pending index；重建横幅显示失败原因。
- 重建中点保存：409，不产生任何写入。
- 索引中直接请求 rebuild：409，提示等待索引结束。

## 8. 测试设计

### 8.1 新增 / 更新的桌面测试

- `apps/desktop/tests/settings-library-index-mode.test.mjs`：
  - 保存目录返回 `mode: 'index'` 时，`useSettings` 启动轮询并显示索引状态；
  - `mode: 'deferred-rebuild'` 时显示词典待重建提示，不把路径误报为未保存；
  - 索引中保存不清除草稿以外的状态、不进入重建锁。
- 更新 `apps/desktop/tests/settings-library-dirty-state.test.mjs`：
  - `/api/settings/library` 支持新响应字段；
  - 索引中保存仍成功；
  - 重建中保存失败保留草稿。
- `apps/desktop/tests/tokenizer-index-maintenance.test.mjs`（或扩展现有词典面板测试）：
  - 媒体库页只有一个「保存并索引」按钮，无重建按钮；
  - 保存条只渲染一条状态文案；
  - 词典页底部存在低强调 footer，待重建横幅承载唯一「应用词典并重建索引」动作；
  - 旧文案「到『音乐库』执行一次重建」不存在。
- handler 形状测试（stub context）：
  - 索引中 POST library 不返回 409；
  - 重建中 POST library 返回 409；
  - `POST /api/settings/rebuild` 在索引中返回 409、空闲时调用 service。

### 8.2 索引语义回归

不新增索引器算法测试；复用现有 `packages/indexer/tests/indexer.test.ts`：

- 新增文件只处理新歌；
- 删除根后记录移除；
- 未变歌曲保留时长；
- `first_seen_at` 不被改写。

桌面端新增一个 service 级纯函数测试（若拆分决策函数）或 handler stub 测试，验证
「词典待生效 → deferred，不启动 index」。

## 9. 发布与回滚

- 行为变化写入 `change-log/0.78.0.md`。
- `docs/glossary.md` 增加「保存并索引」「索引维护」，并把维护入口描述为底部低强调 footer。
- ADR-0068 记录：保存改为 index、重建收口、词典待生效守卫、全根增量、不做根级增量。
- `project-verify/references/desktop-index.md` 更新设置页保存与重建入口的验证步骤。
- 回滚：恢复 `requestLibraryApply` 为调用 `requestRebuild` 即可回到旧行为；不改 schema，
  无需数据回滚。UI 可单独回滚 `LibrarySaveBar` / 词典页维护区。

## 10. 明确不做

- 不实现根级增量扫描或文件候选表。
- 不把 rebuild 改造成增量可恢复任务。
- 不新增自动升级重建提示。
- 不改变 `index()` / `rebuild()` 的数据库写入与扫描算法。
- 不在 renderer 复制 desired / effective 判定。
