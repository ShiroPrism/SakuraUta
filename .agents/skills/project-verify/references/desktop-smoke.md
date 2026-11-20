# Desktop 通用冒烟与传输边界

> 来源：`apps/desktop/AGENTS.md`（2026-11-02 迁出）。本文件是该域验证的事实源；后续变更同步更新本文件与 change-log，勿回写 AGENTS 正文。
- 通用改动：`pnpm --filter @okashi/desktop build`，并验证启动、搜索、点击命中后播放、歌词联动。
- 改传输 / handler / apiClient：业务一律 HTTP（renderer 侧只能经 `renderer/utils/apiClient.ts`，基址只有 `renderer/utils/apiBase.ts` 一份）、新增 IPC 前确认属「原生面」三类。`dev:desktop:browser`（无 preload）**只是开发辅助环境的最低可用性检查**：页面能加载、控制台无 error —— **不逐功能验收、不为它维护第二路径**（它不是产品运行目标，见根 AGENTS.md §核心边界）。媒体字节例外（`audioUrl` / `mediaUrl` / `coverUrl` / `POST /api/tts/speak`）刻意不进 apiClient，清单登记在 `apiClient.ts` 头部。
- 改词频统计页（ADR-0071）：侧栏/顶栏文案必须是「词频统计」；`POST /api/word-stats` 成功；
  首字弹窗 ja 46 音 / en A-Z 且语言切换重置；单次词只筛行、汇总与占比分母不变；
  任意滚动位置 `[role=row]` ≤50；触底自动翻页且无重复词；曲库/当前播放队列/当前歌曲三范围与
  行点击词典弹窗、搜词按钮均正常；重建中 banner 与 not_ready 文案可见。日语榜不得出现纯拉丁
  词（`ADAMAS` / `I` / `LOVE` 等），英语榜不得出现日/韩文字；重建后抽查带「标题 - 艺人」首行的
  LRC，标题/艺人文本不应出现在词频统计或搜索语料中。
