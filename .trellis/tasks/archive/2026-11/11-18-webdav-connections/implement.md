# WebDAV 连接与目录浏览重构 — 执行计划

## 任务形态

单一复杂任务，不拆父 / 子任务：领域模型、主进程 API 与设置页面板必须同批落地才能独立验收；UI 依赖新 API，拆开会产生不可运行的中间态。

## 执行顺序

### 1. Core 领域模型

- [ ] 改 `packages/core/src/webdav.ts`：`WebDavConnection` / `WebDavConnectionRoot`、零根合法、`connectionId` 命名、`defaultWebDavConnectionLabel`、`findWebDavConnectionByEndpoint`、`hasEnabledWebDavRoots`。
- [ ] 改 `packages/core/src/index.ts` 导出。
- [ ] 改 `packages/core/tests/webdav-contract.test.ts`：零根、连接 id、songId 解析 / 拼接、去重 helper。
- [ ] 确认没有 `WebDavSource` / `normalizeWebDavSourceId` 运行时引用残留。

### 2. Indexer / CLI

- [ ] `packages/indexer/src/webdav/types.ts`：`WebDavScanConnection`；候选 `connection` 字段。
- [ ] `packages/indexer/src/webdav/candidates.ts` / `scanner.ts` / `client.ts`：变量与日志改名；通用配对层 `sourceId` 仅保留为「候选来源 id」。
- [ ] `packages/indexer/src/index.ts`：`webdavConnections` 选项、`hasWebDavConnections`、`deleteWebDavConnection`。
- [ ] `packages/indexer/src/writeLock.ts`：任务名 `webdav-connection-remove`。
- [ ] `packages/indexer/tests/webdav-*.test.ts`、`packages/core/tests/*`：夹具与断言改名；补零根 / 删除用例。
- [ ] `packages/cli/src/cli.ts`：读 `webdavConnections`；用 `hasEnabledWebDavRoots`；错误文案更新。

### 3. Desktop shared types 与主进程

- [ ] `apps/desktop/src/shared/types/webdav.ts`：`WebDavConnectionView` / `SaveInput` / `Ref` / `StatusView` / `RootUpdateInput`。
- [ ] 重命名 `webDavSourceService.ts` → `webDavConnectionService.ts`；实现 `saveConnection`、`removeConnection`、`prepareRootUpdates`、`commitRootUpdates`、`getConnectionsForIndex`、`preflightConnection`、`getClientForConnection`。
- [ ] `webDavCredentialsCodec.ts`：参数 / 变量改 `connectionId`；单测更新。
- [ ] `workspaceConfig.ts`：`SettingsJson.webdavConnections`；`saveSettingsJson` 参数改名；注释更新。
- [ ] `webDavHandlers.ts`：新增保存 / 删除端点；test / list / preflight 使用新类型；删除 `sourceId`。
- [ ] `settingsHandlers.ts`：GET 返回 `webdavConnections`；library 只接收 `{ id, roots }[]`。
- [ ] `apiServer.ts`：接线、`isIndexBusy`、删除 `removedWebdavSourceIds`。
- [ ] `libraryIndexer.ts`：`webdavConnections`、`getConnectionsForIndex`、`prepareRootUpdates`、`commitRootUpdates`、`deleteWebDavConnection`、`removeConnectionCache`。
- [ ] `workers/indexWorker.ts`：请求字段 `webdavConnections`。
- [ ] 播放链：`videoResolver.ts` / `webDavPlaybackService.ts` / `mediaHandlers.ts` 的 `sourceId` → `connectionId`。

### 4. Renderer 状态与透传

- [ ] `useSettings.ts`：连接数组、normalize / clone、`saveWebDavConnection`、`removeWebDavConnection`、`updateWebDavConnectionRoots`；删除 pending password / removed ids。
- [ ] `useViewBindings.ts`：新 props / 回调。
- [ ] `SettingsView.vue`：`webdavConnections` / `persistedWebdavConnections` 透传。
- [ ] `SettingsLibrarySection.vue`：面板 props、摘要文案「X 个 WebDAV 连接」。

### 5. 设置页面板

