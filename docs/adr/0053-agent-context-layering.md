# ADR-0053: Agent 上下文分层——AGENTS 硬约束 + 项目验证 skill

- 状态：已接受（2026-11-02）

## 背景

- 三份 `AGENTS.md` 合计约 14,105 token（估算口径：CJK ×1.0 + ASCII 单词 ×1.3），其中 `apps/desktop/AGENTS.md` 的「验证重点」独占 6,796 token（占三份合计 48.2%），每次会话无条件加载。
- Anthropic / Claude Code 官方建议：常驻记忆控制在 200 行以内；程序性内容放 skill、硬不变量放门禁；膨胀的指令文件会稀释注意力并降低遵循度。社区实践进一步建议根文件控制在 60 行量级、风格规则交给 linter。
- 本仓已有 `.trellis/spec/*`（契约）与 `.agents/skills/*`（按需加载）两套成熟机制，但验证清单一直留在 AGENTS。
- 用户报告「优先复用 reka-ui 组件」规则在某版本消失。考古结论：该措辞从未在 AGENTS / spec 存在过；现存的是 `apps/desktop/AGENTS.md` 的 shadcn-vue 规则（2026-08-28 起）。真正消失的是 `DESIGN.md §7 组件规范`，被 `03a0697`（2026-10-28，impeccable schema 迁移）刻意重写删除。
- `.agents/` 被 `.gitignore` 忽略；新 skill 若直接放入不会进入版本历史。

## 决策

1. **四层内容架构**：
   - 常驻：三份 `AGENTS.md` —— 只放不可推导的硬约束、命令与一行路由；
   - 程序：`.agents/skills/project-verify/` —— 验证协议与按域 references，按需加载；
   - 契约：`.trellis/spec/**` —— 组件 / composable / 目录 / UI 原语 / 歌词 sidecar 等详细规则；
   - 背景：`docs/adr/**`、`change-log/**`、任务 `research/**` —— 权衡、事故、调研与历史。
2. **单一验证 skill + references**：`project-verify` 的 `SKILL.md` 只写通用协议（diff → 域映射 → 门禁 → 实机检查 → 证据报告 → 子 agent 派遣契约）；模块清单放 `references/`，一层深。禁止把清单复制回 AGENTS。
3. **skill 入库**：`.gitignore` 加窄例外，只跟踪 `.agents/skills/project-verify/**`；其余上游 skill 继续忽略。该 skill 是本地自研，不写入 `skills-lock.json`；升级 skill 安装器后需复核是否被清理。
4. **UI 规则补强而非恢复**：把现有 shadcn-vue 规则升级为 `.trellis/spec/frontend/ui-component-contract.md`（`components/ui/*` = shadcn-vue → reka-ui 封装；先复用 / 扩展变体，原语未覆盖才自建），并新增 `ui-stack-single` 门禁（UI 库 / 图标库唯一性）。不恢复已废弃的 `DESIGN.md §7`。
5. **体积预算门禁**：新增 `tests/check-agents-budget.mjs` 与 `pnpm check:agents-budget`，预算 1,500 / 3,000 / 1,000 token；超限提示把明细移入 skill / spec，而不是删硬约束。
6. **相邻指令面收口**：删除 tracked 的 `.github/instructions/desktop-renderer.instructions.md` 与 `search-core.instructions.md`——它们与 AGENTS / skill 重复，维护两份真相的成本高于路径级 `applyTo` 的收益。规则由根 / 桌面 AGENTS + `project-verify` 承担；`.trellis/spec/frontend/index.md` 的「验证重点」引用改为 skill references。
7. **Trellis 保持通用**：不改 `.trellis/workflow.md`、脚本与模板；验证 skill 属项目层，由 AGENTS 与任务 `implement.md` 引用。

## 后果

### 正面

- 三份 AGENTS 合计 14,105 → 4,000 token（−71.6%）；桌面端 8,424 → 1,515（−82.0%）。
- 模块级验证改为按需加载，且可由独立子 agent 执行；证据标准（命令 + 输出 / DOM 实测 / PID / 截图）写死在 skill 中。
- 硬约束仍常驻；验证细节不再挤占每次会话的注意力。
- UI 规则从一句模糊偏好变成契约 + 可判定门禁 + 验证检查项三处锚定，降低再次无声丢失的概率。
- 预算门禁把「文档膨胀」从一次性清理变成可回归检测。

### 负面 / 需要接受

- 根 `AGENTS.md` 只剩约 8 token 余量：未来新增常驻内容必须先替换或迁移，不能直接追加。
- skill 的 references 成为新的维护面；改模块验证要求时需同步 reference + change-log。
- 实机检查仍依赖 dev / 打包实例；无环境时验证报告只能标 `BLOCKED`，不能标 `PASS`。
- 删除两个 Copilot instruction 文件后，renderer / packages 不再享受路径级 `applyTo` 自动匹配；规则仍可从根 AGENTS 与 `project-verify` 读取。这是为消除第二真相明确接受的取舍。
- `.gitignore` 的链式例外需要保持顺序；新增其他项目级 skill 时要显式放行。
- skill 安装器（`skills-lock.json` 生态）可能不认识本地自研 skill；升级后需人工复核。

### 回滚

- 文档与 skill 均为纯文本：按文件回退即可，无运行时影响。
- 新增门禁可单独回退：`tests/check-architecture.mjs` 的 `ui-stack-single` 块、`tests/check-agents-budget.mjs` 与 `package.json` 入口。
- `.gitignore` 删除追加块即可恢复原忽略行为；已跟踪的 skill 用 `git rm -r --cached` 移出版本库。

## 备选方案

- **按模块嵌套 AGENTS.md**：在该目录下工作时仍全量加载，且要新增数十份文件；不解决根级体积问题。
- **每域一个 skill**：触发词互相竞争、发现成本高；单 skill + references 符合三级披露。
- **只放 `.trellis/spec/`**：spec 是查阅型契约，没有执行协议、证据标准与子 agent 派遣语义。
- **跟踪整个 `.agents/`**：约 22.9 MB（含 impeccable 二进制）进仓库，噪声过大。
- **恢复 `DESIGN.md §7`**：该节被刻意迁移重写，恢复会与现行 impeccable schema 冲突。
- **改 Trellis workflow 强制验证**：升级冲突，项目知识与框架职责应分离。

## 参考

- `.trellis/tasks/11-02-agent-workflow-optimization/`（PRD / design / implement / research）
- `.agents/skills/project-verify/SKILL.md`
- `.trellis/spec/frontend/ui-component-contract.md`
- `.trellis/spec/guides/doc-and-artifact-placement.md`
- `tests/check-architecture.mjs`（`ui-stack-single`）
- `tests/check-agents-budget.mjs`
- 外部调研摘要：`research/external-practices.md`（Claude Code memory / Anthropic Agent Skills / OpenAI Codex AGENTS.md / agents.md / HumanLayer）
- 考古结论：`research/reka-ui-archaeology.md`
