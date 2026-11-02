# 外部调研：Agent 指令文件与验证工作流最佳实践

> 调研时间：2026-11-02。来源以官方文档为主，社区实践单独标注。可执行结论已进入 `prd.md` 与后续 `design.md`。

## 官方厂商指导

### 常驻上下文的大小与内容

- Claude Code 官方：`CLAUDE.md` 控制在 **200 行以内**；更长的文件消耗上下文并降低遵循度。https://code.claude.com/docs/en/memory
- Anthropic 最佳实践：每一行都在**每次任务**中消耗注意力；膨胀的指令文件会让模型忽略真正的指令，且「某行被跳过时加粗强调也没用」。https://code.claude.com/docs/en/best-practices
- Anthropic 明确建议：不要把架构、文件布局、约定、测试框架说明写进常驻文件——agent 自己能读；**程序性内容放 skill**，路径相关规则放带 `paths:` 过滤的规则文件（`.claude/rules/`）。https://code.claude.com/docs/en/memory
- OpenAI Codex：指令发现上限为**合并 32 KiB**（`project_doc_max_bytes`），每目录一个文件，root→CWD 拼接，`AGENTS.override.md` 覆盖同级文件。https://learn.chatgpt.com/docs/agent-configuration/agents-md
- GitHub Copilot：仓库指令「不超过 2 页」且「不得针对具体任务」。https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions
- Cursor：规则文件「500 行以内」，鼓励拆成可组合的多份。https://cursor.com/docs/context/rules
- AGENTS.md 规范：支持嵌套、就近者优先；OpenAI 仓库曾带 88 份嵌套文件——嵌套是被认可的扩展机制。https://agents.md

### 渐进式披露（Progressive Disclosure）

- 三级加载：metadata（~100 token，常驻）→ 触发时加载 SKILL.md 主体 → 需要时加载 `references/`、`scripts/`、`assets/`；「打包进 skill 的上下文实际上是无限的」。https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills
- 运行时成本对比：CLAUDE.md 每次请求全量加载；skill 未使用时成本极低；subagent 隔离；hooks 零成本。https://code.claude.com/docs/en/features-overview
- Codex：初始 skill 列表上限为**上下文的 2% 或 8,000 字符**，超出时优先缩短描述。https://learn.chatgpt.com/docs/build-skills

### 验证 / QA skill 的结构

- `SKILL.md`：<500 行、<5000 token 推荐；`name` ≤64 字符 kebab-case；`description` 1–1024 字符，写清「做什么 + 何时用」；references **一层深**；>100 行的文件加目录。https://agentskills.io/specification
- description 决定触发：第三人称，前置核心用例与触发词，因为描述会被截断（Claude Code 在 1,536 字符处截断）。https://learn.chatgpt.com/docs/build-skills · https://code.claude.com/docs/en/skills
- 按「脆弱度」匹配自由度：判断类任务用叙述式；首选模式用参数化脚本；迁移类顺序敏感操作给无参数精确脚本。https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
- 清单适合有序工作流：给可勾选副本，并建立「运行校验器 → 修复 → 重复直到通过」的反馈环。同上

### 用子 agent 做验证

- 用 subagent 做独立评审与工具限制——「只有 Read, Grep, Glob 的评审者」；新评审者有效恰因为它没看过你的推理。https://code.claude.com/docs/en/best-practices
- 要求证据：「命令及其输出，或截图。『所有测试通过』本身证明力很弱」。同上
- skill 可声明 `context: fork`，在隔离子 agent 中运行。https://code.claude.com/docs/en/skills
- Harness 模式：机器可读的功能清单（`passes: false`），agent 只能翻转不能改测试；会话开始跑冒烟测试；翻转前强制自验。https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents

### 防漂移与反模式

- 上下文文件是「上下文，不是强制」——硬不变量应落到 hooks 或 `permissions.deny`。https://code.claude.com/docs/en/memory
- `/doctor prompt-audit` 可标记过期行、失效文件引用与矛盾。同上
- 不要用 `@imports` 假装缩小上下文——被导入文件仍然花 token。同上
- 官方反模式清单：解释模型已知的内容、时效性内容、术语不一致、深层引用嵌套、给很多选项而非「一个默认 + 逃生口」、模糊描述（如「帮助处理文档」）。https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
- 上下文工程：硬编码 if-else 提示、堆砌边缘情况清单、一次性加载全部而非按需引用，都是反模式。https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents

## 社区实践

- HumanLayer：根文件控制在 ~60 行（绝对上限 300）；手工维护，不要 `/init`；用 `file:line` 指向文档（复制摘录会过期）；风格规则交给 linter。https://www.humanlayer.dev/blog/writing-a-good-claude-md
- 同一篇：前沿模型能稳定遵循约 150–200 条指令，退化是**均匀**的——不是只忽略末尾，而是整体开始忽略。
- 验证偏差可量化：脚本化检查 vs LLM 自报，在指令遵循评测（IFEval）上相差约 15–20 分；因此应先脚本断言，再由独立 grader agent 判断。https://aicoding.juejin.cn/post/7661324464743268395
- 没有外部验证器的自我纠错可能**降低**准确率（Huang et al., *LLMs Cannot Self-Correct Reasoning Yet*），验证必须建立在执行输出上。https://blog.csdn.net/weixin_43817941/article/details/162046915
- 社区 harness 设计：理解与判断留在 prompt / skill，顺序、重试、停止规则放进代码或 hooks——skill 本身「不保证顺序、重试或恢复」。https://blog.csdn.net/yingaogui/article/details/169654324

## 对本项目的直接推论

1. 常驻 AGENTS.md 只保留：不可推导的事实、不变量、命令、路由表。
2. 验证清单进单一 skill：`description` 写明触发场景（改完桌面端代码 / merge 前 / 按模块回归），主体 <500 行，`references/` 按域一层深。
3. 验证由独立子 agent 执行，回报必须带命令 + 输出 / 实测数值 / 截图。
4. 真正不可协商的规则用门禁（`check:architecture` 家族）而不是散文；本仓库的 `tests/check-architecture.mjs` 正是官方推荐的形状。
5. 「某条规则消失」属于文档漂移：修复方式是「契约文档 + 门禁 + 验证 skill 检查项」三处锚定，而不是只写回 AGENTS.md。
