# WebDAV 连接与目录浏览重构 — 技术设计

## 1. 目标与边界

本设计把现有 `WebDavSource` 拆成 `WebDavConnection` 与 `WebDavConnectionRoot` 两层，并让连接成为可独立保存、可被选择、可检测状态的实体。远端视频 / 字幕的索引与播放边界保持不变；本设计不引入第二条 WebDAV 传输通道，也不把凭据放到 renderer。

关键不变量：

- 连接身份 = `connectionId`，是 `songId` 中稳定的一段；根只是连接的扫描范围。
- 连接元数据 / 凭据立即保存；根目录修改仍是设置页草稿，统一走「保存并重建」。
- 零根连接合法，但不进入索引。
- 状态检测在 main 进程完成，renderer 只消费结果；不做后台轮询。
- `settings.json` 不出现密码；`GET /api/settings` 只返回 `hasPassword`。

## 2. 领域与共享类型

### 2.1 `@okashi/core`

`packages/core/src/webdav.ts` 改为：

```ts
export interface WebDavConnectionRoot {
  remotePath: string;
  enabled: boolean;
  roles: WebDavRootRole[];
}

export interface WebDavConnection {
  id: string;
  label: string;
  baseUrl: string;
  username: string;
  roots: WebDavConnectionRoot[];
}
```

函数重命名 / 新增：

- `normalizeWebDavConnectionId`（原 `normalizeWebDavSourceId`）。
- `isWebDavConnection`：允许 `roots: []`；每个根仍要求非空 `roles`。
- `defaultWebDavConnectionLabel(baseUrl)`：返回 URL 主机名，失败时返回 `WebDAV`。
- `findWebDavConnectionByEndpoint(connections, baseUrl, username)`：规范化后比较 `baseUrl + username`，供 renderer 预检与服务端守卫共用。
- `hasEnabledWebDavRoots(connections)`：供索引启动与 CLI 判断。
- `buildWebDavVideoSongId(connectionId, baseRelativePath)`。
- `parseWebDavVideoSongId` 返回 `{ connectionId, remotePath }`。

`packages/core/src/index.ts` 同步导出新类型与函数，不保留旧名 alias（项目未发布，不做兼容）。

### 2.2 `apps/desktop/src/shared/types/webdav.ts`

```ts
export interface WebDavConnectionView {
  id: string;
  label: string;
  baseUrl: string;
  username: string;
  roots: WebDavConnectionRootView[];
  hasPassword: boolean;
}

export interface WebDavConnectionSaveInput {
  id?: string;
  label?: string;
  baseUrl: string;
  username: string;
  password?: string;
}

export interface WebDavConnectionRef {
  connectionId?: string;
  baseUrl?: string;
  username?: string;
  password?: string;
}

export interface WebDavDirectoryInput extends WebDavConnectionRef {
  path: string;
}

export interface WebDavConnectionStatusView {
  connectionId: string;
  status: 'ok' | 'unavailable' | 'unknown';
  message: string;
  roots: Array<{
    remotePath: string;
    roles: WebDavRootRole[];
    ok: boolean;
    message?: string;
  }>;
}
```

`WebDavTestResult` 保持 `{ ok, message }`。

### 2.3 索引器

- `WebDavScanSource` → `WebDavScanConnection extends WebDavConnection { password?: string }`。
- `WebDavVideoCandidate.source` / `WebDavSubtitleCandidate.source` → `connection`。
- 通用配对层 `scanner.ts` / `videoScan.ts` 的 `sourceId` 字段保留：它表示「配对候选的来源 id」，WebDAV 场景下值就是连接 id。这是通用字段，不是第二套 WebDAV 身份。
- `deleteWebDavSource` → `deleteWebDavConnection`；写锁任务名 `webdav-source-remove` → `webdav-connection-remove`。

## 3. 持久化模型

### 3.1 `settings.json`

```json
{
  "webdavConnections": [
    {
      "id": "home-nas-01",
      "label": "家里 NAS",
      "baseUrl": "http://127.0.0.1:5244/dav",
      "username": "alice",
      "roots": [
        { "remotePath": "/动画", "enabled": true, "roles": ["video", "subtitle"] }
      ]
    }
  ]
}
```

- 删除 `webdavSources` 的读取与写入；旧键忽略。
- 连接可有 `roots: []`。
- `label` 在服务端归一为非空；输入为空时用 `defaultWebDavConnectionLabel(baseUrl)`。

### 3.2 凭据

