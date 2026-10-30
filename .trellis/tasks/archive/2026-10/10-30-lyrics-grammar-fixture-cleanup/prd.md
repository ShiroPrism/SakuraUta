# 歌词语法 Sidecar 测试夹具瘦身

## Goal

把 `lyrics-grammar-sidecar` 中带有具体曲名的 `fixtures/tokimeki` 夹具收口为中性、最小的重复复用回归素材：
保留验证 v2 核心协议所必需的输入和 golden，删除可由确定性测试运行时生成的完整派生链，降低 Skill 仓库噪声
与跨仓库夹具重复。

## Background

- `fixtures/tokimeki` 不是运行时数据，但被生成器自测、SakuraUta golden 校验和 renderer 测试实际引用，
  不能直接删除而不替换覆盖。
- 当前目录有 13 个文件，其中 `semantic-draft.json`、`analysis-candidate.json`、`sidecar.json`
  各约 33KB，且派生链内容高度重复；具体曲名和完整真实案例也不适合作为通用 Skill 的唯一示例。
- 需要保留的核心覆盖：至少两段（最好三段）完全相同副歌核心、变化尾部、共享 phrase/meaning occurrence、
  一条共享 note/relation、一个 occurrence override、语义审计 pass/fail、candidate/proof 哈希链与 v1 拒绝。

## Requirements

- 将 `fixtures/tokimeki` 改为中性名称（建议 `fixtures/repetition`），不再携带具体歌曲品牌/曲名。
- 只提交最小源输入和必要的 golden/稳定夹具；`analysis-candidate.json`、`semantic-audit.json`、
  isolation proofs、重复候选等可由测试在临时目录生成的文件不得继续以完整副本提交。
- 生成器自测必须继续覆盖完整 prepare → audit → finalize 链，并使用临时目录，不依赖真实曲库。
- SakuraUta 的 core/main/renderer 测试不得依赖已删除的完整派生链；必要的最小 ready Sidecar 可以由测试内构造
  或保留一个紧凑的单一 sidecar golden。
- 同步更新 `golden-vectors.json`、fixture README/ACCEPTANCE、跨仓库测试路径和 Skill 文档中的 fixture 引用。
- 不改变 v2 Schema、生成协议、运行时 API、UI 或 v1 拒绝行为。

## Acceptance Criteria

- [ ] `fixtures/tokimeki` 目录被删除，替换为中性最小 fixture；仓库内不再存在该具体曲名夹具引用。
- [ ] 不再提交完整 `analysis-candidate.json` / `semantic-audit.json` / isolation proof / repetition candidate
      副本；完整链路由测试在临时目录生成并验证。
- [ ] 最小 fixture 仍覆盖三段共享核心、变化尾部、共享 occurrence、override、note/relation、审计失败和哈希链。
- [ ] SakuraUta renderer/core 测试仍验证 v2 共享呈现；跨仓库 golden 仍能验证 schema/line identity。
- [ ] 生成器自测全部通过；SakuraUta grammar/core/renderer 测试通过。
- [ ] `pnpm check:architecture`、typecheck、desktop build 通过；没有新增未引用夹具或死脚本。

## Out of Scope

- 修改 Schema v2 或生产 Sidecar 数据格式。
- 修改真实用户曲库、SQLite、HTTP API 或 UI 行为。
- 删除既有语言夹具（ja/ko/zh/en/edge/invalid/stale）；本次只收口具体案例夹具。
- 为节省空间而引入新的夹具目录体系或打包机制。
