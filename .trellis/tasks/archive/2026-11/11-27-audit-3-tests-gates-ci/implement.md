# 测试网接入、架构门禁收紧与 CI 补齐（Child 3 Implement）

> 前置条件：必须在 Child 1 与 Child 2 完成后执行。

## 实施清单

- [x] **1. 桌面端测试接入 `pnpm test`**
  - [x] 修改 `apps/desktop/package.json`：新增 `"test"` 脚本，运行 `tests/*.test.mjs` 与 `tests/corpus-revision.test.mts`；保持 `test:renderer` 可用。
  - [x] 实跑 `pnpm test` 验证全部包 + 101 个桌面端测试文件（含 652 项 renderer/main 用例与 `corpus-revision.test.mts` 18 场景）通过。

- [x] **2. 收紧 `tests/check-architecture.mjs`**
  - [x] 在 `handler-no-db` 门禁新增规则禁止 `apps/desktop/src/main/handlers` 引入 `services/indexDb`、调用 `openIndexRead`/`openIndexReadOnce`/`openIndexWrite` 或 `.prepare(`。
  - [x] 补充对应夹具单测，运行 `pnpm check:architecture` 确认夹具与真实仓库均通过。

- [x] **3. 补齐 `tsconfig.base.json` 与 `.github/workflows/ci.yml`**
  - [x] 修改 `tsconfig.base.json` `paths`，补入 `"@okashi/music-import": ["packages/music-import/src/index.ts"]`（并在 `packages/music-import/src/providers/meting.ts` 显式声明 `/// <reference path="../meting.d.ts" />` 保障跨包 typecheck 自洽）。
  - [x] 逐条本地预跑拟加入 CI 的离线 `check:*` 命令（同步修正 `tests/check-playback-interlude.mjs` 中两处滞后于 ADR-0063 的断言后 9/9 通过）：
    `check:subtitle-pairing`、`check:subtitle-role-audit`、`check:playback-interlude`、`check:library-roots`、`check:theme-tokens`、`check:prototype-pages`、`check:lyrics-grammar`、`check:app-shell`、`check:window-state`。
  - [x] 更新 `.github/workflows/ci.yml`：补入 `pnpm check`、完整 `pnpm test`、上述已验证离线的 `check:*` 步骤，修正 `jp-nlp` 过时注释，并说明不纳入 `check:search-recall` 与 `check:packaged-desktop` 的原因。

- [x] **4. 批次验证**
  - [x] `pnpm build && pnpm check && pnpm test && pnpm --filter @okashi/desktop exec electron-vite build` 全绿。
  - [x] 在模拟 CI 环境变量（`ELECTRON_SKIP_BINARY_DOWNLOAD=1` + 空 `OKASHI_DICT_DIR`）下确认全部新增离线 CI 步骤 100% 通过。