- [ ] 重命名 `WebDavSourcesPanel.vue` → `WebDavConnectionsPanel.vue`。
- [ ] 实现 `pick` / `form` / `edit` / `browse` 状态机。
- [ ] 已保存连接选择器（状态、URL、根数量、浏览目录、新建连接）。
- [ ] 新建连接「保存并浏览目录」：测试 → 保存 → 浏览；测试单独不保存。
- [ ] 编辑连接：名称单独保存不测试；地址 / 账号 / 密码变更必须测试。
- [ ] 删除确认：立即删除，说明会清凭据 / 索引行 / 缓存。
- [ ] 状态检测：连接级徽标 + 根失败明细 + 手动刷新；无轮询；过期响应保护。
- [ ] 去重：`findWebDavConnectionByEndpoint` 预检 + 服务端 409。
- [ ] 根修改草稿标记「目录待保存」；连接状态不因草稿被阻断。
- [ ] 无障碍：Dialog 键盘 / Escape / 焦点返回；按钮有文字或 aria-label；颜色 token。

### 6. 测试与文档

- [ ] `apps/desktop/tests/settings-library-sections.test.mjs`：标题 / 入口文案。
- [ ] `apps/desktop/tests/settings-library-dirty-state.test.mjs`：连接 roots 草稿。
- [ ] `apps/desktop/tests/webdav-source-draft-state.test.mjs` → `webdav-connection-draft-state.test.mjs`：保存后可选、草稿不阻断状态。
- [ ] `apps/desktop/tests/webdav-video-handler.test.mjs` / `webdav-credentials-codec.test.mjs`：`connectionId`。
- [ ] 新增 handler / service 测试：零根保存、根更新未知 id、删除、重复连接、状态分层。
- [ ] `docs/adr/0067-webdav-connection-and-scan-root-split.md` 已建；`CONTEXT.md` 已更新；ADR-0062/0065 状态注记已加。
- [ ] `.agents/skills/project-verify/references/desktop-index.md` WebDAV 条目改为连接 / 根模型与新断言。
- [ ] `change-log/0.77.0.md`：行为变化、配置键替换、重建提醒。
- [ ] 不修改历史 ADR 正文的其它部分。

## 验证命令

按顺序执行，失败即停：

```bash
pnpm --filter @okashi/core test
pnpm --filter @okashi/indexer test
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm check:renderer
pnpm check:library-roots
pnpm check:subtitle-pairing
pnpm --filter @okashi/desktop build
```

`pnpm typecheck` / `pnpm test` 必须看到实际包级执行输出；出现 `No projects matched` 或 0 tests 判 FAIL。

## 实机验收

1. `pnpm dev:desktop`（main 改动后重启，不能只靠 HMR）。
2. 设置 → 媒体库 → WebDAV：
   - 新建连接 → 测试 → 保存并浏览 → 选视频 / 字幕根 → 完成 → 保存并重建。
   - 重启应用 → 添加 WebDAV → 选择已保存连接 → 直接浏览，确认不再填地址。
   - 保存零根连接 → 状态显示已连接 / 未选择目录 → CLI `pnpm dev:cli -- index` 不被阻塞。
   - 断开服务 → 手动刷新 → 连接失败；恢复 → 已连接。
   - 某个根删除 → 状态仍「已连接」，明细显示根不可用。
   - 编辑地址测试失败 → 不保存；成功 → 保留 id / 根。
   - 删除连接 → 确认 → 索引行 / 缓存 / 凭据清理。
3. 逐页切换设置分区，确认无 Vue 运行时警告、无空白。
4. 远端视频可搜索、可播放；本地视频 + 远端字幕、远端视频 + 本地字幕仍可配对。

## 高风险文件

- `apps/desktop/src/renderer/components/WebDavConnectionsPanel.vue`：状态机、异步保存 / 删除、过期状态响应。
- `apps/desktop/src/renderer/composables/useSettings.ts`：连接立即保存与根草稿的分界。
- `apps/desktop/src/main/services/webDavConnectionService.ts`：凭据 / settings 双写、删除顺序。
- `apps/desktop/src/main/handlers/webDavHandlers.ts`：新端点形状与 409。
- `packages/core/src/webdav.ts`：身份与零根合法性，所有下游共用。
- `packages/indexer/src/index.ts`：零根过滤、删除 SQL、写锁任务名。

## 回滚点

1. Core 改名完成后：可单独回滚 core + 下游编译错误。
2. Indexer / CLI 完成后：回滚类型与测试，不触碰 settings schema。
3. 主进程 API 完成后：回滚 handler / service / apiServer。
4. Renderer / UI 完成后：回滚面板与 `useSettings`；旧 `webdavSources` 数据不会被新代码读取，开发环境需恢复旧配置。

## 审查门禁

- `prd.md` / `design.md` / `implement.md` 经用户批准后才运行 `task.py start`。
- 实现完成后由独立 `trellis-check` / `project-verify` 复核，不以实现者自测作为唯一证据。
- 不在本任务内顺手修其它 WebDAV / 播放 / 索引无关问题。
