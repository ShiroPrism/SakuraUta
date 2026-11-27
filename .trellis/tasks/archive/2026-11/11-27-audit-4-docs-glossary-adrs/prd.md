# 文档、术语表、Trellis 规范、ADR 与变更日志收口（Child 4 PRD）

> 所属父任务：`.trellis/tasks/11-27-repo-audit-cleanup`  
> 执行顺序：**第 4 批（收官批次，依赖 Child 1–3 全部落地后执行，确保文档与最终代码 100% 吻合）**  
> 状态：`planning`

## 1. 需求目标

1. **统一官方产品与开发口径**：修正 `PRODUCT.md` 与 `README.md` 对英语学习面的滞后限制（与 ADR-0063/0064 同步为 `ja + en` 完整学习面）；清除已退场 `dev:desktop:browser*`、`apps/desktop` `wanakana` 等失效指引；在 3 份包清单补全 `packages/music-import`。
2. **严守 `CONTEXT.md` vs `docs/glossary.md` 分工**：`CONTEXT.md` 剥离数据库列名与代码常量，回归纯领域术语；`docs/glossary.md` 删除 15+ 重复领域词条，仅保留架构/实现/协作术语并修正所有陈旧事实（Sidecar v3、`song_state` 列名、retired JMDict、preload 13 成员、`out/main/` 5 入口、`main/usecases/` 1 处、工程审计状态标记）。
3. **净化 `.trellis/spec/`**：剥离 `guides/` 中泄漏的上游 Trellis CLI 内部文档，补齐 `guides/index.md` 与 `doc-and-artifact-placement.md`；修正 `frontend/` 8 处失效路径、矛盾规范、已退场主题示例与旧 Sidecar/列表契约。
4. **补齐历史决策与变更日志**：为 14 份既有 ADR 追加修订/取代注记（只追加注记，不改历史正文，**不新建 ADR**）；为 3 份 2026-09 点状审计/方案文档加上结案横幅；补齐 `0.83.0` 之后遗漏的 `change-log/` 记录与本次治理的版本号更新（按 ADR-0047 仅改根 `package.json` 与 `apps/desktop/package.json`）。

## 2. 验收标准

1. `pnpm check:agents-budget` 与 `pnpm check:architecture` 全绿（特别注意 `AGENTS.md` 1500 token、`apps/desktop/AGENTS.md` 3000 token、`packages/AGENTS.md` 1000 token 预算限制）。
2. 全仓非归档文档对以下过时/失效符号零误引：`dev:desktop:browser`、`dev:server`、`pickVvmModelFile`、`getAppInfo`、`apps/desktop/src/types`、`cli_adapter.py`、`docs-site/beta`、`lrc_mtime_ms`、`audio_mtime_ms`、`lookupGlosses`。
3. `CONTEXT.md` 与 `docs/glossary.md` 无大段重复词条，`PRODUCT.md` / `README.md` / `CONTEXT.md` / ADR-0064 在英语学习面口径上完全一致。
4. `change-log/` 覆盖 `0.83.0` 之后未建档的提交（`48ab794`、`cb4d161`）及本治理批次收口，版本号与双 `package.json` 严格对齐。