- 文件仍是 `data/webdav-credentials.bin`。
- codec 版本仍为 `v1`，键改为 connection id；内部变量 / 参数统一命名 `connectionId`。
- 密码按连接立即保存；保存连接时先写凭据，再写 `settings.json`。若 settings 写入失败，恢复旧凭据文件并抛错。
- `GET /api/settings` 不返回密码；`WebDavConnectionView.hasPassword` 由主进程根据凭据文件填充。

## 4. 主进程服务

文件：`apps/desktop/src/main/services/webDavSourceService.ts` → `webDavConnectionService.ts`。

导出接口：

```ts
bindDbPath(dbPath: string): void
listConnections(): Promise<WebDavConnectionView[]>
saveConnection(input: WebDavConnectionSaveInput): Promise<WebDavConnectionView>
removeConnection(connectionId: string): Promise<void>
prepareRootUpdates(inputs: WebDavRootUpdateInput[] | undefined): Promise<WebDavConnection[]>
commitRootUpdates(connections: WebDavConnection[]): Promise<void>
getConnectionsForIndex(): Promise<WebDavScanConnection[]>
testConnection(input: WebDavConnectionRef): Promise<WebDavTestResult>
listDirectory(input: WebDavDirectoryInput): Promise<WebDavDirectoryListing>
preflightConnection(connectionId: string): Promise<WebDavConnectionStatusView>
getClientForConnection(connectionId: string): Promise<WebDavClient>
removeConnectionCache(connectionId: string): Promise<void>
```

### 4.1 `saveConnection`

1. 校验输入形状；规范化 id（缺省 `randomUUID()`）、baseUrl、username、label。
2. 读取现有连接与密码。
3. 用 `findWebDavConnectionByEndpoint` 检查 `baseUrl + username` 是否已被另一 id 占用；占用则抛 `WebDavValidationError`。
4. 已存在 id 时保留 `roots`；新 id 时 `roots = []`。
5. 更新密码表：`password === undefined` 保留；`''` 删除；非空写入。
6. 写凭据文件，再 `patchSettingsJson({ webdavConnections })`；失败时恢复旧凭据并抛错。
7. 清空 client / sources 缓存，返回 view。

### 4.2 `prepareRootUpdates`

`/api/settings/library` 不接收连接元数据，只接收：

```ts
interface WebDavRootUpdateInput {
  id: string;
  roots: WebDavConnectionRoot[];
}
```

规则：

- 只更新已保存连接的 `roots`；未知 id 抛 `WebDavValidationError('WebDAV 连接不存在，请先保存连接')`。
- 不在 inputs 中的连接保持不变；不会因库保存而隐式删除连接。
- 根可以为空；每个根的 `remotePath` / `roles` 仍走 core 规范化；允许零个启用根。
- 不读写密码。

### 4.3 `getConnectionsForIndex`

- 只返回至少有一个 `enabled` root 的连接。
- 映射为 `WebDavScanConnection` 并附带密码。
- 零根连接不触发 `scheduleStartupWebDavIndex`，也不进入 worker 请求。

### 4.4 `preflightConnection`

1. 用保存的 baseUrl / username / password 建 client。
2. `stat('/')`：
   - 失败：`status: 'unavailable'`，message 取 `webDavErrorMessage`，`roots: []`。
   - 成功：继续检查启用的 roots。
3. 逐个 `stat(root.remotePath)`，收集 `{ remotePath, roles, ok, message }`。
4. 连接 `status` 仍为 `'ok'`；`message` 在根失败时为「连接正常；N 个目录不可用」，无根时为「连接正常（尚未选择目录）」。

### 4.5 `removeConnection`

1. 查找连接；不存在则幂等返回。
2. `deleteWebDavConnection(boundDbPath, connectionId)` 删除索引行。
3. 删除 `data/webdav-cache/<connectionId>/`。
4. 从 connections / passwords 中移除，写凭据与 settings。
5. 若索引行删除或缓存清理失败，配置保持不动并抛错；若配置写入失败，允许重试删除（索引行已删，下一次扫描会重建）。

## 5. HTTP API

### 5.1 新端点

| 方法 | 路径 | 请求 | 响应 |
| --- | --- | --- | --- |
| POST | `/api/webdav/connections` | `WebDavConnectionSaveInput` | `{ connection: WebDavConnectionView }` |
| DELETE | `/api/webdav/connections?id=<id>` | — | `{ success: true }` |

保存 / 删除在索引重建或自动索引进行中返回 `409`；重复 `baseUrl + username` 返回 `409`；校验失败返回 `400`。

### 5.2 既有端点改造

