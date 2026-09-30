# C0 立契约：ADR-0038 / AGENTS / 债务标注 / 门禁

## Goal

把 2026-09-29 审计产出的决策与边界**先固化为规则**，并给后续批次装上可自动失败的门禁 —— 否则 C1–C6 改完仍会回到「契约多份拷贝」的老路（ADR-0011 的教训）。

## Background

- 审计报告：[docs/architecture-audit-2026-09-29.md](../../../docs/architecture-audit-2026-09-29.md)；ADR 提案：[0038](../../../docs/adr/0038-architecture-convergence.md)；父任务：[prd.md](../09-29-arch-convergence/prd.md)。
- 本任务**不改任何业务代码**，只动文档与「新增一个门禁脚本」。

## Requirements

- R1 评审并把 [ADR-0038](../../../docs/adr/0038-architecture-convergence.md) 从「提案」改为「已接受」（如评审有修订，同步改内容与状态行）。
- R2 根 `AGENTS.md` 新增硬约束四条（与本轮决策一一对应）：
  1. 索引执行：桌面端不得 spawn `pnpm`/CLI；索引族在 worker_thread 内经 `@okashi/indexer` 执行（C1 后生效，先立规则）。
  2. 数据入口：`apps/desktop/src/main` 内 `new Database` 只允许出现在 `services/indexDb.ts`；读路径只用 readonly。
  3. 传输裁决：新增业务面一律走 HTTP（媒体字节例外）；IPC 只加原生面（对话框/窗口/事件）。
  4. Handler 边界：`handlers/*` 禁止业务规则、fs 遍历、SQL/`new Database`、写运行时状态对象。
- R3 根 `AGENTS.md` 的「验证要求」新增两条：**打包态四管线回归**（`pnpm package:desktop` 后触发增量索引与重建）与**边界门禁**（`pnpm check:architecture`），并注明 C1 完成后「改索引后提醒 `pnpm dev:cli -- rebuild`」的适用条件变化。
- R4 `apps/desktop/AGENTS.md`：重写「目录结构（src/）」段（新增 `indexDb` / `indexTaskRunner` / `workers` / `usecases`，标注 handlers 边界），并在「新增 main/ 子模块时的约束」里把依赖顺序更新为 C1/C2 之后的实际形态。
- R5 `docs/glossary.md`：① 在「双数据通道」与「打包态 spawn 断裂」两条上标注清偿状态（指向 C1/C3，**保留原条目**——它是 ADR-0011 的债务登记册，不改定位）；② 新增两条术语：「**索引任务句柄**」（索引族任务的统一生命期契约）与「**用例层**」（main 内承载业务规则与响应形状的薄层，只三处）。
- R6 `docs/adr/0011-engineering-audit-baseline.md`：追加一段「后续（2026-09-29）」——决策 3 由 ADR-0038 细化落实（HTTP-first 定案）、F-02 由 C1 清偿、F-06 的复发形态（搜索编排分叉）由 C1/C5 收敛。**保留原文供追溯**。
- R7 新增边界门禁脚本 `tests/check-architecture.mjs` + 根 `package.json` 入口 `check:architecture`（AGENTS 规则：根 `tests/` 每个脚本必须有入口）。断言四项：
  1. `apps/desktop/src/main/**` 内 `pnpm` 与 `spawn(` 命中 = 0（`spawn` 允许在 C1 之后用于 worker 之外吗？——本门禁只禁 `pnpm` 与 `child_process` 的 spawn/execFile/fork；白名单机制逐条注释豁免）；
  2. `apps/desktop/src/main/**` 内 `new Database` 仅命中 `services/indexDb.ts`（C2 前允许现状清单，以 `// arch-gate:allow-db` 注释豁免，C2 完成后收网）；
  3. `apps/desktop/src/renderer/**` 内 `window.okashi?.search` / `window.okashi?.wordStats` 命中 = 0（C3 前豁免）；
  4. `apps/desktop/src/main/handlers/**` 内 `better-sqlite3` import 命中 = 0（C4 前豁免）。
  - 豁免形态：脚本读文件内 `// arch-gate:allow-<id> <理由>` 行，命中即放行并打印警告（可见的债，不是静默放过）。

## Acceptance Criteria

- [ ] ADR-0038 状态为「已接受」，正文无悬空表述（`grep "待评审"` 无命中）。
- [ ] 根 `AGENTS.md` / `apps/desktop/AGENTS.md` 含上述条文；`docs/glossary.md` 两条注明清偿去向 + 两条新术语；`docs/adr/0011` 有「后续」段。
- [ ] `pnpm check:architecture` 可运行：**把一条豁免注释临时删除后脚本必须失败**（负向验证），恢复后通过。
- [ ] `pnpm typecheck` 与 `pnpm test` 仍全绿（本任务不碰源码与包）。
- [ ] 审计报告与 ADR 的链接在 AGENTS 中可达（相对路径正确）。

## Notes

- 本任务按 Trellis 判定为 **lightweight**：`prd.md` + `implement.md` 即可，无需 `design.md`。
- 门禁脚本必须**环境无关**（默认参数下用临时目录里的自造夹具通过），真实仓库路径只作为默认参数。
- 执行计划见 [implement.md](./implement.md)。