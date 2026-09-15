# P3 — Electron 桌面端（当前实现）

这是 `okashi` 的桌面应用子项目，基于 Electron + Vue + electron-vite。

## 架构

```text
Electron Main (src/main.ts)
  ├─ 启动 backend 子进程 (src/main-dev.ts, :3001，ELECTRON_RUN_AS_NODE)
  └─ IPC 暴露给 Renderer (src/preload.ts → window.okashi)

Renderer (Vue + Vite，dev server :5173)
  └─ 通过 window.okashi 与 backend API 获取搜索/播放数据
```

构建由 `electron.vite.config.ts` 统一编排（ADR-0006），产物输出到 `out/`：

- `out/main/main.js` + `out/main/main-dev.js`（主进程与 backend）
- `out/preload/preload.cjs`（沙箱 preload，必须 CJS）
- `out/renderer/`（Vue 前端）

原生模块 `better-sqlite3` 13.x 内置 N-API prebuilt 二进制（`prebuilds/`），
Node 与 Electron ABI 通用，**无需 electron-rebuild**（ADR-0005）。

## 关键文件

- `electron.vite.config.ts`：main/preload/renderer 构建编排
- `src/main.ts`：Electron 主进程与 IPC
- `src/main-dev.ts`：本地 HTTP API（搜索/音频/歌词时间轴）
- `src/preload.ts`：`window.okashi` 桥接
- `src/renderer/App.vue`：组合根（装配 composable + 模板绑定 + 挂载引导，ADR-0022）
- `src/renderer/composables/`：状态与规则所在（含 App shell 模块：导航、外观、偏好、队列、浮层开关、派生数据刷新）
- `src/renderer/composables/useViewBindings.ts`：RouterView 的 props/事件投影表（ADR-0021/0022）
- `src/renderer/env.d.ts`：Renderer API 类型声明

`vite.config.ts` 仅复用 `electron.vite.config.ts` 的 renderer 段，供纯浏览器联调使用。

## 运行方式

在仓库根目录：

```bash
pnpm dev:cli -- rebuild
pnpm dev:desktop
```

仅浏览器联调：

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
