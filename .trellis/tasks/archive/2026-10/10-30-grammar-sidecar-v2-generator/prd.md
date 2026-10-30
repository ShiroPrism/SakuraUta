# 歌词语法 Sidecar v2 生成器与语义审计

## Goal

在 `F:/make-skills` 交付 v2-only 歌词语法 Sidecar 生成链路：确定性重复片段发现、
canonical entity/occurrence 模型、基于冻结译文的语义单元、独立语义审计、哈希绑定隔离证明与原子
finalizer。

## Dependencies

- 父任务：`.trellis/tasks/10-30-lyrics-grammar-repetition-reuse`
- 无前置实现子任务。
- 必须先完成本子任务的 Schema/golden 输出，App contract 子任务才可开始。

## Requirements

- Schema v2 只接受 canonical phrase/meaning unit + occurrence + repetition group 模型。
- 重复候选由确定性工具发现；至少 8 个 Unicode code point，NFC 后精确匹配，忽略换行边界但保留内部空白。
- `meaning` 由有序 meaning-unit occurrence parts 合成；共享正文不得为每个 occurrence 复制漂移。
- 语法生成子 Agent 与语义审计子 Agent 必须是不同 transcript；两者都绑定实际 artifact hash。
- finalizer 必须同时通过确定性校验、重复候选完整覆盖、语义审计 pass、隔离哈希链和 v1 拒绝。
- `lyrics-translator` 保持字节级不变。

## Acceptance Criteria

- [ ] Schema v2、candidate freeze、audit report/proof 和 finalizer 脚本均有自测。
- [ ] `ときめきエモーション` 形状夹具证明前 8 句复用、尾部单独分析、共享 phrase/note/relation 不缺失。
- [ ] 跨行但原文连续的相同片段可匹配；内部空白变化、仅相似片段和不足 8 code point 的片段不匹配。
- [ ] 缺少共享 occurrence、错误 span 映射、审计 fail、草案/候选/报告 hash 漂移、同 Agent 自审均 fail closed。
- [ ] v1 Schema、v1 isolation proof 和旧 production JSON 均被拒绝并要求重新生成。
- [ ] `python skills/lyrics-grammar-sidecar/scripts/selftest.py` 通过。
- [ ] `git diff --exit-code -- skills/lyrics-translator` 通过。
- [ ] README、主 workflow、grammar Skill 和 draft contract 不再声称 v1 兼容，也不再要求父 Agent 自审语义。

## Out of Scope

- SakuraUta core/main/renderer 代码。
- v1 双读或迁移工具。
- 模糊/相似语义匹配。
- 让桌面端自动生成或修复 Sidecar。
