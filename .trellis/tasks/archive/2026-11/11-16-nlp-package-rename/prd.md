# NLP 包改名迁移（jp-nlp → nlp）

## Goal

将多语言 NLP 包从 @okashi/jp-nlp / packages/jp-nlp 迁移为 @okashi/nlp / packages/nlp，先做纯目录重命名，再统一更新包名、引用、锁文件、文档与门禁，保持零行为变化。

## Requirements

- 包目录从 `packages/jp-nlp` 迁移为 `packages/nlp`，包名从 `@okashi/jp-nlp` 迁移为 `@okashi/nlp`。
- 本次是纯命名迁移：不得改变分词、词典、搜索候选、缓存键、API、IPC、UI、数据库 schema 或运行时行为。
- 必须先提交一个只包含 `git mv packages/jp-nlp packages/nlp` 的纯目录重命名 commit，再提交一个统一更新包名与引用的 commit。
- 更新所有当前代码、测试、脚本、workspace 依赖、TypeScript path alias、锁文件、架构门禁和当前文档。
- 历史 ADR 与 change-log 保留原文；ADR-0008 只追加包改名修订注记，不整体回写历史正文。
- 不触碰当前根 `package.json` 中与本任务无关的未提交 `npm init` 元数据改动，也不将其纳入提交。
- 不重建索引、不做数据库迁移；本次迁移不改变 `line_token_cache` 键。

## Acceptance Criteria

- [x] `packages/jp-nlp` 不存在，`packages/nlp` 存在且包名为 `@okashi/nlp`。
- [x] 当前代码、脚本、测试和 workspace 配置中不再引用 `@okashi/jp-nlp` 或 `packages/jp-nlp`；历史文档中的旧名按历史记录保留。
- [x] `tsconfig.base.json`、desktop / cli / indexer 的 workspace 依赖、root `dev:cli` 脚本与 `pnpm-lock.yaml` 均指向 `@okashi/nlp`。
- [x] 架构门禁与召回 golden 的硬编码路径同步更新。
- [x] `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm check:search-recall`、`pnpm --filter @okashi/desktop build` 全部通过。
- [x] 形成两个独立 commit：纯目录重命名 commit；包名与引用更新 commit。

## Notes

- 任务类型：复杂迁移（跨包、构建、锁文件、门禁与文档均有影响），需要 `design.md` 与 `implement.md`。
- 历史 ADR / change-log 不作为当前路径事实源；ADR-0008 的修订注记用于说明旧引用是历史名。
