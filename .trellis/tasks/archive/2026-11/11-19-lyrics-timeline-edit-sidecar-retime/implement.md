# 实施计划：sidecar 时间戳-only 重投影

> 完成（2026-11-19）：core 重投影、main sidecar 写入、原子写与临时夹具回归均已落地。

## 步骤

- [x] 读 `packages/core/src/lyrics-grammar.ts` 的 projection / lineId / block 校验实现，
      复用 `grammarLineId`、`buildLrcTextProjection` 与现有 schema 校验。
- [x] 在 `packages/core/src/lyrics-grammar.ts` 增加 `GrammarRetimeResult` 与
      `retimeGrammarAnalysisForTimelineEdit`；从 `packages/core/src/index.ts` 导出。
- [x] 在 `packages/core/tests/lyrics-grammar-contract.test.ts` 增加成功/拒绝用例。
- [x] 重构 `apps/desktop/src/main/services/grammarSidecar.ts`：
      抽出文档读取/校验；增加 `retimeGrammarSidecarForTimelineEdit` 与原子写。
- [x] 在 `tests/check-lyrics-grammar.mjs` 增加临时夹具：ready → retimed → ready；
      text change / stale 不写。
- [x] 更新契约注释与 `docs/adr/0051` 修订注记（如有）。

## 验证

- [x] `pnpm --filter @okashi/core test`
- [x] `pnpm check:lyrics-grammar`
- [x] `pnpm typecheck`
- [x] `pnpm check:architecture`

## 回滚点

- core 函数未通过 schema/引用测试：不接入 main 写入，保留既有只读路径。
- main 写入失败：回退为只读；LRC 子任务按 `skipped/stale` 路径继续。
