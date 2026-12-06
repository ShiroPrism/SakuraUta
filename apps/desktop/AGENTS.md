# AGENTS.md — apps/desktop

本文件仅覆盖 `apps/desktop/**`。未特别说明的全局规则，仍遵循仓库根 [AGENTS.md](../../AGENTS.md)；产品名与内部技术名的分离规则以根文件为准。

## 目标与边界

- 此目录是 Electron + Vue 桌面壳，不承载可复用核心业务逻辑；搜索、索引、歌词解析等核心逻辑继续放在 `packages/*` 或桌面端服务层，不写进 UI 组件。
- Renderer 不得直接访问 Node 能力；必须经 `preload.ts` 或 IPC 暴露。
- NLP 能力（分词、英语 UPOS / lemma、注音、罗马音）通过 `@okashi/nlp` 提供，桌面端不直接依赖 kuromoji、kuroshiro、wink、`wanakana` 等 NLP 库。
- 不随意修改默认开发端口：Vite `5173`，backend `3001`。
- 组件 / composable / 状态 / 类型的实现规范看 Trellis 前端文档：[index.md](../../.trellis/spec/frontend/index.md)、[component-guidelines.md](../../.trellis/spec/frontend/component-guidelines.md)、[quality-guidelines.md](../../.trellis/spec/frontend/quality-guidelines.md)。

## 目录结构（src/）

- `src/main/`：Electron Main 进程，单一入口 `index.ts`（通过 `app.isPackaged` 区分开发/生产）
  - `handlers/`：**transport 层**（`mediaHandlers.ts`、`queryHandlers.ts`、`settingsHandlers.ts`、`ankiHandlers.ts` 等）—— 只做参数解析 / 形状校验 / 状态码 / 写响应；**禁止**业务规则、文件系统遍历、SQL、`new Database` / `indexDb` / `openIndex*` 调用与改写 service 运行时状态对象（ADR-0038 决策 4）
  - `usecases/`：含规则或整形的用例（现仅 `wordStats.ts` 承接词频整形）；新规则先想这里，**不要落回 handler**，也不要把它扩成通用分层
  - `services/`：主进程服务层，按职责单向依赖：`workspaceConfig.ts` → `searchRuntime.ts` → `songLibraryService.ts` / `libraryIndexer.ts`；另有 `ankiService.ts`（制卡编排 + AnkiConnect + `ffmpegSlicer.ts` 切片，下游是 `ankiHandlers.ts` 的 HTTP 路由，**不再有 IPC**）、`fileResolver.ts`、`videoResolver.ts`、`searchEngine.ts`、`dictionaryService.ts`、`ttsService.ts`、`libraryEvents.ts`
    - `services/indexDb.ts`：**索引库唯一连接入口**（`openIndexRead` 池化只读 / `openIndexReadOnce` 一次性只读 / `openIndexWrite` 短写）。其它模块不得 `new Database`，**池句柄调用方不得 close**（零历史兼容基线，schema 由 `@okashi/indexer` 一步建表，不在 `indexDb` 做旧库列迁移）
    - `services/indexTaskRunner.ts` + `workers/indexWorker.ts`：索引族任务句柄（族内串行、可取消、退出收敛）与 worker_thread 执行体 —— 桌面端不得再 spawn `pnpm` / CLI
  - `server/apiServer.ts`：进程内 HTTP API（`127.0.0.1:3001`）—— **唯一业务通道**（媒体字节与原生对话框除外）
  - `windows/mainWindow.ts`：窗口/菜单/窗口控制 IPC 创建逻辑
- `src/preload/preload.ts`：`window.okashi` 桥接（构建为 `out/preload/preload.cjs`，沙箱要求 CJS）
- `src/shared/types/*`：跨 main/preload/renderer 共享类型，通过 `@shared/*` 别名引用（同时在 `electron.vite.config.ts` 与 `tsconfig.json` 中配置）
- `src/renderer/**`（`router.ts` / `App.vue` / `composables/` / `views/` / `components/` / `env.d.ts`）：**布局与 ownership 规则见 [.trellis/spec/frontend/directory-structure.md](../../.trellis/spec/frontend/directory-structure.md)**（路由唯一事实源 ADR-0021、组合根 ADR-0022、启动路由恢复的种入时机）；新增 View 补 case 见 `frontend/index.md` §App Shell Boundaries。
- `electron.vite.config.ts`：main/preload/renderer 三段构建编排（产物输出到 `out/`），main 构建入口固定为 `src/main/index.ts`

