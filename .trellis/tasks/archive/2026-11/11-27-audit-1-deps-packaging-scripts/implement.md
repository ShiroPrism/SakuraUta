# 依赖瘦身、安装包减重与失效脚本清理（Child 1 Implement）

> 前置条件：先确认 `pnpm exec` 可调用当前 `fluent-ffmpeg` 检查其 `_getArguments()` 参数顺序，再动文件。

## 实施清单

- [x] **1. 清理 `package.json` 依赖与脚本**
  - [x] 修改 `apps/desktop/package.json`：删除 `wanakana`、`node-edge-tts`、`fluent-ffmpeg`、`@types/fluent-ffmpeg`、`dev:browser`、`dev:vite`；将 9 个 renderer UI 包（`@lucide/vue`、`reka-ui`、`vue`、`@vueuse/core`、`vue-router`、`tailwind-merge`、`class-variance-authority`、`clsx`、`tw-animate-css`）移入 `devDependencies`；对齐 `vue: "^3.5.0"`、`vite: "^5.2.0"`。
  - [x] 修改 `packages/tts/package.json`：将 `"node-edge-tts": "^1.2.12"` 改为 `"node-edge-tts": "1.2.12"`。
  - [x] 修改 `packages/dictionary/package.json`：删除 `"@okashi/core": "workspace:*"`。
  - [x] 修改根 `package.json`：删除 `dev:desktop:browser`、`dev:desktop:browser:clean`、`concurrently`；将 `check:anon-playlist-import` 重命名为 `probe:anon-playlist-import`。
  - [x] 运行 `pnpm install` 更新 `pnpm-lock.yaml`。

- [x] **2. 用 `ffmpegSlicer.ts` 替换 `fluent-ffmpeg` 并更新架构门禁**
  - [x] 核实 `fluent-ffmpeg` 原参数顺序后，新建 `apps/desktop/src/main/services/ffmpegSlicer.ts`（`execFile('ffmpeg', ...)`，含 `ENOENT` 友好报错）。
  - [x] 修改 `apps/desktop/src/main/services/ankiService.ts`：删除 `fluent-ffmpeg` 导入，`sliceAudio` 改调 `runFfmpegAudioSlice`。
  - [x] 在 `apps/desktop/tests/` 新增单元测试验证 `ffmpegSlicer` 的命令行参数组装与 `ENOENT` / 非零退出码错误处理（mock/注入 runner 保持离线可执行）。
  - [x] 修改 `tests/check-architecture.mjs`：`no-child-process` `allowlist` 加入 `'apps/desktop/src/main/services/ffmpegSlicer.ts'`，并补充夹具测试断言。

- [x] **3. 退场浏览器联调配置与修复损坏脚本**
  - [x] 删除 `apps/desktop/vite.config.ts`，清理 `apps/desktop/electron.vite.config.ts:20` 过时注释。
  - [x] 删除根目录未跟踪 `.tmp-esm-test/`，移除 `eslint.config.mjs` 中的 `'.tmp-esm-test/**'` ignore。
  - [x] 修复 `scripts/bench-tokenize.mjs`：移除 `sudachi` 逻辑与 `benchSudachi()`，使默认运行即只跑 Lindera。
  - [x] 修复 `scripts/ensure-electron.mjs`：顶部导入 `readdirSync` 与 `createRequire`，清理文件内中段 `import` 与函数内 `require('node:fs')`。
  - [x] 使用 `git mv scripts/check-anon-playlist-import.mjs scripts/probe-anon-playlist-import.mjs` 并把 `createRequire` 替换为动态 `await import('../packages/music-import/dist/index.js')`。
  - [x] 额外修复 `apps/desktop/package-win.mjs`：在删除桌面端冗余 `node-edge-tts` 后，通过 `realpathSync` 解析 `.deploy-app/node_modules/@okashi/tts/package.json` 再执行 `createRequire`。

- [x] **4. 批次验证**
  - [x] `pnpm build && pnpm check`（确认 `lint`、`format:check`、`typecheck`、`check:architecture`、`check:app-icons`、`check:agents-budget` 全绿）。
  - [x] `pnpm --filter @okashi/dictionary test && pnpm --filter @okashi/tts test && pnpm --filter @okashi/desktop test:renderer`。
  - [x] `pnpm --filter @okashi/desktop build` 与 `pnpm package:desktop`（`app.asar` 由 68.98 MB 降至 34.00 MB，净减 34.98 MB）；`pnpm check:packaged-desktop` 因端口 3001 被运行中实例 PID 19268 占用而未启动新实例。
