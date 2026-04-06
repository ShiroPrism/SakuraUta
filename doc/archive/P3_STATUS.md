# P3 阶段完成情况（精简版）

## 结论
P3（Electron 最小桌面壳）已完成，且当前实现已包含“可播放、可滚动歌词、可调音量、同曲聚合搜索结果”的核心体验。

## 本次聊天内完成的关键变更
- 完成 Electron + Vue 桌面壳基础能力：搜索、结果展示、IPC 通信。
- 修复开发链路问题：
  - Vite `.vue` 解析异常（确保 `vite.config.ts` 与 `@vitejs/plugin-vue` 生效）。
  - Electron 二进制安装与镜像配置问题（中国网络场景）。
  - 端口冲突与多进程残留导致的启动不稳定。
- 新增播放能力（P3核心）：
  - 点击搜索命中后跳转并播放：`audio.currentTime = hit.time; audio.play()`。
  - 支持浏览器模式与 Electron 模式播放。
- 新增歌词联动能力：
  - 右侧歌词面板根据播放时间自动高亮。
  - 高亮歌词滚动时垂直居中。
  - 拖动进度条时显示每句歌词时间轴，停止后自动隐藏。
- 新增音量控制：底部播放器加入音量滑杆与百分比显示。
- 搜索契约与展示同步升级：
  - backend `/api/search` 固定返回“同曲聚合 + `hits[]`”结构。
  - 前端按歌曲分组展示，歌曲下列出对应命中歌词。
  - 默认不再固定截断 20 条搜索结果。
- 样式体系重构：
  - 已接入 Tailwind CSS（通过 `@tailwindcss/vite`）。
  - 页面样式已迁移到 `App.vue`（utility classes）。
  - 已移除 `apps/desktop/src/renderer/style.css`。

## 当前能力（可验收）
- 搜索：输入日语关键词 → 返回“按歌曲聚合”的命中列表。
- 播放：点击命中行 → 加载对应歌曲并跳转到命中时间播放。
- 歌词：右侧完整歌词时间轴展示，随播放自动高亮+滚动。
- 控制：播放/暂停、进度拖动、音量调节。

## 关键文件（已变更）
- 前端：
  - `apps/desktop/src/renderer/App.vue`
  - `apps/desktop/src/renderer/main.ts`
  - `apps/desktop/src/renderer/env.d.ts`
- 桌面与预加载：
  - `apps/desktop/src/main.ts`
  - `apps/desktop/src/preload.ts`
- 后端开发服务：
  - `apps/desktop/src/main-dev.ts`
- 构建与依赖：
  - `apps/desktop/vite.config.ts`
  - `apps/desktop/package.json`
  - `.npmrc`
  - `pnpm-workspace.yaml`
- 文档：
  - `P3_STATUS.md`（本文件）

## P3+ 新增变更（后续完善）

### 歌曲列表模块
- 左侧新增"歌曲"Tab，展示曲库全部歌曲（封面/标题/歌手/专辑）
- 点击歌曲直接播放，播放器与歌词面板联动
- 新增 `/api/songs` 接口：返回曲库歌曲列表
- 新增 `/api/song-metadata` 接口：返回单曲 ID3 元数据（含内嵌封面 Base64）
- 新增前端组件：
  - `SongListPanel.vue`（歌曲列表 UI）
  - `useSongList.ts`（状态管理 composable）

### SQLite 兼容性升级
- 全部 SQLite 访问从 `node:sqlite` 迁移至 `better-sqlite3`
- 原因：Electron 34.x 内置 Node 20.x，不支持 `node:sqlite`（需 Node 22.5+）
- 受影响文件：
  - `apps/desktop/src/main-dev.ts`
  - `apps/desktop/src/services/fileResolver.ts`
  - `apps/desktop/src/services/searchEngine.ts`
  - `packages/search/src/index.ts`
  - `packages/indexer/src/index.ts`
- `.npmrc` 新增 `onlyBuiltDependencies=better-sqlite3` 以允许原生模块编译

## 启动方式
- Electron 开发模式：
  - `pnpm dev:desktop`
- 浏览器联调模式（前后端并发）：
  - `pnpm dev:desktop:browser`
- 索引准备（首次或数据变更后）：
  - `pnpm dev:cli -- rebuild`

## 备注
- SQLite 已统一使用 `better-sqlite3`，不再有 `node:sqlite` 实验性警告。
- 进入 P4 时可继续做：搜索词命中高亮、历史记录、读音显示、快捷键增强。