## 新增 main/ 子模块时的约束

- 新服务模块放入 `main/services/`，只能被更下游的模块或 `main/index.ts`/`main/server/apiServer.ts` 引用，禁止循环依赖（依赖顺序：`indexDb`/`workspaceConfig` → `searchRuntime` → `songLibraryService`/`libraryIndexer` → `apiServer` → `index.ts`；`indexTaskRunner` 依赖 `indexDb`；`workers/` 与 `usecases/` 不参与该链）。
- ⚠️ **新增 / 移动 worker 入口时必须在 `electron.vite.config.ts` 的 main rollup `input` 里注册**，且引用 URL 用 `new URL('./<name>.js', import.meta.url)` —— 本目录模块会被打进 `out/main/main.js`，只有**同目录**解析才对（写成 `../workers/…` 会在运行时 `Cannot find module`，已踩过一次）。
- 边界门禁 `pnpm check:architecture` 断言 ADR-0038 的四条边界 + 召回编排单一实现（ADR-0039，scope 含 `packages/cli/src`）+ 导入两条 + UI 库唯一 —— 完整清单见 `tests/check-architecture.mjs` 的 `GATES`；确需暂缓的按 `// arch-gate:allow-<id> <理由>` 登记，**批次完成后删除豁免收网**。
- `main/index.ts` 只做 CDP 调试端口设置、`app` 生命周期钩子、`ipcMain.handle` 转发，不写业务逻辑；业务逻辑一律下沉到 `services/`。

## 本地约定

- 接口同步演进：**业务接口**只需同步 `src/main/handlers/*`（及相应 `main/services/*`）与 renderer 侧类型/调用方 —— 业务面只有 HTTP 一条通道。**原生面**（共 13 个：`pick*` 2 / `window*` 8 / `on*` 3）才需要三方一致：`src/main/index.ts`、`src/preload/preload.ts`、`src/renderer/env.d.ts`。往 `window.okashi` 加业务方法会被 `pnpm check:architecture` 的 `ipc-native-surface-only` 门禁拦住（Anki 曾长期在 IPC 上承载业务，0.38.0 已收敛）。
- 跨层共享类型放 `src/shared/types/*` 并通过 `@shared/*` 引用，不要用相对路径穿透 `main/preload/renderer` 层级。
- 样式优先使用现有 Tailwind 体系；不要重新引入新的全局样式文件。
- UI 组件优先复用 `components/ui/*`（shadcn-vue → reka-ui 封装）；缺变体先扩展，无合适原语再自建。契约见 [.trellis/spec/frontend/ui-component-contract.md](../../.trellis/spec/frontend/ui-component-contract.md)。
- 动态交互效果（多元素协同、时间轴编排、FLIP 位移、展开/收起过渡等）优先使用 `gsap`（见 ADR-0081 与 [component-guidelines.md](../../.trellis/spec/frontend/component-guidelines.md)）；须做好中断 `kill()` / 清理内联属性与 `prefers-reduced-motion` 降级。
- SQLite 访问保持使用 `better-sqlite3`，不要回退到 `node:sqlite`。
- 不使用 emoji 图标，始终使用 Lucide 图标库。

## 常用命令

```bash
pnpm dev:desktop
pnpm --filter @okashi/desktop build
pnpm --filter @okashi/desktop test
```

## 验证重点

- **分级执行**：小改动优先跑受影响的单测（`node --import tsx --test apps/desktop/tests/<file>.test.mjs`）、`pnpm --filter @okashi/desktop typecheck` 与 `pnpm check:architecture`（加对应专项门禁），无需每次全仓构建与全量 `pnpm check` / `pnpm test`；大变更收尾、合并或任务归档前再跑 `pnpm --filter @okashi/desktop build`、全量门禁与 `pnpm test`（已接入全部桌面端测试）及启动 / 搜索 / 播放 / 歌词联动。
- 按改动域加载 `.agents/skills/project-verify/` 的对应 reference：索引 / worker、搜索、播放 / 歌词、外壳 / 窗口、TTS、分词词典、导入、在线歌单、Anki、UI。英语完整学习面（词卡 / 词典 / TTS / Anki / 词频）见 ADR-0064 与 `desktop-tokenizer.md`。
- 三条不可忘记：① 改索引族 / worker 必须在**打包产物**上跑增量 + 重建 + 取消重建；② 改 `main/**` 或 preload 后必须重启 dev 应用；③ 校验类验证一律用临时夹具目录。
- 完整回归项、门禁索引与证据标准见 skill；不要把它们复制回本文件。
