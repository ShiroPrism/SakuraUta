# 段落解析 sidecar 时间戳-only 重投影

## Goal

在 `@okashi/core` 实现 sidecar 时间戳-only 重投影：校验旧/新 LRC 投影只差时间，重算行 ID、
全部引用、块起止与 `lrcProjectionHash`，语义字段不动；main 在 LRC 保存后按严格前提写回
生产 sidecar，失败/不安全时保留旧 JSON 并返回 `stale`。

## Requirements

- R1 core 新增纯函数，输入 v2 `GrammarAnalysisV2` 与 before/after 两个
  `GrammarSourceProjection`，返回重投影结果或拒绝原因。
- R2 严格前提：analysis 对 before 投影为 `ready`；before/after 的 `songId`、`lineCount`、
  `sourceOrder`、NFC 文本、fingerprint 序列一致；只有 `timeMs` 变化。
- R3 重算：`lines[].timeMs` / 可选 `endTimeMs`、每个 `lineId`、`blocks[].lineIds`、
  所有 `sourceSegments[].lineId`、块起止（成员行最小/最大）、`source.lrcProjectionHash`。
- R4 语义字段一律不动：`blockId`、`phraseId`、`meaningUnitId`、occurrence ID、labels、
  notes、relations、grammarNotes、uncertainties、meaning parts、learner text、extensions。
- R5 拒绝条件：文本/顺序变化、引用断裂、块内时间倒序、`endTimeMs` 小于 `timeMs`、
  输入非 v2 或旧 hash 不匹配。
- R6 main 侧：只写与 LRC 同目录同 basename 的生产 JSON；拒绝符号链接、跨目录、超 2 MiB、
  非 UTF-8、非 v2；原子写；不改 `.grammar-work/source-projection.json`；不调用外部生成器。
- R7 失败语义：sidecar 缺失/stale/invalid → 跳过不写；重投影拒绝 → 跳过不写；
  写失败 → 返回 failed，旧 JSON 保持不变。调用方继续保存 LRC。

## Acceptance Criteria

- [ ] AC1 全局偏移后，sidecar 仍为 `ready`，所有行/块时间按 Δ 平移，语义字段逐字不变。
- [ ] AC2 行编辑后，受影响行 `lineId` 与全部引用重写，块起止按成员行重算。
- [ ] AC3 正文/顺序变化、块内时间倒序、旧 hash 不匹配均拒绝重投影且不写文件。
- [ ] AC4 sidecar 缺失/stale/invalid 时不被写入。
- [ ] AC5 写盘为原子替换；失败不留下半份 JSON。
- [ ] AC6 core 单测覆盖成功、拒绝、引用重写、语义字段不变；`pnpm --filter @okashi/core test`
      与 `pnpm check:lyrics-grammar` 通过。

## Notes

- 依赖 LRC 子任务提供 before/after LRC 文本与编辑后的投影；本子任务不实现 LRC 写回。
- 契约见 `.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md` 的
  “Timeline-only retiming exception”。
