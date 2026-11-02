# Implement — 工程级 Agent 开发流程优化

> 顺序不可颠倒：**先逐字迁出 references，再改写 AGENTS**。反过来会丢文本且无法自动核对。
> 每个 Stage 结束跑该 Stage 的验证；红灯停下修，不进入下一 Stage。
> 全程不改业务代码；文档与门禁是唯一改动面。

## Stage 0 — 基线与快照

- [ ] `git status` 确认工作树干净；`python ./.trellis/scripts/task.py current` 指向本任务（未激活则用显式任务路径）。
- [ ] 快照原始三份 AGENTS.md 到任务 `research/snapshots/`（`git show HEAD:AGENTS.md` 等），作为信息核对基线。
- [ ] 运行一次体积基线（临时 Node 脚本或 `node -e`），把输出写入 `research/token-report.md` 的「Before」表。
- [ ] 读 `tests/check-architecture.mjs` 的 `GATES` 结构与 `tests/check-app-shell.mjs`（门禁写法参考）。
- [ ] 读 `apps/desktop/AGENTS.md:66-101`、`packages/AGENTS.md:60-75` 原文，确认逐行区间与 `research/agents-inventory.md` 一致。

**Gate 0**：快照存在；Before 数字与盘点表一致（差异需解释）。

## Stage 1 — 逐字迁出 references + skill 骨架

文件（新建）：
- `.agents/skills/project-verify/SKILL.md`
- `.agents/skills/project-verify/references/*.md`（12 份，见 `design.md` §4.4）

步骤：
- [ ] 写一次性提取脚本（放 `scripts/`，验后删除），按 `design.md` §4.4 的行区间从**快照**切出每份 reference；每份顶部加来源行。
- [ ] 写入 `SKILL.md`：frontmatter、触发条件、diff 流程、路径映射表、静态门禁矩阵、证据标准、子 agent 派遣模板、维护规则。
- [ ] 写 `references/ui-components.md`（新内容，非迁移）：键盘 / 焦点 / ARIA / 原语复用 / 图标检查项。
- [ ] 检查 `SKILL.md` 行数 <500、references 一层深、无跨文件深引用。
- [ ] 运行存在性检查：原文每条验证 bullet 的规范化文本必须出现在 references 中。

验证：
```bash
wc -l .agents/skills/project-verify/SKILL.md
find .agents/skills/project-verify/references -type f | sort
node scripts/<presence-check>.mjs   # 一次性脚本
```

**Gate 1**：所有 desktop 验证 bullet 与 packages 验证 bullet 均能在 references 中找到；`SKILL.md` <500 行。

## Stage 2 — `apps/desktop/AGENTS.md` 瘦身

文件：
- `apps/desktop/AGENTS.md`

步骤：
- [ ] 「验证重点」整节替换为 `design.md` §4.2 的路由段（通用冒烟 + 按域路由 + 三条不可忘记）。
- [ ] 产品名块缩为一行指向根 AGENTS；「与 Trellis Spec 的分工」并入「目标与边界」。
- [ ] 目录结构、main 子模块约束、本地约定按 `design.md` 压缩；UI 规则改为一行 + 契约链接（契约文件在 Stage 5 建，先写链接占位并确保 Stage 5 补齐）。
- [ ] 删除「文档索引 / 文档维护」，由根文件承担。
- [ ] 更新 `SKILL.md` 的来源行注释（指向原文快照，不指向已改文件）。

验证：
```bash
pnpm check:agents-budget   # Stage 7 前先手动跑临时脚本
node scripts/<presence-check>.mjs
```

**Gate 2**：文件估算 ≤3,000 token；所有移走条目在 reference 中逐字可查；无断链。

## Stage 3 — `packages/AGENTS.md` 瘦身

文件：
- `packages/AGENTS.md`

步骤：
- [ ] 「验证重点」13 条迁出到 `references/packages.md` 后，本节只留 `typecheck` / `test` / CLI 冒烟底线 + 路由。
- [ ] 包职责每包压到 1–2 行；`core` 入口分层、`pos-taxonomy` 双谓词、`search` 错误模型等硬规则保留。
- [ ] 变更要求删除与根文件重复的通用项；包级特有规则保留。
- [ ] 文档索引 / 文档维护压缩为两行。

验证：
```bash
pnpm check:agents-budget
node scripts/<presence-check>.mjs
```

**Gate 3**：≤1,000 token；13 条验证项逐字在 `references/packages.md`；硬规则未弱化。

## Stage 4 — 根 `AGENTS.md` 瘦身 + 文档放置 guide

文件：
- 新建 `.trellis/spec/guides/doc-and-artifact-placement.md`
- `AGENTS.md`

步骤：
- [ ] 先把「文档维护」的举例 / 事故 / 理由迁到新 guide（逐字），guide 顶部声明「本文是根 AGENTS 文档维护纪律的详细说明」。
- [ ] 压缩根文件各章节（按 `design.md` §4.1 表）；「改动入口」18 行合并为 8 组。
- [ ] 「验证要求」保留通用底线 + `project-verify` 路由 + 打包态索引回归提醒；模块级细节已由 skill 承担。
- [ ] 「文档索引」增加 skill、`doc-and-artifact-placement.md`、ADR-0053（ADR 在 Stage 8 建，先占位可接受，但 Gate 前必须落地）。
- [ ] 核对文档维护纪律与重构后的结构自洽。

验证：
```bash
pnpm check:agents-budget
node scripts/<presence-check>.mjs
```

**Gate 4**：根文件 ≤1,500 token；文档维护规则语义完整；guide 可被根文件一跳到达。

## Stage 5 — UI 契约 + 门禁 + 相邻指令面

