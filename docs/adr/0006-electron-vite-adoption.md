# ADR-0006: 采用 electron-vite 作为桌面端构建编排

- **Status:** Accepted
- **Date:** 2026-08-04
- **Supersedes:** `tsc` 编译 main/preload + `concurrently`/`wait-on` 手工编排的开发流程

> **修订注记（2026-11-27）**：后续架构收敛后，桌面端构建为单一主进程入口 `src/main/index.ts` 加 4 个 worker 入口（`indexWorker`、`wordStatsWorker`、`edgeTtsWorker`、`dictionaryImportWorker`）；`main-dev.ts` 与纯浏览器开发入口 `vite.config.ts`（`dev:desktop:browser`）均已移除，Electron 桌面壳为唯一开发与产品运行环境。
>
> **修订注记（2026-12-02）**：桌面构建链升级至 `electron-vite@6.0.0` + `vite@8.4.0`（Rolldown）；`electron.vite.config.ts` 中 `renderer.optimizeDeps.esbuildOptions.define` 同步迁移为 `renderer.optimizeDeps.rolldownOptions.transform.define`；`electron-vite@6` 会对主进程 ESM 产物注入 `const __dirname = import.meta.dirname` shim，主进程源码不得在模块顶层重复声明 `const __dirname`（`mainWindow.ts` 已改为 `moduleDir`）。

## Context

迁移前的桌面端开发流程由多个独立工具手工拼装：

- `tsc` 编译 `src/main.ts` / `main-dev.ts` / `preload.cts` 到 `dist/`；
- `concurrently` 并行起 `vite`（renderer）与 `electron .`；
- `wait-on` 轮询 5173 端口就绪后才启动 Electron；
- dev 判定靠 `--dev` 命令行参数硬编码 `http://localhost:5173`。

问题：编排脆弱（任一环失败即僵死进程，本次事故的孤儿 backend 即源于此）、无主进程热重载、preload 的 CJS 产物依赖 `.cts` 扩展名这类 tsc 技巧、生产/dev 路径分叉多。用户同时提出：社区当前普遍推荐 electron-vite，希望评估迁移。

评估结论（分两笔账）：

- electron-vite **不能**修复当次 `EPERM` 报错——原生模块 ABI 问题与构建工具无关（见 ADR-0005）。
- 但作为开发体验升级，electron-vite 提供 main/preload/renderer 统一配置、主进程变更自动重建重启、标准化的 `ELECTRON_RENDERER_URL` 注入，能替换全部手工编排。项目已用 Vite，迁移成本可控。

## Decision

采用 **electron-vite `^5.0.0`**（peer 兼容现有 vite `^5`）：

- 新增 `apps/desktop/electron.vite.config.ts`，三段配置：
  - **main**：双入口 `src/main.ts` + `src/main-dev.ts`（backend 由主进程以 `ELECTRON_RUN_AS_NODE` 子进程拉起，须与 main.js 同目录产出）；`externalizeDepsPlugin()` 保持所有 `dependencies` external，原生模块与 `@okashi/*` 运行时解析。
  - **preload**：`src/preload.ts` 显式 `format: 'cjs'` + 产物名 `preload.cjs`（沙箱 preload 必须 CJS；`preload.cts` 因此改名回 `preload.ts`）。
  - **renderer**：沿用 vue + tailwind 插件，端口固定 5173，root 为 `src/renderer`。
- 产物布局 `dist/` → `out/`（`out/main`、`out/preload`、`out/renderer`）；`package.json` `main` 指向 `./out/main/main.js`，electron-builder `files` 同步改为 `out/**/*`。
- `dev` 判定从 `--dev` argv 改为 electron-vite 注入的 `process.env['ELECTRON_RENDERER_URL']`。
- `vite.config.ts` 退化为复用 electron-vite renderer 段的薄壳，供纯浏览器联调（唯一事实来源，避免双配置漂移）。
- 移除 `concurrently`、`wait-on` devDependencies 与 `build:ts`/`dev:electron` 等脚本。
- 死代码 `dev-runner.mjs` 一并删除。

## Consequences

**优点：**
- 单一编排入口：`electron-vite dev` 一条命令完成 main 构建、renderer dev server、Electron 启动与退出清理，孤儿进程面大幅收窄。
- 主进程/preload 改动自动重建重启；renderer 保持 HMR。
- dev/生产路径收敛（`ELECTRON_RENDERER_URL` 与 `out/renderer/index.html` 二选一）。

**代价 / 注意点：**
- `getAppRoot()` 的路径层级随产物目录变化（`out/main` 比 `dist` 深一级，需向上 4 级到仓库根）——本次已修复并回归 `/api/songs`，后续改动产物布局须同步核对。
- electron-vite 要求 main 段 `build.target` 为 node 目标，不可手写 `esnext`（交给其按 Electron 版本自动推断）。
- 打包链路（electron-builder + `package-win.mjs`）仅调整了 `files` 路径；完整 NSIS 打包未在本次环境执行，发布前需跑一次 `pnpm package:desktop` 验证。