- `POST /api/webdav/test`：body 为 `WebDavConnectionRef`。有 `connectionId` 时可用已保存凭据，并允许覆盖 baseUrl / username / password；无 `connectionId` 时要求 `baseUrl`。
- `POST /api/webdav/list`：body 为 `{ connectionId? , baseUrl?, path }`；已保存连接只传 `connectionId + path`，目录浏览不把密码带到 renderer。
- `POST /api/webdav/preflight`：body `{ connectionId }`，返回 `WebDavConnectionStatusView`。
- `GET /api/settings`：返回 `webdavConnections`，删除 `webdavSources`。
- `POST /api/settings/library`：body 增加 `webdavConnections?: WebDavRootUpdateInput[]`，删除 `removedWebdavSourceIds`；不接收密码与连接元数据。

### 5.3 Handler 分层

- `main/handlers/webDavHandlers.ts` 只做请求形状校验、状态码与响应。
- 保存 / 删除 / 状态规则在 `webDavConnectionService.ts`。
- `main/server/apiServer.ts` 注入 `isIndexBusy`，复用 libraryIndexer 的状态快照；handler 不直接读索引状态。

## 6. Renderer 状态与交互

### 6.1 `useSettings.ts`

状态：

```ts
settingsWebDavConnections: Ref<WebDavConnectionView[]>
persistedWebDavConnections: Ref<WebDavConnectionView[]>
```

删除 `pendingWebDavPasswords`、`removedWebDavSourceIds` 与 `removedWebdavSourceIds` 相关逻辑。

动作：

- `loadBackendSettings`：归一化 `webdavConnections`，克隆到 persisted。
- `saveWebDavConnection(input)`：POST 新端点；成功后替换 / 追加到两个数组；返回 view。
- `removeWebDavConnection(id)`：DELETE 新端点；成功后从两个数组移除。
- `updateWebDavConnectionRoots(connections)`：只更新 roots 与 `libraryDraftDirty`。
- `applyLibraryPath`：发送 `webdavConnections: settingsWebDavConnections.map(({id, roots}) => ({id, roots}))`；不再发送密码或 removed ids。

`libraryDraftDirty` 只由本地目录与根草稿触发；连接保存 / 删除成功后同步 persisted，不把连接元数据本身算作草稿。

### 6.2 面板组件

`WebDavSourcesPanel.vue` → `WebDavConnectionsPanel.vue`，props：

```ts
connections: WebDavConnectionView[]
persistedConnections: WebDavConnectionView[]
isRebuilding: boolean
onSaveConnection: (input: WebDavConnectionSaveInput) => Promise<WebDavConnectionView>
onRemoveConnection: (connectionId: string) => Promise<void>
onUpdateConnectionRoots: (connections: WebDavConnectionView[]) => void
```

对话框状态机：

```ts
type DialogStep = 'pick' | 'form' | 'browse' | 'edit';
```

- `pick`：已有连接时先显示；每行显示名称、URL、状态徽标、根数量与「浏览目录」；底部「新建连接」。
- `form`：新建连接；字段名称（可选）、URL、用户名、密码；按钮「测试连接」「保存并浏览目录」。
- `edit`：编辑连接；按钮「测试连接」「保存」；地址 / 账号 / 密码变更时才要求测试。
- `browse`：已保存连接；面包屑、目录列表、当前路径、已选根、角色按钮、完成。

状态检测：

- `statusById` 记录 `{ status, message, roots }`。
- 面板挂载时对 persisted 连接并行检测；保存后、手动刷新时重测。
- 用每连接请求序号忽略过期响应；连接被删除后丢弃其响应。
- 根草稿不阻止连接状态检测；连接状态使用已保存的根，显示「目录待保存」独立提示。

去重：

- 新建前用 `findWebDavConnectionByEndpoint(persistedConnections, baseUrl, username)` 预检。
- 命中时提示「已有连接「X」，是否直接使用？」，直接进入该连接的目录浏览。
- 服务端仍做同一守卫，防止并发 / 绕过 UI。

### 6.3 面板列表

- 标题「WebDAV 连接」；说明「连接单独保存；目录选择在保存并重建后生效。」
- 每行：名称、状态徽标、URL、用户名、视频 / 字幕根数量、密码状态、根失败明细。
- 根签名与 persisted 不一致时显示「目录待保存」。
- 动作：「浏览目录」（次级按钮，必须有文字）、「编辑」、「删除」。
- 空态：「尚未保存 WebDAV 连接。添加后可直接浏览目录。」

### 6.4 View 透传链

`useViewBindings.ts` → `SettingsView.vue` → `SettingsLibrarySection.vue` → `WebDavConnectionsPanel.vue` 四层必须同步：

