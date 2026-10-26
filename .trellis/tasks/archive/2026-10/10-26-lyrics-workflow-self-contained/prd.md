# 歌词语法 Skill：收敛为自包含主 Skill

## Goal

把歌词语法工作流收敛为三个可独立复制的目录：主 Skill、原
`lyrics-translator`、自包含的 `lyrics-grammar-sidecar`。主 Agent 委派翻译
子 Agent直接加载原翻译 Skill，再委派语法子 Agent加载语法 Skill。删除多余的
翻译封装 Skill、阶段状态脚本与重复参考文档。

## Requirements

- 删除 `skills/lyrics-translation-handoff`；翻译子 Agent直接读取原
  `skills/lyrics-translator/SKILL.md`，不再多加载一层 Skill。
- 删除 `skills/lyrics-grammar-analysis`；语法子 Agent直接读取
  `skills/lyrics-grammar-sidecar/SKILL.md` 与草稿契约。
- `lyrics-grammar-sidecar` 必须自包含：Schema、脚本、契约、夹具都在该
  Skill 目录内；不得依赖仓库根 `schema/` 或任何开发机绝对路径。
- 主 Skill 只负责编排、输入检查、真实子会话证明、冻结、最终调用
  deterministic finalizer；不得自己翻译或生成语义草稿。
- 没有真实 subagent/独立 CLI 会话时明确拒绝；不得同上下文伪造。
- 原 `lyrics-translator` 保持字节级不变。
- 删除只为状态机存在的主 Skill 脚本与参考文档；保留原生成器的
  deterministic 脚本和测试。

## Acceptance Criteria

- [ ] `skills` 下只剩主 Skill、`lyrics-translator`、`lyrics-grammar-sidecar`
      三个相关目录。
- [ ] 把这三个目录复制到临时目录后，语法 Skill 的 selftest 和 Schema
      定位仍通过，不依赖原仓库根。
- [ ] 主 Skill 明确：翻译子 Agent直接使用原 `lyrics-translator`；语法子
      Agent使用 `lyrics-grammar-sidecar`。
- [ ] 主 Skill 不再引用 `lyrics-translation-handoff`、
      `lyrics-grammar-analysis`、`workflow-status.json` 或已删除脚本。
- [ ] Schema 唯一一份位于语法 Skill 内部；仓库根不再保留第二份。
- [ ] `lyrics-translator` diff 为空；生成器 selftest 全绿。
- [ ] 从复制后的临时目录运行 `selftest.py`，不出现 `F:\Music\translate`
      或其他绝对路径错误。

## Implementation Record

- `make-skills` commit `28dcac6`:
  `refactor(skills): make lyrics workflow self-contained`.
- The final tree has only three related Skill directories:
  `sakurauta-lyrics-workflow`, `lyrics-translator`,
  `lyrics-grammar-sidecar`.
- The schema moved from repository `schema/` to
  `skills/lyrics-grammar-sidecar/schema/v1/`.
- A three-directory copy in a fresh temporary workspace passed the 29-test
  sidecar selftest, proving no repository-root schema dependency.

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- For complex tasks, add `design.md` for technical design and `implement.md` for execution planning before `task.py start`.
