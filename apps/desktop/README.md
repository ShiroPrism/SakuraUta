# P3 — Electron 桌面端（当前实现）

这是 `okashi` 的桌面应用子项目，基于 Electron + Vue + Vite。

## 架构

```text
Electron Main (main.ts)
  ├─ 启动 backend 子进程 (main-dev.ts, :3001)
  └─ IPC 暴露给 Renderer (preload.ts)

Renderer (Vue + Vite)
  └─ 通过 window.okashi 与 backend API 获取搜索/播放数据
```

## 关键文件

- `src/main.ts`：Electron 主进程与 IPC
- `src/main-dev.ts`：本地 HTTP API（搜索/音频/歌词时间轴）
- `src/preload.ts`：`window.okashi` 桥接
- `src/renderer/App.vue`：主界面与播放器联动逻辑
- `src/renderer/env.d.ts`：Renderer API 类型声明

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