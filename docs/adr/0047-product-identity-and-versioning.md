# ADR-0047: 产品身份与版本收敛

- 状态：已接受（2026-10-20）
- 相关：ADR-0005（原生模块与打包）、ADR-0038（架构收敛）、`change-log/0.51.1.md`

## 背景

桌面端侧栏已经显示 `SakuraUta`，但窗口标题、安装包、exe、安装身份和 `userData` 仍沿用
`okashi`。同时 root、desktop 与最新 change-log 的版本号各自漂移，9 个 `packages/*` 都是
不发布的 `private` 包，却仍随产品维护独立 `version`。项目尚未对外发布，不需要旧安装身份或
旧用户目录的迁移兼容。

## 决策

### 1. 产品名与内部技术名分层

- **SakuraUta** 是唯一用户可见产品名：打包 `productName`、NSIS/安装包与 exe、窗口/页面标题、
  macOS 菜单、单实例拒绝提示与 `userData` 目录。
- **okashi** 继续作为内部技术名：`@okashi/*` workspace 包（包括 `@okashi/desktop`）、
  `window.okashi`、`OKASHI_*` 环境变量、CLI 命令、SQLite/锁/缓存文件名。
- 产品改名不触发内部协议、数据文件名或 npm namespace 重命名。

### 2. 安装身份与用户数据目录

- `appId = com.sakurauta.desktop`，`productName = SakuraUta`。
- 安装态 `userData = %APPDATA%\SakuraUta`，业务工作区 = `%APPDATA%\SakuraUta\workspace`。
- 开发态 `userData = %APPDATA%\SakuraUta-dev`；业务工作区仍由 `pnpm-workspace.yaml` 上溯找到
  仓库根，开发数据继续位于仓库 `data/`。
- 测试覆盖优先：`OKASHI_TEST_USER_DATA_DIR` 存在时使用该目录；未显式设置
  `OKASHI_APP_ROOT` 时，工作区派生为测试目录下的 `workspace`。显式 `OKASHI_APP_ROOT` 始终优先。
- dev 与安装态 userData 分离，因此单实例锁彼此独立；跨进程索引写锁仍按实际 `dbPath` 派生，
  协议不变。
- 不读取、不复制、不迁移旧 `%APPDATA%\@okashi\desktop`。未发布阶段允许用户手动删除旧目录。

### 3. 版本单一来源

- 产品版本只存在于 root `package.json` 与 `apps/desktop/package.json`，两者必须一致，
  且与最新 `change-log/<version>.md` 一致。
- 9 个 `packages/*` 保持 `private: true`，删除 `version`；它们随产品提交演进，不维护独立发布版本。
- 不引入 changesets、semantic-release 或包级发布推断。未来若某包需要独立发布，另立 ADR 决定
  发布策略后再添加配置。

## 被否决的备选

- **只改窗口文案，保留旧安装身份**：安装包、exe 与用户目录仍显示 `okashi`，产品身份没有收口。
- **连内部包与 bridge 一起改名**：会制造大规模无业务收益的协议迁移，并破坏 `@okashi/*` 的既有
  内部契约；产品名与内部名本就允许不同。
- **迁移旧 `userData` / appId 兼容升级**：项目未发布，迁移代码会成为无用户受益的长期负担。
- **给内部包引入 changesets**：当前没有 registry 消费方、独立 tag 或包级 changelog；提前抽象
  只会增加版本维护面。

## 后果

**正面**：用户看到的安装包、exe、标题和数据目录统一；dev 与安装态互不争用单实例锁/业务工作区；
产品版本只有一个口径，内部包不再产生无意义 diff。

**代价**：旧安装会被系统视为另一款应用；旧 `%APPDATA%\@okashi\desktop` 数据不会自动出现。
这是未发布阶段的有意取舍。打包冒烟与文档必须使用 `SakuraUta.exe` / `0.51.1` 口径。

## 修订记录

### 2026-10-20：测试工作区派生边界

测试目录覆盖优先于产品默认值；存在 `OKASHI_TEST_USER_DATA_DIR` 且未显式设置
`OKASHI_APP_ROOT` 时，无论 dev 还是打包态都把业务工作区派生到测试目录下，保证测试隔离自洽。
