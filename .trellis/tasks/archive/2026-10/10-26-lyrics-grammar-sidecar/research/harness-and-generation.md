# Research: Harness and Generation

- Query: Can a Skill generate sidecars in an isolated subagent context?
- Scope: external + internal
- Date: 2026-10-26

## Findings

- OpenAI 文档：Skill 是渐进加载的指令，不是独立进程。
- Codex 子 Agent 是独立 agent thread，但继承父 sandbox，且官方未保证独立文件系统。
- 生成工作流可以要求主 Agent 委派，但正式产物不能静默降级为同上下文 inline 生成。
- 生成器属于应用外工作流；SakuraUta 不依赖模型、API Key 或子 Agent 工具。
- 现有 `lyrics-translator` 是单 Agent 工作流；其输出是一源行一译文行。

## Decision

生成器契约由外部 Skill 拥有；SakuraUta 只消费用户生成好的 JSON。生成器的设计细节放入 `grammar-sidecar-generator` 子任务。

## Caveats

- “独立上下文”只保证对话/指令层，不保证文件系统安全。
- 必须在生成器设计中用 staging、冻结和哈希校验保护翻译文件。
