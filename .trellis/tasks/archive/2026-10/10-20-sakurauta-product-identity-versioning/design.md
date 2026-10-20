# SakuraUta 产品身份与版本设计

## 1. 命名边界

采用“一个产品名、一个内部命名空间”的双层模型：

| 层级 | 名称 | 用途 |
| --- | --- | --- |
| 产品身份 | `SakuraUta` | 安装包、exe、窗口标题、macOS 菜单、用户数据目录、安装身份 |
| 内部技术身份 | `okashi` | npm workspace 包、preload bridge、环境变量、CLI、SQLite/锁/缓存文件名 |

桌面 workspace 包名保留 `@okashi/desktop`。它不进入安装包元数据，也不对用户显示；改名只会扩大脚本、CI、文档与依赖引用面。

## 2. Electron 身份与数据目录

### 2.1 打包配置

- `build.appId`: `com.sakurauta.desktop`
- `build.productName`: `SakuraUta`
- `build.win.artifactName`: `SakuraUta-${version}-setup-${arch}.${ext}`
- `build.directories.app` 与 `output` 保持不变，继续使用 `.deploy-app` / `release`。

### 2.2 `userData` 固定策略

在 `apps/desktop/src/main/index.ts` 的既有测试覆盖之后、任何 Electron 路径使用之前设置：

```text
OKASHI_TEST_USER_DATA_DIR 存在
  -> 使用测试目录
  -> 若未显式设置 OKASHI_APP_ROOT，则令 OKASHI_APP_ROOT = 测试目录/workspace
否则 app.isPackaged
  -> %APPDATA%/SakuraUta
否则
  -> %APPDATA%/SakuraUta-dev
```

实现使用 `app.getPath('appData')` 拼接，而不是硬编码盘符或用户名。开发态业务根仍由 `findWorkspaceRoot()` 找到仓库根；打包态业务根仍为 `<userData>/workspace`，因此只有 Electron 自身存储与打包态可写数据随之迁移。

不读取 `%APPDATA%/@okashi/desktop`。不写迁移标记，不做 fallback；旧目录是未发布阶段的历史残留。

测试覆盖的优先级高于产品默认；显式 `OKASHI_APP_ROOT` 仍高于测试派生的 workspace 路径，便于需要固定夹具目录的专项测试。

### 2.3 单实例锁

单实例锁继续由 Electron 的 `requestSingleInstanceLock()` 提供，锁的作用域随着新 `userData` 分开：dev 与 packaged 不再共享同一把实例锁，也不共享同一个打包态索引库。跨进程索引写锁仍由 `@okashi/indexer` 按 `dbPath` 派生，协议不变。`main/index.ts` 的锁注释与 `indexTaskRunner.ts` 中“dev vs 打包态共库”的说明必须同步改写，避免注释继续陈述已经被推翻的前提。

## 3. 版本模型

### 3.1 产品版本

产品版本只存在于两处：

- root `package.json`
- `apps/desktop/package.json`

两者必须相同，并与最新 `change-log/<version>.md` 的版本号相同。`app.getVersion()` 在 Electron 中读取打包应用的版本，因此 `/api/info` 和 preload 的 app info 自动得到同一值。

### 3.2 内部包

9 个 `packages/*` 保持 `private: true`，删除 `version`。pnpm 已验证无版本私有 workspace 包可被 `workspace:*` 解析和 `--filter` 选择。lockfile 不手写；由 `pnpm install` 重新生成/校正。

不引入 changesets：当前没有独立发布、版本 tag、包级 changelog 或 registry 消费方。未来出现独立发布需求时，再用 ADR 决定是引入 changesets 还是单包版本。

## 4. 文档落点

- `README.md`：产品标题、安装包名、安装态数据路径、产品名与内部名说明。
- `apps/desktop/README.md`：桌面子项目称呼、打包产物名、开发/安装 `userData` 说明。
- `CONTEXT.md`：产品称谓与内部名的领域语言，不写实现细节。
- `docs/glossary.md`：增加“产品名 / 内部技术名”术语，修正项目自称。
- 新增 `docs/adr/0047-product-identity-and-versioning.md`：记录命名边界、数据目录、版本纪律与不迁移决策。编号在实施时按当时的最高编号递增；当前最高为 0046。
- `change-log/0.51.1.md`：本次变更的唯一发布记录。
- `AGENTS.md` / `apps/desktop/AGENTS.md` / `packages/AGENTS.md`：只补充长期硬约束与入口，不复述实现。
- `.trellis/spec/guides/repository-architecture-and-operations.md`：同步打包态 `userData` 目录、测试隔离和产物命名。

历史 change-log 和历史 ADR 保持原文；`okashi` 在其中仍是当时的技术名。

## 5. 打包与测试接线

- `tests/check-packaged-desktop.mjs` 的默认 exe 路径改为 `release/win-unpacked/SakuraUta.exe`。
- 打包资源白名单仍断言产物内没有 `data/okashi.sqlite`、个人媒体路径与用户缓存。
- 测试临时目录前缀改为 `sakurauta-packaged-`，避免新旧测试目录混淆。
- `apps/desktop/src/renderer/index.html` 的 `<title>`、macOS 菜单 label、单实例拒绝提示改为 SakuraUta。

## 6. 回滚

回滚只需恢复 `apps/desktop/package.json` 的身份字段、`index.ts` 的 `userData` 设置、版本字段与文档；不涉及数据库 schema 或业务数据。由于不做旧数据迁移，回滚后旧 `@okashi/desktop` 数据仍在原处，可继续被旧构建读取。