文件：
- 新建 `.trellis/spec/frontend/ui-component-contract.md`
- `.trellis/spec/frontend/index.md`
- `tests/check-architecture.mjs`
- `apps/desktop/AGENTS.md`（本地约定补链接）
- 删除 `.github/instructions/desktop-renderer.instructions.md` 与 `.github/instructions/search-core.instructions.md`
- `DESIGN.md`（仅加一行互链）

步骤：
- [ ] 写 UI 契约（`design.md` §4.5 六块内容）。
- [ ] `frontend/index.md`：Guidelines Index 登记契约；Pre-Development Checklist 的「验证重点」引用改为 skill references；Key Invariants 加一条原语复用。
- [ ] `tests/check-architecture.mjs` 增加 `ui-stack-single` gate：扫描各 `package.json` 的禁用 UI 库与图标库；失败信息指向契约。
- [ ] 用临时夹具验证 gate 的检测逻辑（临时目录 package.json，验后删除）。
- [ ] `git rm` 两个 `.github/instructions/*.md`；确认 live 文档不再引用它们。
- [ ] `DESIGN.md:143` 附近加一行「组件复用契约见 `.trellis/spec/frontend/ui-component-contract.md`」。

验证：
```bash
pnpm check:architecture
grep -rn "验证重点" --include=*.md .   # 逐条确认无断链
```

**Gate 5**：`check:architecture` 绿；故意注入禁用依赖的临时夹具被 gate 拒绝；两个 instructions 文件已删除；无断链。

## Stage 6 — skill 入库与 spec 引用收口

文件：
- `.gitignore`
- `.trellis/spec/frontend/index.md`（若 Stage 5 未完成）
- 其他含失效指针的文档

步骤：
- [ ] 在 `.gitignore` 末尾追加 `design.md` §4.7 的链式例外。
- [ ] 运行三条验证：本 skill 不被忽略、其他 skill 仍被忽略、`git status` 只带出 `project-verify/**`。
- [ ] `grep -rn "AGENTS.md.*验证重点\|验证重点.*AGENTS.md" --include=*.md`，修正全部失效引用。

验证：
```bash
git check-ignore -v .agents/skills/project-verify/SKILL.md
git check-ignore -v .agents/skills/trellis-check/SKILL.md
git status --porcelain .agents
```

**Gate 6**：三条 git 命令输出符合预期；无断链。

## Stage 7 — 预算门禁 + 迁移审计

文件：
- 新建 `tests/check-agents-budget.mjs`
- `package.json`（新增 `check:agents-budget`）
- `research/token-report.md`
- `research/content-migration-map.md`

步骤：
- [ ] 写预算门禁：固定估算口径、逐文件与逐章节输出、预算 1500 / 3000 / 1000、超限退出 1 并提示迁移。
- [ ] 运行门禁，确认三份文件达标；把 After 表写入 `research/token-report.md`。
- [ ] 生成迁移映射表：原文位置 → 新位置 → 处置（逐字 / 压缩 / 删除理由）；压缩项必须写明语义去向。
- [ ] 运行存在性检查并保存结果；未命中项逐条人工确认。
- [ ] 删除一次性提取 / 核对脚本（`scripts/` 内不保留）。

验证：
```bash
pnpm check:agents-budget
node --test "tests/check-agents-budget.mjs"   # 若脚本内含自测
```

**Gate 7**：预算全绿；映射表无「未处置」条目；一次性脚本已删除。

## Stage 8 — 独立子 agent 回放 + 文档收尾

步骤：
- [ ] 选一个近期小改动（建议 `91bd767` 歌词原文/译文顺序修复，或 `2a0bda5` 输入框清空按钮）作为回放 diff。
- [ ] 回放中若发现门禁空转（exit 0 但零项目执行），先修根命令并补「空转守卫」到 skill，再重跑。
- [ ] 用 `design.md` §6 模板派遣独立 check 子 agent：附 skill 路径、改动文件、允许范围；要求证据表。
- [ ] 子 agent 至少跑：`pnpm check:architecture`、`pnpm check:agents-budget`、`pnpm --filter @okashi/desktop build`（若涉及 renderer）与对应 reference 的静态检查；需要运行态但无 dev 实例的项标 `BLOCKED` 并写精确步骤。
- [ ] 写 `docs/adr/0053-agent-context-layering.md`，根 AGENTS 文档索引补链接。
- [ ] 写 `change-log/<next-patch>.md`（前后 token、改动清单、验证结果、已知边界）。
- [ ] root + `apps/desktop/package.json` patch 版本 bump。
- [ ] 全量门禁：

```bash
pnpm check:architecture
pnpm check:agents-budget
pnpm typecheck
pnpm --filter @okashi/desktop build
```

- [ ] `git diff --stat` 审查：只允许文档 / skill / tests / .gitignore / package.json（脚本与版本）；不得出现业务源码改动。
- [ ] Trellis Phase 3：更新 spec（如需要）、写 journal、归档任务、提交（提交前经用户确认）。

**Gate 8**：子 agent 报告含命令输出证据；全量门禁绿；diff 白名单通过；ADR / change-log / 版本齐备。

## 回滚点

| 出问题的位置 | 回滚方式 |
| --- | --- |
| references 迁移 | 从 `research/snapshots/` 恢复，重跑 Stage 1 |
| desktop / packages / root 改写 | `git checkout -- <file>` 单文件回退；references 保留 |
| UI gate | 删除 `tests/check-architecture.mjs` 的新增 gate 块 |
| budget gate | 删除 `tests/check-agents-budget.mjs` 与 package.json 入口 |
| .gitignore | 删除追加块，`git check-ignore` 复核 |
| skill 入库 | `git rm -r --cached .agents/skills/project-verify`（保留工作区文件） |
