# 歌词语法 Sidecar v2 App 契约与 v1 拒绝

## Goal

在 SakuraUta `@okashi/core` 与 Electron main 中只接受 Sidecar v2，完整校验 repetition group、
meaning-unit composition、phrase/unit occurrence、多 block scope 与 override，并对 v1 返回明确的重新生成状态。

## Dependencies

- 父任务：`.trellis/tasks/10-30-lyrics-grammar-repetition-reuse`
- 前置：`.trellis/tasks/10-30-grammar-sidecar-v2-generator`
- 前置实现：`F:/make-skills` 分支 `codex/lyrics-grammar-sidecar-v2`，rename-only `883df79`，
  v2 实现 `21e8bca`。
- 必须使用前置子任务已提交的 v2 schema、fixtures 与 golden vectors；不得自行发明另一套字段。
- 本子任务完成后，renderer 子任务才可开始。

## Requirements

- 删除 v1 公共 accept path；core 暴露 `GrammarAnalysisV2` 与 `validateGrammarAnalysisV2`。
- main 解析 JSON 后先检查版本：v1 返回 `invalid/unsupported-schema-version`，不进入 v2 Schema 校验。
- 校验 repetition equality、span 映射、meaning coverage、共享 occurrence 完整继承、override 结构和 note scope。
- 保持 HTTP endpoint、五态语义、4 MiB/2 MiB 上限、symlink/escape 防护、projection hash 与唯一当前行映射不变。
- 无效/旧版 Sidecar 继续非阻断歌词、译文和播放。
- 允许对 `renderer/utils/grammarPanel.ts` 做仅为编译与既有行为保持的 v2 机械适配；共享提示与组件布局留给 renderer 子任务。

## Acceptance Criteria

- [ ] v2 fixture ready；v1 fixture 返回 `unsupported-schema-version` 和明确中文诊断。
- [ ] 重复组不相等、缺 occurrence、span 偏移、meaning 未覆盖 block、悬空 scope、重复 ID 均 invalid。
- [ ] 共享 phrase/note/relation 只需一份 canonical 数据，occurrence 可覆盖两个 block。
- [ ] phrase/meaning-unit override 仅在显式 reason 下有效，渲染前可按 occurrence 解析。
- [ ] 既有五态、缓存失效、翻译-only 修改保持 ready、源文本/时间变化 stale 的行为不回归。
- [ ] `pnpm check:lyrics-grammar`、core tests、typecheck、architecture 通过。

## Out of Scope

- Renderer component/layout changes and block-level shared cue.
- 生成器实现。
- v1 migration/dual-read.
- 数据库 schema 变更。
