# SakuraUta 产品身份与版本执行计划

## 前置

- 恢复 root `package.json` 为 HEAD 的 monorepo 根清单，再修改其 `name`/`version`/`description`；保留未提交工作区中的其他文件不变。
- 读取 `apps/desktop/AGENTS.md` 的打包与 Electron 路径回归项，实施前加载 `trellis-before-dev`。

## 步骤

1. **版本与包元数据**
   - root `package.json`: `name: "SakuraUta"`、`version: "0.51.1"`、`description: "SakuraUta monorepo"`；保留全部 root scripts、engines、packageManager、devDependencies 与 lint-staged。
   - `apps/desktop/package.json`: `version: 0.51.1`、`productName: SakuraUta`、`appId: com.sakurauta.desktop`、artifactName 改 SakuraUta。
   - 删除 9 个 `packages/*/package.json` 的 `version`。
   - 运行 `pnpm install`，让 lockfile 与 workspace 元数据同步；检查无版本包仍可解析。

2. **Electron 身份与数据路径**
   - `apps/desktop/src/main/index.ts`: 在测试覆盖后设置 dev/packaged userData；测试覆盖存在且未显式设置 `OKASHI_APP_ROOT` 时，把工作区派生到测试目录下的 `workspace`；产品品牌提示改 SakuraUta。
   - `apps/desktop/src/main/windows/mainWindow.ts`: macOS 菜单标题改 SakuraUta。
   - `apps/desktop/src/renderer/index.html`: 页面标题改 SakuraUta。
   - 同步修正 `main/index.ts` 的单实例锁注释与 `main/services/indexTaskRunner.ts` 中关于 dev/打包态共用 `userData`/数据库的说明。
   - 确认 `workspaceConfig.findWorkspaceRoot()` 的 packaged 分支仍为 `<userData>/workspace`，开发态仍走 `pnpm-workspace.yaml`。

3. **测试与打包路径**
   - `tests/check-packaged-desktop.mjs`: 默认 exe 改为 `SakuraUta.exe`，临时目录前缀改 `sakurauta-packaged-`。
   - 检查 `apps/desktop/package-win.mjs` 是否需要同步产品名或 release 清理由 package.json 自动推导；如无硬编码则不改。
   - 确认 `pnpm check:packaged-desktop` 的版本断言使用 0.51.1，而不是旧 0.13.0。

4. **文档与决策**
   - 更新 README / desktop README 的产品标题、安装包路径、数据目录说明。
   - 更新 CONTEXT.md 与 docs/glossary.md 的产品身份术语。
   - 新建 `docs/adr/0047-product-identity-and-versioning.md`（当前最高编号为 0046；如实施时已有新的未合并 ADR，则按实际编号递增）；更新 AGENTS 的长期版本/产品名纪律。
   - 更新 `.trellis/spec/guides/repository-architecture-and-operations.md` 的打包态运行与测试隔离条目。
   - 新增 change-log/0.51.1.md，记录本次改名、版本收敛、开发/安装数据目录与验证。

5. **验证**
   - `pnpm check:architecture`
   - `pnpm typecheck`
   - `pnpm test`
   - `pnpm --filter @okashi/desktop build`
   - `pnpm check:renderer`
   - `pnpm package:desktop`
   - `pnpm check:packaged-desktop`
   - `git diff --check`

6. **审查**
   - 用 `trellis-check` 做范围/数据流/文档一致性检查。
   - 确认没有把 `okashi` 内部名误改为 SakuraUta（尤其 `@okashi/*`、`window.okashi`、`OKASHI_*`、数据库名、环境变量）。
   - 确认没有把 `SakuraUta` 产品名误写进历史 change-log/ADR。

## 风险点

- `app.setPath('userData', ...)` 必须在 Electron 读取用户数据路径之前执行；测试目录覆盖必须优先于产品默认。
- root `package.json` 是当前唯一未提交改动，恢复时只针对该文件，不能触碰其他用户修改。
- 打包后 exe 名由 `productName` 推导；若 electron-builder 目标仍使用旧 artifactName，需在 package.json 明确覆盖。
- 删除 packages version 后 lockfile 可能出现 importers 变化；不要手写 lockfile 结构。
