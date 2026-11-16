# NLP 包改名迁移执行计划

## 阶段 0：基线

- [x] 记录 `git status --short`，确认根 `package.json` 的无关未提交改动仍在，且不纳入本任务。
- [x] 确认当前任务为 `.trellis/tasks/11-16-nlp-package-rename`。
- [x] 保存迁移前引用清单：当前代码 / 脚本 / 测试 / 配置中的 `jp-nlp` 引用面。

## 阶段 1：纯目录重命名 commit

- [x] 仅执行 `git mv packages/jp-nlp packages/nlp`。
- [x] 检查暂存区只包含重命名文件，不含内容改动。
- [x] 创建 commit：`chore(package): move jp-nlp directory`。
- [x] 不在该 commit 中修改包名、import、锁文件或文档。

## 阶段 2：包名与代码引用

- [x] `packages/nlp/package.json`：`name` 改为 `@okashi/nlp`。
- [x] `tsconfig.base.json`：path alias 改为 `@okashi/nlp` / `packages/nlp/src/index.ts`。
- [x] `apps/desktop/package.json`、`packages/cli/package.json`、`packages/indexer/package.json`：workspace 依赖改为 `@okashi/nlp`。
- [x] `apps/desktop` 与 `packages/*` 的 TypeScript import 全部改为 `@okashi/nlp`。
- [x] 包内注释、诊断文案与 `NlpAnalyzer` / `StubNlpAnalyzer` 导出符号同步更新。
- [x] 根 `package.json` 只把 `dev:cli` 的 filter 改为 `@okashi/nlp`；无关 hunk 保持未暂存。
- [x] `scripts/*` 的直接源码路径与 `createRequire` 改为 `packages/nlp`。
- [x] `tests/check-architecture.mjs`、`tests/check-search-recall.mjs` 更新包名、路径和断言字符串。
- [x] `pnpm install --lockfile-only` 更新 `pnpm-lock.yaml` 的 workspace importer 与链接。

## 阶段 3：文档

- [x] 更新 root `AGENTS.md`、`apps/desktop/AGENTS.md`、`packages/AGENTS.md`。
- [x] 更新 `README.md`、`packages/search/README.md`、`docs/glossary.md`、`.agents/skills/project-verify/SKILL.md`、`.trellis/spec/guides/repository-architecture-and-operations.md`。
- [x] ADR-0008 追加包改名修订注记，不重写历史正文。
- [x] 历史 ADR / change-log 的旧名保留为历史记录。

## 阶段 4：验证

- [x] `pnpm typecheck`
- [x] `pnpm test`
- [x] `pnpm check:architecture`
- [x] `pnpm check:search-recall`
- [x] `pnpm --filter @okashi/desktop build`
- [x] `pnpm check:agents-budget`
- [x] 暂存文件 ESLint；全仓 `pnpm lint` 被未跟踪的 `.trellis/.backup-*` 备份脚本拖红，已记录为环境噪声
- [ ] `pnpm check:packaged-desktop`（未跑：现有 `release` 是旧 0.72.0 产物，需重新打包才有意义）
- [x] 复查 `git diff`：无行为改动、无无关根 package 元数据、无历史文档批量改写。

## 阶段 5：提交与收尾

- [x] 创建 commit：`chore(package): rename @okashi/jp-nlp to @okashi/nlp`
- [x] 记录验证证据；纯内部改名无产品行为变化，不新增 change-log。
- [x] 更新任务状态。
- [x] 完成后提醒：本次纯改名不需要重建索引。
