# C0 执行计划

对应需求见 [prd.md](./prd.md)。

## 步骤

| 步 | 动作 | 落点 | 验证 |
|---|---|---|---|
| 0.1 | 新建边界门禁脚本：扫描根（默认仓库根，可参数覆盖）→ 四项断言 + `// arch-gate:allow-<id>` 豁免机制 | `tests/check-architecture.mjs` | 在夹具目录上跑通（通过 + 故意违规失败 两种） |
| 0.2 | 根 `package.json` 增入口 `"check:architecture": "node --test \"tests/check-architecture.mjs\""` | `package.json` | `pnpm check:architecture` 退出码 0 |
| 0.3 | 给现状中的合法例外加豁免注释（若门禁在 C1–C4 落地前就要跑通，需在当前违规点标注，例：`libraryIndexer.ts` 的 spawn、`apiServer.ts`/`mediaHandlers.ts`/`songLibraryService.ts` 的 `new Database`、renderer 的两处 `window.okashi?.search`；每条注明「由 C1/C2/C3/C4 收敛」） | 相应文件 | 门禁通过且打印出豁免清单（可见债） |
| 0.4 | ADR-0038 评审并定稿（状态改「已接受」；若评审有修订则同步正文） | `docs/adr/0038-architecture-convergence.md` | `grep "待评审"` = 0 |
| 0.5 | 根 AGENTS 增四条硬约束 + 两条验证要求（并修订「改索引后提醒 rebuild」的适用条件） | `AGENTS.md` | 人读：与 ADR-0038 决策 1–6 一一对应 |
| 0.6 | apps/desktop AGENTS 重写目录结构段 + 依赖顺序 + handler 禁令 | `apps/desktop/AGENTS.md` | 同上 |
| 0.7 | `docs/glossary.md`：两条债务标注清偿去向 + 新增「索引任务句柄」「用例层」 | `docs/glossary.md` | 词条可被后续任务引用 |
| 0.8 | `docs/adr/0011` 追加「后续（2026-09-29）」段（保留原文） | `docs/adr/0011-engineering-audit-baseline.md` | — |

## 执行顺序说明

- 0.1→0.2 独立成立；0.3 是**为了让门禁立刻可跑**的必要妥协 —— 若不想提前在被改文件里撒注释，可先只启用 3 项断言、把 C1–C4 涉及的项留到各自批次启用。**推荐先启用全部四项 + 豁免注释**，理由是「可见的债」优于「暂时关闭的检查」。
- 0.4 依赖评审（人工）；0.5–0.8 可与 0.3 并行。

## 门禁脚本要点（实现约束）

1. 只做**文本级** grep 断言（不解析 AST）—— 与仓库既有 `tests/*.mjs` 检查脚本同风格，避免引入解析依赖。
2. 断言失败信息必须给出 `文件:行 + 命中片段 + 期望`，否则后人只会看到「退出码 1」。
3. 豁免正则：`// arch-gate:allow-<gateId>\s*(.*)`；命中豁免时输出 `WARN allow[<gateId>] <file>:<line> <reason>`，reason 为空视为失败（强制写理由）。
4. 扫描范围排除 `node_modules`、`dist`、`out`、`.deploy-app`。
5. 通过时打印四项断言各自的命中计数（0 或豁免数），便于 C1–C4 完成时对比收网进度。

## 明确不做

- 不改任何业务代码（豁免注释除外，且注释只增不改语义）。
- 不引入 ESLint 自定义规则（本批次保持与既有检查脚本同形态；若后续需要更硬的约束再单开）。
- 不动 `.trellis/spec/*`（spec 更新由 C1/C2 实施时按 `trellis-update-spec` 流程补）。

## 门禁

```
pnpm check:architecture        # 新增
pnpm typecheck
pnpm test
```