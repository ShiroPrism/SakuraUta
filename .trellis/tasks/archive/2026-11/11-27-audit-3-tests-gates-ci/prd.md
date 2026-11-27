# 测试网接入、架构门禁收紧与 CI 补齐（Child 3 PRD）

> 所属父任务：`.trellis/tasks/11-27-repo-audit-cleanup`  
> 执行顺序：**第 3 批（依赖 Child 1 与 Child 2 清理完 `ffmpegSlicer`、`/api/song-stats` 与 `getAppInfo` 边界）**  
> 状态：`planning`

## 1. 需求目标

1. **堵住测试网盲区**：将全量 101 个桌面端自动化测试（100 个 `tests/*.test.mjs` + `tests/corpus-revision.test.mts`）正式纳入 `apps/desktop` 的 `test` 脚本，使根 `pnpm test` 不再静默跳过桌面端测试。
2. **收紧架构门禁**：堵住 `handler-no-db` 仅扫 `better-sqlite3` 的漏洞，覆盖 `indexDb` / `openIndex*` / `.prepare(`，并补齐夹具自检。
3. **补齐 TypeScript 路径映射与 CI 质量网**：在 `tsconfig.base.json` 补全 `@okashi/music-import`；让 `.github/workflows/ci.yml` 覆盖 `pnpm check` 与不依赖本地词典/打包产物的全部离线 `tests/check-*.mjs` 门禁。

## 2. 边界与明确不做（Q7 B）

- **本批不引入 `vue-tsc`**：`.vue` 文件类型检查单列后续任务（避免存量 `.vue` 类型债阻塞当前清理验收）。
- 不修改核心业务逻辑代码，只改 `package.json`、`tsconfig.base.json`、`tests/check-architecture.mjs` 与 `.github/workflows/ci.yml`。

## 3. 验收标准

1. 运行根 `pnpm test` 时，输出日志明确包含 `@okashi/desktop` 的 100 个 `*.test.mjs` 与 `corpus-revision.test.mts` 且全部通过。
2. `tests/check-architecture.mjs` 的 `handler-no-db` 夹具测试能检出 `import { openIndexReadOnce } from '../services/indexDb.js'` 与 `.prepare(...)` 越界，真实仓库扫描 `violations=0, exemptions=0`。
3. `tsconfig.base.json` 包含全部 9 个 `@okashi/*` 包路径（含 `@okashi/music-import`）。
4. `.github/workflows/ci.yml` 包含 `pnpm check`、完整 `pnpm test` 及所有可离线运行的 `check:*` 门禁，并清掉陈旧的 `jp-nlp` 注释。
5. 本地模拟执行 CI 中的每一个命令均通过。
