# 媒体库目录保存改为增量索引 — 执行计划

## 任务形态

单一复杂任务，不拆父 / 子任务。保存编排、状态契约、媒体库按钮与词典页维护区必须在同一批
落地，才能独立验收「保存目录不再重建」这一行为。

## 执行顺序

### 1. 主进程配置与判定

- [ ] `apps/desktop/src/main/services/workspaceConfig.ts`
  - 新增 `hasPendingDictionaryRebuild()`：一次读取 `tokenizerDictionary`，比较
    ja / zh 的 desired 与 effective。
  - 不复制 `resolveJaDictKind` / `resolveZhDictKind` 的优先级规则。

### 2. 索引服务编排

- [ ] `apps/desktop/src/main/services/libraryIndexer.ts`
  - 抽出路径保存 helper：`prepareRootUpdates` → `setRuntimeLibraryPaths` → `commitRootUpdates`
    → `saveSettingsJson`。
  - 新增 `LibraryApplyResult` / `requestLibraryApply(paths)`。
  - `requestLibraryApply` 保存后立即重启 watcher；词典待生效时只置 pending，不启动 index。
  - 扩展 `scheduleAutoIndex(reason, { immediate })`；用户保存走 `immediate`。
  - `triggerAutoIndexNow` 增加词典守卫；失败写 `lastIndexError`，不再复用 `watcherError`。
  - `launchLibraryRebuildTask` 增加 `rebuildSucceeded`；只有成功重建才消费 `autoIndexPending`。
  - 新增 `requestRebuildCurrent()`：读当前 `getWorkspacePaths()` 后调用现有 `requestRebuild`。
  - `requestRebuild` 增加 `rebuildInProgress` 防御。
  - `getStatusSnapshot` / `getRebuildStatusSnapshot` 增加索引状态字段。

### 3. HTTP transport

- [ ] `apps/desktop/src/main/handlers/settingsHandlers.ts`
  - `SettingsLibraryContext` 改为 `requestLibraryApply`，移除 `getAutoIndexInProgress`。
  - `handleSettingsLibraryRequest`：仅重建中 409；响应新增 `mode` / `deferredReason`。
  - 新增 `SettingsRebuildContext` 与 `handleSettingsRebuildRequest`：
    `POST /api/settings/rebuild`，重建或索引中 409，空闲时调用 service。
  - `SettingsRebuildStatusContext` / 响应补索引状态字段。
- [ ] `apps/desktop/src/main/server/apiServer.ts`
  - 接线 `requestLibraryApply`、`requestRebuildCurrent`、新 rebuild 端点。
  - 保留既有状态端点与字段。

### 4. Renderer 状态

- [ ] `apps/desktop/src/renderer/composables/useSettings.ts`
  - 新增 `isIndexing` / `indexPending` / `indexDeferredReason` / `lastIndexError` /
    `isApplyingLibrary` / `libraryNotice`。
  - `applyRebuildStatus` 解析新字段。
  - 轮询条件扩展为重建、索引或 pending 任一为真。
  - `applyLibraryPath` 不再设置 `isRebuilding`；按响应 `mode` 显示 notice。
  - 新增 `rebuildLibraryIndex()` 调 `POST /api/settings/rebuild`。
- [ ] `apps/desktop/src/renderer/composables/useViewBindings.ts`
  - settings case 透传新状态与 `onRebuildLibraryIndex`。
- [ ] `apps/desktop/src/renderer/views/SettingsView.vue`
  - props / 事件类型补新字段；媒体库与词典分区分别透传。

### 5. 媒体库 UI

- [ ] `apps/desktop/src/renderer/components/LibrarySaveBar.vue`
  - 单一按钮「保存并索引」；props 增加 `isIndexing` / `indexPending` / `isApplying` / `notice`。
  - 索引中允许保存；仅重建中或保存请求中禁用。
  - 只渲染一条状态文案（`resolveLibrarySaveStatus` 单一来源），索引错误单独成行。
- [ ] `apps/desktop/src/renderer/components/settings/SettingsLibrarySection.vue`
  - 更新说明：保存并索引；重建在词典页底部的重建入口。
  - 透传新 props。

### 6. 分词词典页底部重建入口

- [ ] `apps/desktop/src/renderer/components/settings/SettingsDictionarySection.vue`
  - 透传 `isIndexing` / `onRebuildLibraryIndex`。
- [ ] `apps/desktop/src/renderer/components/TokenizerDictionaryPanel.vue`
  - 词典卡底部新增低强调 footer（上分隔线），说明四类使用场景并提供「重建整个曲库索引」。
  - `pendingSwitches.length > 0` 时顶部待重建横幅承载唯一「应用词典并重建索引」动作；
    footer 不重复按钮。
  - 删除「到音乐库执行一次重建」文案。
  - `rebuilding || isIndexing` 时禁用；重建失败 / 索引失败状态不伪装成功。
- [ ] `apps/desktop/src/renderer/composables/useTokenizerDictionaries.ts`
  - 切换词典后的 notice 改为指向待重建横幅内的「应用词典并重建索引」。

### 7. 测试

