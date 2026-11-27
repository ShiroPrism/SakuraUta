# 文档、术语表、Trellis 规范、ADR 与变更日志收口（Child 4 Implement）

> 前置条件：必须在 Child 1、Child 2、Child 3 全部完成并验证通过之后执行。

## 实施清单

- [x] **1. 对齐根文档、桌面端文档与包文档**
  - [x] 更新 `PRODUCT.md`（确认 `ja + en` 官方学习面，删浏览器模式描述）与 `README.md`（补 `packages/music-import`、更新英语学习描述、删 `dev:desktop:browser*` 与过时 JMDict 脚注与 `OKASHI_LIBRARY_DIR`）。
  - [x] 更新 `AGENTS.md`、`apps/desktop/AGENTS.md`、`apps/desktop/README.md`、`packages/AGENTS.md`、`packages/search/README.md`：删 `dev:desktop:browser*`、`vite.config.ts`、`apps/desktop` 的 `wanakana` 说明；补 `music-import`、`out/main/` 5 入口、原生面 13 成员、`usecases/` 现状，并保证全部 `AGENTS.md` 在 token 预算内。

- [x] **2. 严守 `CONTEXT.md` 与 `docs/glossary.md` 分工并修错**
  - [x] 净化 `CONTEXT.md`：扩展首句产品定位，剥离列名/函数名等实现符号，移除已删 `local_song_id` 历史描述。
  - [x] 清理与校准 `docs/glossary.md`：删除与 `CONTEXT.md` 重复领域词条并补交叉链接；修正 Sidecar v3、`song_state` 列名、retired JMDict、`ADR-0004`、`out/main/` 5 入口、原生面 13 成员、浏览器模式退场与 `工程审计` 表状态标签。

- [x] **3. 净化 `.trellis/spec/` 文档**
  - [x] 删除 `.trellis/spec/guides/code-reuse-thinking-guide.md:193-269` 与 `.trellis/spec/guides/cross-layer-thinking-guide.md:166-299` 的 Trellis 上游内部段落。
  - [x] 更新 `.trellis/spec/guides/index.md`（补入 `doc-and-artifact-placement.md`）与 `doc-and-artifact-placement.md:55` 结尾错句。
  - [x] 修正 `.trellis/spec/frontend/` 8 份文档：`type-safety.md`、`hook-guidelines.md`、`quality-guidelines.md`、`directory-structure.md`、`state-management.md`、`library-list-contract.md`、`index.md`、`lyrics-grammar-sidecar-contract.md`。

- [x] **4. 补齐 ADR 修订注记、历史文档横幅与 `change-log/`**
  - [x] 为 `0006, 0009, 0012, 0018, 0021, 0030, 0032, 0038, 0039, 0041, 0049, 0050, 0054, 0057` 追加修订/取代注记。
  - [x] 为 `docs/architecture-audit-2026-09-29.md`、`docs/video-naming-debt-audit-2026-09-19.md`、`docs/video-naming-refactor-plan-2026-09-19.md` 顶部添加历史结案横幅。
  - [x] 补齐 `0.83.0` 后遗漏变更（`0.84.0.md`）与本治理批次的 `0.85.0.md`（同步更新根与 `apps/desktop/package.json` 版本号至 `0.85.0`）。

- [x] **5. 批次验证与终验**
  - [x] 运行 `pnpm check:agents-budget && pnpm check:architecture && pnpm format:check`。
  - [x] Grep 全仓非归档目录确认无 `dev:desktop:browser`、`dev:server`、`pickVvmModelFile`、`getAppInfo`、`apps/desktop/src/types`、`cli_adapter.py`、`docs-site/beta`、`lrc_mtime_ms` 等陈旧引用。
  - [x] 执行父任务终验门禁：`pnpm build && pnpm check && pnpm test && pnpm check:search-recall && pnpm check:lyrics-grammar` 及全部离线门禁与 `@okashi/desktop build`。
