# C6 显式错误模型：去掉静默降级

## Goal

消灭核心查询路径的 `catch → []`：搜索与词频的失败必须成为显式错误（HTTP 5xx / IPC 抛错），界面区分「无结果」与「查询失败」。这是 ADR-0011 已明令禁止、且已在视频命名审计里被点名为「静默零命中」隐患的模式。

## Background

- 审计证据（A-08）：`docs/architecture-audit-2026-09-29.md` 第三节。`packages/search/src/index.ts:263-264`（`searchAny` 失败 = 零命中）、`:420-421`（`wordStats` 失败 = 空结果）；对照：`08-09-online-music-providers/prd.md` 已把「禁止吞错返回空数组」写入 PRD；`libraryIndexer` 的 `parsedSummary ?? 0` 属同类（由 C1 一并消除，因为协议改为 postMessage 后不再有解析失败）。
- 决策：ADR-0038 未包含此项（独立验收）；父级设计 §2 C6。

## Requirements

- R1 `packages/search`：`searchAny` / `wordStats` 的 `catch` 改为抛出带 code 的错误（如 `SearchDbError`，code：`db_unavailable` / `sql_failed`）；保留「空结果」为正常返回（零命中不是错误）。
- R2 HTTP：`/api/search` 与 `/api/word-stats` 在查询失败时返回 5xx + `{ error }`（沿用现有错误包装风格）；不得把错误写成空数组。
- R3 renderer：搜索页与词频/五十音页呈现错误态（区分「无结果」与「查询失败」，文案简短，不复用「未找到」空态文案）；若 C3 已完成，错误由 apiClient 统一抛出。
- R4 变更记录：行为变化写入 change-log（旧行为=静默空结果；新行为=显式失败），并注明对既有用户的可观察差异。
- R5 顺带核对 `mediaHandlers` / `songLibraryService` 中「单曲失败不阻断」的 catch（如 `songLibraryService.ts:214-216`）：那些是**逐条降级**语义（合理的），本批不动，但需在代码注释里与「静默降级」区分（避免后被误清理）。

## Acceptance Criteria

- [ ] `grep -n "catch" packages/search/src/index.ts` 中不再出现 `return []` / `return emptyResult` 形态的静默降级（逐条说明保留项）。
- [ ] 造错验证：把 dbPath 指向不存在文件（或以只读方式制造 SQL 失败）→ `/api/search` 返回 5xx；界面出现「查询失败」态而非「没有结果」。
- [ ] 正常回归不变：`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます`、`梦 → 夢`、`铁 / 鐵 → 鉄` 结果与改动前一致；零命中查询仍为正常空态。
- [ ] `pnpm test`：`packages/search/tests/*` 增补失败路径用例（抛错而非空数组）。
- [ ] change-log 有条目。

## 依赖与顺序

- 依赖 C3（前端错误呈现入口与统一 client；若 C3 未完成，本批仍可先做 packages + HTTP 两层，前端错误态后续补）。
- 与 C1 无重叠（C1 消除的是索引协议解析失败）。

## 明确不做

- 不改「逐条降级」类 catch（单曲元数据失败不阻断列表、单曲时长失败不阻断回填）——那是刻意的容错语义。
- 不引入错误码体系 / 全局错误总线 / Result 类型替换 Promise。
- 不改 IPC 侧错误形状（C3 之后业务不再走 IPC）。
- 不改搜索语义、排序与候选生成（ADR-0009/0017）。

## Notes

- `design.md` / `implement.md` 在 start 前补齐（需先枚举 `packages/search` 与调用方的全部 catch 点并分类：静默降级 vs 逐条容错）。
- 回滚：单批 `git revert`；无数据影响。