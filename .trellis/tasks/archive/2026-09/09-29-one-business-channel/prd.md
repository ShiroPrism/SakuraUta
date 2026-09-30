# C3 业务通道收敛：HTTP-first + renderer api client + 用例层

## Goal

落实 ADR-0011 悬空的「单通道」决议与其在 ADR-0038 中的细化：业务 API 唯一走 HTTP，renderer 收敛到一个 api client，IPC 只保留原生面与事件；同一业务的响应整形只保留一份实现。

## Background

- 审计证据（A-05）：`docs/architecture-audit-2026-09-29.md` 第三节。现状：HTTP ≈40 路由已是主业务通道；IPC 只剩 7 个业务方法；renderer 有 7+ 处 `window.okashi?.x ? IPC : fetch` 二分（`useSearch.ts:156`、`useGojuuon.ts:70/174`、`useWordStats.ts:69`、`useLibraryRevision.ts:103`、`useAnki.ts:229/253`）与 2 处旧形状容错（`useGojuuon.ts:176-183`）；`wordStats` 整形两份（`handlers/queryHandlers.ts:58-71` vs `services/searchRuntime.ts:220-233`），白名单两份。
- 决策：ADR-0038 决策 3/4；父级设计 §2 C3。

## Requirements

- R1 新增 `renderer/utils/apiClient.ts`：统一 base（`127.0.0.1:3001`）、GET/POST/PUT、错误形状、JSON 解析；按域导出业务函数（search / songs / lyrics / dictionaries / tokenizer / tts / settings）。
- R2 删除 renderer 内全部「IPC or HTTP」二分：业务一律 apiClient；**事件订阅保留 IPC**（`useDerivedDataRefresh` 的 `onLibraryUpdated`）。
- R3 删除 IPC 业务方法：`search`、`word-stats`（同步删除 `main/index.ts` 的 `ipcMain.handle`、`preload.ts` 方法、`renderer/env.d.ts` 类型）；`resolve-audio-path` 在 start 前核查是否仍被 renderer 使用（已被 HTTP `audio-file` 取代则一并删除，否则保留并注明理由）。
- R4 整形合一：`wordStats` 的 entries 映射（romaji / percentage）与 `WORD_STATS_POS_FILTERS` 白名单只保留一份（放 `main/usecases/wordStats.ts`，HTTP 与任何残余调用方共用）。
- R5 删除两处旧形状容错（`Array.isArray(raw) ? { results: raw } : raw`）——IPC 分支删除后无来源。
- R6 `dev:desktop:browser`（纯浏览器联调）必须继续可用：它本就只走 HTTP，本批不得引入对 `window.okashi` 的硬依赖（原生面调用处保留可选链与降级提示，如 `useDictionaries` 的选文件）。

## Acceptance Criteria

- [ ] `grep -rn "window.okashi?.search\|window.okashi?.wordStats" apps/desktop/src/renderer` = 0；传输决策只存在于 `apiClient.ts` 一处。
- [ ] `preload.ts` 不再暴露 `search` / `word-stats`；`env.d.ts` 同步；`grep -rn "'search'\|\"search\"" apps/desktop/src/main/index.ts` 无残留 `ipcMain.handle`。
- [ ] 搜索页 / 五十音页 / 词频统计（歌词统计页）/ Anki 制卡 四页实机走查通过（含 0 结果、错误态与空态）。
- [ ] `pnpm check:renderer`、`pnpm --filter @okashi/desktop build` 通过。
- [ ] `dev:desktop:browser` 起服务后手动访问：搜索、歌曲列表、歌词行、词频四功能可用（原生面功能按降级提示处理）。
- [ ] 控制台零错误（沿用 AGENTS 的实机纪律）。

## 依赖与顺序

- 依赖 C0；建议在 C1/C2 之后（那时 main 侧已稳定）。
- C6（显式错误模型）依赖本批提供的前端错误呈现入口。

## 明确不做

- 不改 HTTP 路由路径与字段（它们是既有契约，含媒体字节三个端点）。
- 不引入 HTTP 鉴权/端口变更/Origin 策略调整。
- 不把媒体字节改成自定义协议（`protocol.handle` 方案已被 ADR-0038 决策 3 排除）。
- 不重构 renderer 组件结构与路由（ADR-0021/0022）。
- 不动 `useDerivedDataRefresh` 的事件通道（事件只能走 IPC，属于例外）。

## Notes

- `design.md` / `implement.md` 在 start 前补齐（需先 grep 出全部调用点清单与每处迁移归属）。
- 回滚：单批 `git revert`（preload 与 renderer 同批，避免中间态）。