# 测试网接入、架构门禁收紧与 CI 补齐（Child 3 Design）

## 1. 桌面端测试接入 `pnpm test`

- **现状**：根 `package.json:58` 执行 `pnpm -r --workspace-concurrency=1 --filter "@okashi/*" run test`，而 `apps/desktop/package.json` 只有 `test:renderer`（且仅匹配 `tests/*.test.mjs`，漏掉 `tests/corpus-revision.test.mts`）。
- **改动**：
  - 在 `apps/desktop/package.json` 新增 `"test"` 脚本，串行执行两段：
    1. `node ./node_modules/tsx/dist/cli.mjs --test "tests/*.test.mjs"`
    2. `node ./node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.json "tests/corpus-revision.test.mts"`
  - 保留 `"test:renderer"` 脚本（向后兼容既有技能/文档调用方式，或令其复用相同范围，确保根 `pnpm check:renderer` 不中断）。
  - 注意检查根 `package.json` 中的 `check:window-state` / `check:corpus-revision` 是否仍正常直接运行。

## 2. 收紧 `tests/check-architecture.mjs` 架构门禁

- **`handler-no-db` 规则扩展**：
  - 原规则只匹配 `/better-sqlite3/`；
  - 扩展 `patterns`（作用域仍为 `apps/desktop/src/main/handlers`）：
    - `/better-sqlite3/`
    - `/services\/indexDb(?:\.js|\.ts)?['"]/` 或 `/\bopenIndex(?:Read|ReadOnce|Write)\b/`（禁止 handler 引用索引库连接入口）
    - `/\.prepare\s*\(/`（禁止 handler 拼装 SQL）
  - 补充夹具自检：测试 `mediaHandlers.ts` 曾出现过的 `import { openIndexReadOnce } from '../services/indexDb.js'` + `db.prepare(...)` 会被精确检出。
- **复核前两批门禁联动**：确认 `no-child-process` 放行 `ffmpegSlicer.ts` 且 `ipc-native-surface-only` 已收窄去掉 `getAppInfo`。

## 3. `tsconfig.base.json` 与 `.github/workflows/ci.yml`

- **`tsconfig.base.json:7-17`**：补入 `"@okashi/music-import": ["packages/music-import/src/index.ts"]`。
- **`.github/workflows/ci.yml`**：
  - 修复第 5 行注释：`jp-nlp` → `@okashi/nlp`。
  - 质量步骤升级为：
    1. `pnpm install --frozen-lockfile`
    2. `pnpm build`
    3. `pnpm check`（涵盖 `lint`、`format:check`、`typecheck`、`check:architecture`、`check:app-icons`、`check:agents-budget`）
    4. `pnpm test`（已包含 8 个包单测 + 101 个桌面端测试）
    5. 离线专项门禁逐项执行（先核验每条在无本地词典/无 Electron 二进制下均可独立通过）：`pnpm check:subtitle-pairing`、`pnpm check:subtitle-role-audit`、`pnpm check:playback-interlude`、`pnpm check:library-roots`、`pnpm check:theme-tokens`、`pnpm check:prototype-pages`、`pnpm check:lyrics-grammar`、`pnpm check:app-shell`、`pnpm check:window-state`
    6. `pnpm --filter @okashi/desktop exec electron-vite build`
  - **显式排除需词典或打包产物的门禁**：`check:search-recall`（需 `data/dicts/`）、`check:packaged-desktop`（需 NSIS/win-unpacked 产物），在 CI 注释中写明原因。

## 4. 风险与核验要点

- 在 `ELECTRON_SKIP_BINARY_DOWNLOAD=1` 条件下逐条跑一遍拟写入 CI 的离线 `check:*` 脚本，确认没有任何脚本暗中依赖 `data/dicts/`、`data/okashi.sqlite` 或 Electron 二进制，否则在 CI 中必挂。