- [ ] 更新 `apps/desktop/tests/settings-library-dirty-state.test.mjs`
  - `/api/settings/library` stub 增加 `mode` / `deferredReason`。
  - 覆盖索引中保存成功、重建中保存失败、草稿清理规则不变。
- [ ] 新增 `apps/desktop/tests/settings-library-index-mode.test.mjs`
  - `useSettings` 对 `mode: 'index'` / `'deferred-rebuild'` 的状态与 notice。
  - `rebuildLibraryIndex()` 请求 `/api/settings/rebuild` 并启动轮询。
- [ ] 新增 `apps/desktop/tests/tokenizer-index-maintenance.test.mjs`
  - 媒体库无第二个重建按钮；保存条只有一条状态文案；
  - 词典页底部 footer 与待重建横幅的单一上下文动作；
  - 旧「去音乐库重建」文案不存在。
- [ ] 新增 handler 形状测试（Node HTTP stub 或直接调用 handler）
  - library：索引中 200、重建中 409、deferred 响应；
  - rebuild：索引中 409、空闲 200、失败 500。
- [ ] 如新增纯判定函数，补 `apps/desktop/tests/*policy*.test.mjs`。
- [ ] 不修改 `packages/indexer` 算法；复用现有增量索引测试作为语义证据。

### 8. 文档

- [ ] `docs/adr/0068-library-save-incremental-index.md`
- [ ] `docs/glossary.md`：新增「保存并索引」「索引维护」；更新「增量索引」「全量重建」。
- [ ] `CONTEXT.md`：如新增领域词（保存并索引 / 索引维护）则补到「扫描与索引」或设置分区。
- [ ] `.agents/skills/project-verify/references/desktop-index.md`：
  - 媒体库保存 → 增量索引；
  - 重建入口在词典页底部 footer / 待重建横幅动作；
  - 词典待生效时保存目录的延迟索引断言。
- [ ] `change-log/0.78.0.md`：行为变化、迁移/使用说明、验证结论。

## 验证命令

按顺序执行，失败即停：

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm check:renderer
pnpm check:library-roots
pnpm check:subtitle-pairing
pnpm --filter @okashi/desktop build
```

`pnpm typecheck` / `pnpm test` 必须看到实际包级执行输出；出现 `No projects matched` 或 0 tests
判 FAIL。

## 实机验收

1. `pnpm dev:desktop`（main / preload 改动后重启）。
2. 设置 → 词典：确认底部只有低强调 footer；切换日语或中文词典后顶部出现待重建横幅，
   横幅内提供唯一「应用词典并重建索引」动作，footer 不再重复按钮，旧「去音乐库重建」文案不存在。
3. 设置 → 媒体库：确认只有一个「保存并索引」按钮，无重建按钮。
4. 临时夹具库新增一个音频 + 歌词目录 → 保存并索引：
   - 新歌可搜索；
   - 既有歌曲列表不闪空、时长不归零；
   - 设置页显示索引中，搜索 / 播放仍可用。
5. 索引进行中再次添加目录并保存：两次保存都成功；最终新目录全部入库，无写锁错误。
6. 词典待生效时保存目录：路径落盘、提示明确、不启动 index；执行「应用词典并重建索引」后，
   新目录与新词典一起生效。
7. 重建中保存目录：返回 409，界面保留草稿，`data/settings.json` 不变。
8. 移除目录后保存：相关歌曲消失，未涉及目录的歌曲时长 / 首次入库时间不变。
9. WebDAV 扫描根新增 / 移除后保存：走增量，不触发全量重建。
10. 打包产物：跑一次增量、一次显式重建、一次取消重建；取消后立即再发起重建成功。

## 高风险文件

- `apps/desktop/src/main/services/libraryIndexer.ts`：保存顺序、pending 状态、重建成功标志、
  状态快照都在这里；最容易出现「保存了但没索引」或「重建失败后混词典」。
- `apps/desktop/src/main/handlers/settingsHandlers.ts`：409 条件与响应形状。
- `apps/desktop/src/renderer/composables/useSettings.ts`：轮询条件、保存与重建两套状态。
- `apps/desktop/src/renderer/components/TokenizerDictionaryPanel.vue`：折叠区、待重建文案、
  按钮禁用与现有词典下载状态。
- `apps/desktop/src/renderer/components/LibrarySaveBar.vue`：唯一主操作与状态文案。

## 回滚点

1. 主进程编排完成后：若行为异常，可让 `requestLibraryApply` 临时委托 `requestRebuild`，
   回到旧语义，不涉及 schema。
2. HTTP 层完成后：可单独回滚端点与 handler，UI 暂时保留旧保存调用。
3. Renderer 状态与 UI 完成后：可回滚媒体库 / 词典页组件，不影响索引库。
4. 文档与 change-log 最后更新；若功能回滚，删除对应 change-log 条目并修正 ADR 状态。

## 审查门禁

- 实现前：`prd.md` / `design.md` / `implement.md` 已存在并完成用户确认。
- 实现中：先跑针对性单测，再跑聚合命令；改 `packages/*` 的假设不成立时回到设计确认。
- 完成后：独立 `trellis-check` / `project-verify` 复核，不把实现者自测当唯一证据。
- 不在本任务内顺手修索引算法、根级扫描、升级提示或其它设置页问题。
