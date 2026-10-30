# make-skills Markdown 格式规范

## Goal

在 `F:/make-skills` 建立轻量、可重复执行的 Markdown 格式规范：普通英文自然段落不再按固定字符宽度硬换行，
后续 Agent 统一使用 Prettier；不改变任何 Skill 的指令语义、工作流、YAML Frontmatter、代码块、表格或资源引用。

## Background

- 仓库当前有 36 个 Markdown 文件，没有根 `package.json`、Prettier 配置或 Markdown 格式化脚本。
- 现有 `.gitignore` 只忽略点开头目录，不会忽略计划新增的 `package.json`、`package-lock.json`、
  `prettier.config.cjs`、`AGENTS.md`、`CLAUDE.md`。
- 用户明确要求使用 npm、生成 `package-lock.json`，并执行 `npm run format:md` / `npm run check:md`。
- `lyrics-translator` 是既有 Skill，必须只做纯排版归一，不得重写指令内容。

## Requirements

- 新增 `prettier.config.cjs`，至少设置 `proseWrap: "never"`。
- 新增最小化 `package.json`，Prettier 作为 devDependency，并提供：
  - `format:md`: 格式化仓库全部 Markdown；
  - `check:md`: 非写入校验仓库全部 Markdown。
- 生成并提交 `package-lock.json`。
- 新增根 `AGENTS.md`：自然段落保持单一物理行，禁止固定 80/100/120 字符硬换行；Agent 修改 Markdown 后必须运行 Prettier。
- 新增根 `CLAUDE.md`：通过 `@AGENTS.md` 引用共享规范。
- 对仓库全部 Markdown 运行 Prettier，包括 README、SKILL.md、references。
- 不改 JSON、Python、LRC 等非 Markdown 文件；不改任何 Skill 的业务逻辑或功能设计。
- 不因 `.gitignore` 导致新增配置文件被忽略。

## Acceptance Criteria

- [ ] 配置文件、脚本和 lockfile 均已生成且未被忽略。
- [ ] `npm run format:md` 成功，二次运行无额外变更。
- [ ] `npm run check:md` 成功。
- [ ] 全仓 Markdown 普通自然段落保持单行，原有标题、列表、表格、引用、代码块和 Frontmatter 结构有效。
- [ ] `lyrics-translator` 仅发生 Prettier 排版变化，指令文本语义不变。
- [ ] Git diff 只包含规范建设与 Markdown 排版变化；没有非 Markdown 内容改写。
- [ ] 最终报告包含修改文件、格式化结果、检查结果和 `git check-ignore` 结果。

## Out of Scope

- 修改 Skill 的实际业务逻辑、流程或功能设计。
- 格式化 JSON、Python、LRC 或其他非 Markdown 文件。
- 引入 ESLint、Markdownlint、CI 或额外工具链。
- 调整 Skill 的发现方式、Frontmatter 字段或链接目标。
