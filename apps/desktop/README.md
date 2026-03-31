# P3 — Electron 桌面端（当前实现）

这是 `okashi` 的桌面应用子项目，基于 Electron + Vue + Vite。

当前已实现：

- 搜索（本地 backend + IPC）
- 搜索结果按歌曲聚合展示（每首歌仅一次，子项为 `hits[]`）
- 点击命中后跳转播放
- 歌词联动高亮滚动
- 进度拖动 + 音量控制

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

## 搜索契约

### `GET /api/search?word=...`

固定返回分组结构：

```ts
Array<{
  songId: string;
  hits: Array<{
    songId: string;
    time: number;
    rawText?: string;
  }>;
}>
```

说明：

- 同一首歌只出现一次
- 该歌曲的所有命中歌词在 `hits[]`
- 默认不再固定截断 20 条结果

## 下一步（P4）

- 命中词高亮
- 搜索历史
- 读音显示
- 键盘交互（Enter / ↑ / ↓）