- 新 props 名称 `webdavConnections` / `persistedWebdavConnections`。
- 回调 `onSaveWebdavConnection` / `onRemoveWebdavConnection` / `onUpdateWebdavConnectionRoots`。
- 漏改任何一层会导致 panel 收到 `undefined`，运行时整棵 RouterView 崩溃；必须实机逐页验证。

## 7. 索引 / 播放 / CLI

### 7.1 索引器

- `SqliteIndexerOptions.webdavSources` → `webdavConnections: WebDavScanConnection[]`。
- `collectWebDavCandidates({ connections })`；日志与变量名改为 connection。
- `hasWebDavSources` → `hasWebDavConnections`；`deferVideoStats` 逻辑不变。
- `deleteWebDavConnection` 的 SQL 仍按 `song_state.source_id` / `text_source_id` 删除；列名不变。
- `getConnectionsForIndex` 过滤零根连接，避免启动扫描。

### 7.2 播放

- `VideoSource` 的 webdav 分支改为 `{ kind: 'webdav'; connectionId; remotePath; sizeBytes }`。
- `videoResolver` 从 `song_state.source_id` 读值，字段名 `connectionId`。
- `webDavPlaybackService` 用 `getClientForConnection`；Range / 302 / abort 行为不变。

### 7.3 CLI

- `SettingsJson` 读取 `webdavConnections?: unknown[]`。
- `assertCliWebDavUnsupported` 使用 core 的 `hasEnabledWebDavRoots`；零根连接不阻塞。
- 错误文案改为「CLI ... 暂不支持 WebDAV 扫描根（视频 / 字幕）；请先移除 settings.json 中 webdavConnections 的启用根目录，或改用桌面端索引。」

## 8. 兼容与迁移

- 项目未发布，不读取 `webdavSources`，不迁移旧凭据。
- 开发数据需要重新添加连接；旧 `webdav-cache/<旧 id>/` 目录可删除。
- 旧索引库中的 WebDAV 行可能保留旧 id；执行一次重建，或删除开发索引库后重建。
- 不新增数据库列；`source_id` / `text_source_id` 列名按 ADR-0030 保持。

## 9. 验证

静态：

```bash
pnpm --filter @okashi/core test
pnpm --filter @okashi/indexer test
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm check:renderer
pnpm --filter @okashi/desktop build
```

WebDAV 专项：

- `packages/indexer/tests/fixtures/webdav-server.ts` 夹具。
- 临时 `OKASHI_TEST_USER_DATA_DIR` / `OKASHI_APP_ROOT`。
- 连接测试、目录浏览、零根保存、`GET /api/settings` 有 `hasPassword` 无密码、`settings.json` 无密码。
- 远端视频 + 本地字幕、本地视频 + 远端字幕、跨连接字幕配对。
- 显式删除后 `song_state` / 歌词 / token / 字幕缓存清空。
- `pnpm check:library-roots`、`pnpm check:subtitle-pairing`。

实机：

- 新建连接 → 测试 → 保存并浏览 → 选根 → 完成 → 页面保存并重建。
- 重启应用 → 添加 WebDAV → 选择已保存连接 → 直接浏览，不再填地址。
- 零根连接状态检测；CLI 本地索引不被阻塞。
- 编辑地址测试失败不保存；成功保留根与 id。
- 删除连接清理索引行 / 缓存 / 凭据。
- 设置页逐页切换，确认没有 Vue 运行时警告或空白。

## 10. 回滚

- 回滚代码与文档即可；旧 `webdavSources` 不会被新代码读取，回滚到旧代码前需手动恢复旧配置（仅开发数据）。
- 索引库无 schema 变更；若连接 id 变化，执行一次重建。
- 连接立即保存与根草稿的分界是主要行为变更，回滚时需同时恢复旧面板与旧 API 形状。

## 11. 风险与对策

| 风险 | 对策 |
| --- | --- |
| 连接保存与库保存同时写 `settings.json` | handler 在索引忙时返回 409；UI 禁用动作；服务端读-合并-写 |
| 根草稿被误认为已生效 | 面板独立显示「目录待保存」；页面底部保存栏保留 |
| 零根连接触发空扫描 | `getConnectionsForIndex` 过滤；CLI 用同一 core helper |
| 旧 `sourceId` 命名残留造成第二真相 | 仅保留通用配对层 `sourceId` 字段并注释其含义；WebDAV 配置 / 播放 / 状态统一 `connectionId` |
| 过期状态响应覆盖新结果 | 每连接请求序号；删除连接后丢弃响应 |
| 凭据泄露 | 只在 main 读写；GET 只回 `hasPassword`；保存端点不回传密码 |
