# Desktop 通用冒烟与传输边界

> 来源：`apps/desktop/AGENTS.md`（2026-11-02 迁出）。本文件是该域验证的事实源；后续变更同步更新本文件与 change-log，勿回写 AGENTS 正文。
- 通用改动：`pnpm --filter @okashi/desktop build`，并验证启动、搜索、点击命中后播放、歌词联动。
- 改传输 / handler / apiClient：业务一律 HTTP（renderer 侧只能经 `renderer/utils/apiClient.ts`，基址只有 `renderer/utils/apiBase.ts` 一份）、新增 IPC 前确认属「原生面」三类。`dev:desktop:browser`（无 preload）**只是开发辅助环境的最低可用性检查**：页面能加载、控制台无 error —— **不逐功能验收、不为它维护第二路径**（它不是产品运行目标，见根 AGENTS.md §核心边界）。媒体字节例外（`audioUrl` / `mediaUrl` / `coverUrl` / `POST /api/tts/speak`）刻意不进 apiClient，清单登记在 `apiClient.ts` 头部。
