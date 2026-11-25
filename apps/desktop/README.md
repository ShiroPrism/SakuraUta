# SakuraUta — Electron 桌面端

这是 SakuraUta 的桌面应用子项目，基于 Electron + Vue + electron-vite。`okashi` 是其内部技术
命名空间（`@okashi/*`、`window.okashi`、`OKASHI_*` 环境变量与数据库/缓存文件名），不是第二个产品名。

## 架构

```text
Electron Main (src/main/index.ts — 单一入口)
  ├─ 进程内 HTTP API（src/main/server/apiServer.ts，127.0.0.1:3001）—— renderer 的唯一业务通道
  ├─ 索引族 worker（src/main/workers/indexWorker.ts）—— worker_thread 内直调 @okashi/indexer，不经 CLI
  └─ IPC 只暴露原生面（src/preload/preload.ts → window.okashi）：文件对话框 / 窗口控制 / 事件推送

Renderer (Vue + Vite，dev server :5173)
  ├─ 业务数据：src/renderer/utils/apiClient.ts（HTTP）
  └─ 媒体字节：src/renderer/utils/audioUrl.ts / mediaUrl.ts（URL，唯一例外）
```

上面的边界由 ADR-0038 固化，并由 `pnpm check:architecture` 的四条门禁断言
（main 不启动子进程 / 索引库唯一入口 / renderer 业务只走 HTTP / handler 不碰数据库）。

构建由 `electron.vite.config.ts` 统一编排（ADR-0006），产物输出到 `out/`：

- `out/main/main.js`（主进程）+ `out/main/indexWorker.js`（索引 worker）+ `out/main/dictionaryImportWorker.js`（词典导入 worker）
- `out/preload/preload.cjs`（沙箱 preload，必须 CJS）
- `out/renderer/`（Vue 前端）

原生模块 `better-sqlite3` 13.x 内置 N-API prebuilt 二进制（`prebuilds/`），
Node 与 Electron ABI 通用，**无需 electron-rebuild**（ADR-0005）。

## 关键文件

- `electron.vite.config.ts`：main/preload/renderer 构建编排（**新增 worker 入口必须在此注册**）
- `src/main/index.ts`：Electron 主进程（bootstrap + `ipcMain.handle` 原生面转发）
- `src/main/server/apiServer.ts`：进程内 HTTP API（搜索 / 歌曲 / 歌词 / 词典 / TTS / 设置）
- `src/main/handlers/`：transport 层（解析 / 校验 / 状态码）；`src/main/usecases/`：含规则的用例
- `src/main/services/indexDb.ts`：索引库唯一连接入口（ADR-0038 决策 2）
- `src/main/workers/indexWorker.ts` + `src/main/services/indexTaskRunner.ts`：索引族执行体与任务句柄（ADR-0038 决策 1/5）
- `src/preload/preload.ts`：`window.okashi` 桥接（仅文件对话框 / 窗口控制 / 事件）
- `src/renderer/utils/apiClient.ts`：renderer 唯一业务传输入口（ADR-0038 决策 3）
- `src/renderer/App.vue`：组合根（装配 composable + 模板绑定 + 挂载引导，ADR-0022）
- `src/renderer/composables/`：状态与规则所在（含 App shell 模块：导航、外观、偏好、队列、浮层开关、派生数据刷新）
- `src/renderer/composables/useViewBindings.ts`：RouterView 的 props/事件投影表（ADR-0021/0022）
- `src/renderer/env.d.ts`：Renderer API 类型声明

`vite.config.ts` 仅复用 `electron.vite.config.ts` 的 renderer 段，供纯浏览器联调使用 —— 那是**开发辅助环境，不是产品运行目标**（无 preload ⇒ 无 `window.okashi` ⇒ 原生对话框 / 窗口控制 / 事件推送都不可用）。产品运行环境只有 Electron 桌面壳；不要为浏览器联调维护第二条业务路径（见根 `AGENTS.md` §核心边界与 `docs/glossary.md` §架构边界与协作）。

## 运行方式

在仓库根目录：

```bash
pnpm dev:cli -- rebuild
pnpm dev:desktop
```

仅浏览器联调（**开发辅助环境**，非产品运行目标）：

```bash
pnpm dev:desktop:browser
```

构建：

```bash
pnpm --filter @okashi/desktop build
```

打包 Windows 安装包：

```bash
pnpm package:desktop
```

安装包输出为 `release/SakuraUta-<version>-setup-x64.exe`，unpacked 可执行文件为
`release/win-unpacked/SakuraUta.exe`。安装态 userData 为 `%APPDATA%\SakuraUta`，业务工作区为
`%APPDATA%\SakuraUta\workspace`；开发态 userData 为 `%APPDATA%\SakuraUta-dev`，业务工作区仍是
仓库 `data/`。产品版本只由 root 与 `apps/desktop/package.json` 维护。

## 应用图标

打包图标位于 `build/`，由根目录的 `logo.jpg` / `logo.png` 源图生成：

```bash
pnpm build:icons
pnpm check:app-icons
```

- `build/icon_master_1024.png`：1024×1024 RGBA 透明母版，主体长边 820px。
- `build/icon.svg`：真矢量追踪源，不内嵌位图。
- `build/icon.ico`：16/24/32/48/64/128/256 七层；16/24/32 使用简化小尺寸层。
- `build/icon.icns`：16→1024 完整 ICNS 树，含 Retina 类型。
- `build/icon.png`：512px 通用 / Linux 兜底。
- `src/renderer/assets/app-logo.png`：侧边栏顶部 128px 品牌标记，由同一脚本生成。
- 根目录 `preview.png`：棋盘格与暗色任务栏对比预览，仅用于肉眼质检。

重新生成需要 `python -m pip install -r scripts/requirements-icons.txt`；生成结果随源码保存，
打包与 `pnpm check` 不需要 Python 依赖。Windows 打包配置使用 `signExecutable: false`，
只跳过代码签名，仍会写入 exe 图标与版本资源。开发态窗口图标也读取同一组产物；
修改主进程后需重启 `pnpm dev:desktop` 才会刷新。详见 ADR-0076。
