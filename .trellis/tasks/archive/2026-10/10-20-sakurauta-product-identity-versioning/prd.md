# SakuraUta 产品身份与 0.51.1 版本收敛

## Goal

让用户看到和安装到的产品统一叫 **SakuraUta**，同时保留 `okashi` 作为仓库内部技术命名空间；把产品发布版本收敛为 `0.51.1`，并消除内部私有 workspace 包无意义的版本号维护。

## Background

- 侧栏已显示 `SakuraUta`，但窗口标题、安装包文件名、exe 名、安装身份和部分文档仍使用 `okashi`，产品身份不一致。
- 当前版本存在三套口径：root `0.9.3`、desktop `0.13.0`、最新 change-log `0.51.0`。
- 9 个 `packages/*` 全部是 `private: true`，没有发布配置或发布流程，统一随每次产品变更升版本没有语义。
- 项目尚未对外发布，因此不承担旧安装目录、旧 `userData` 或旧安装身份的迁移兼容。
- 工作区中的根 `package.json` 已被未提交地替换为 desktop 清单副本，根脚本与 devDependencies 丢失；本次需要恢复 HEAD 的 monorepo 根清单后再做身份/版本修改。

## Requirements

### R1. 产品身份

- 用户可见产品名统一为 `SakuraUta`：打包 `productName`、安装包文件名、安装目录、Windows exe 名、窗口标题/页面标题、macOS 菜单标题、单实例拒绝提示中的产品名。
- 打包 `appId` 使用 `com.sakurauta.desktop`。
- 保留 `okashi` 作为内部技术名：`@okashi/*` workspace 包名、`window.okashi`、`OKASHI_*` 环境变量、`okashi` CLI、数据库/锁文件/缓存目录名均不改。
- 保留桌面 workspace 包名 `@okashi/desktop`，不制造第二套 npm namespace。

### R2. 安装数据边界

- 安装态 `userData` 固定为 `%APPDATA%\SakuraUta`，业务工作区为 `%APPDATA%\SakuraUta\workspace`。
- 开发态 `userData` 固定为 `%APPDATA%\SakuraUta-dev`，业务工作区仍是找到的仓库根，即开发期数据继续位于 `F:\SakuraUta\data`。
- 不读取、不复制、不迁移旧 `%APPDATA%\@okashi\desktop` 数据；旧目录可以由用户手动删除。
- `OKASHI_TEST_USER_DATA_DIR` 的测试隔离优先级保持不变；该变量存在且未显式设置 `OKASHI_APP_ROOT` 时，默认把 `OKASHI_APP_ROOT` 指向测试目录下的 `workspace`。显式 `OKASHI_APP_ROOT` 仍优先。
- 开发态与安装态的单实例锁按各自的 `userData` 分开；代码与 ADR 不得继续声称两者共用实例锁。跨进程索引写锁仍按实际 `dbPath` 派生。

### R3. 版本单一来源

- 新增 `change-log/0.51.1.md` 作为本次发布号与变更记录。
- root `package.json` 与 `apps/desktop/package.json` 的 `version` 同步为 `0.51.1`。
- 9 个内部私有包删除 `version` 字段：`packages/cli`、`core`、`dictionary`、`indexer`、`jp-nlp`、`lyric-parser`、`music-import`、`search`、`tts`。
- 长期规则：只有 root + desktop 维护产品发布版本；内部 `private` workspace 包不维护独立版本。未来若某包需要独立发布，再单独引入发布配置与版本策略，不做提前抽象。
- 根 `package.json` 必须恢复为 HEAD 的 monorepo 根清单，保留全部 root scripts、engines、packageManager、devDependencies 与 lint-staged 配置。

### R4. 文档与术语

- README 与桌面端 README 将产品名改为 `SakuraUta`，同时明确 `okashi` 是内部技术名，不要求读者把两者混用。
- 新增 ADR 记录“SakuraUta = 产品名，okashi = 内部技术名”、dev/packaged `userData` 分离、内部包不维护版本。
- 更新 `CONTEXT.md` 与 `docs/glossary.md` 的产品名/术语定义；历史 change-log 与历史 ADR 中的 `okashi` 作为冻结记录不改写。
- 更新 AGENTS 中与打包身份、版本纪律相关的最小入口说明，不把实现细节重复进 AGENTS。`.trellis/spec/guides/repository-architecture-and-operations.md` 的打包态运行条目同步改为 `SakuraUta` / `SakuraUta-dev` 目录口径。

### R5. 打包与验证

- 打包产物命名为 `SakuraUta-0.51.1-setup-x64.exe`，unpacked 可执行文件为 `SakuraUta.exe`。
- 打包冒烟脚本从新 exe 路径启动，并验证 `/api/info` 返回 `0.51.1`。
- 打包产物不得读取仓库个人数据，也不得写入安装目录。

## Acceptance Criteria

- [ ] `rg` 检查 `apps/desktop/package.json` 中 `productName`、`appId`、`artifactName` 全部使用 SakuraUta 身份，且 `@okashi/desktop` 包名保持。
- [ ] `SakuraUta.exe` 与 `SakuraUta-0.51.1-setup-x64.exe` 由打包流程生成；`pnpm check:packaged-desktop` 可通过新路径启动并读取版本 `0.51.1`。
- [ ] 开发态与安装态 `userData` 分别为 `%APPDATA%\SakuraUta-dev`、`%APPDATA%\SakuraUta`；测试环境变量仍可覆盖。
- [ ] root + desktop 版本均为 `0.51.1`；9 个内部包均无 `version` 字段；`pnpm install --lockfile-only`（或等价）后 workspace 解析正常。
- [ ] root `package.json` 的 `dev:desktop`、`check:architecture`、`package:desktop` 等入口恢复可用。
- [ ] README、desktop README、CONTEXT、glossary、ADR 与 change-log 对产品名和版本口径一致；历史 change-log/ADR 不被重写。
- [ ] `pnpm check:architecture`、`pnpm typecheck`、`pnpm test`、`pnpm --filter @okashi/desktop build` 通过。
- [ ] `pnpm check:packaged-desktop` 通过，且打包产物不含 `data/okashi.sqlite`、个人曲库路径或用户缓存。

## Out of Scope

- 不把 `@okashi/*`、`window.okashi`、`OKASHI_*`、CLI 命令、数据库名或内部缓存目录重命名为 SakuraUta。
- 不做旧安装数据迁移、旧 `appId` 升级兼容或旧 `userData` 自动发现。
- 不引入 changesets、semantic-release、独立包发布流程或 monorepo 版本推断工具。
- 不改业务功能、搜索召回、索引 schema、播放行为或数据模型。
- 不改写历史 change-log、历史 ADR 或已归档 Trellis 记录中的 okashi 品牌用法。

## Risks / Deferred

- `appId` 与 `userData` 变化会让旧安装被系统视为另一款应用；这是未发布阶段的有意取舍。
- 删除内部包 `version` 后，任何未来“单独发布某包”的需求都需要新 ADR 或至少明确发布策略；不以当前需求提前设计。
- `pnpm-lock.yaml` 可能在删除版本字段后出现 importers 元数据变化；以实际 `pnpm install` 结果为准，不手改 lockfile。
