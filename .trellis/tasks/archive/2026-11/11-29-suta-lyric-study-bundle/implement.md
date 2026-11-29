# Implementation Checklist: `.suta` 歌词学习包

1. **文档**：更新 `CONTEXT.md`、`docs/glossary.md`、`docs/adr/0078-lyrics-grammar-v3-content-only.md`，新增 `docs/adr/0079-suta-lyric-study-bundle.md`。
2. **`packages/core`**：新增 `src/suta-bundle.ts`、`tests/suta-bundle.test.ts`（含 `audioSources` 契约），更新 `src/lyrics-grammar.ts` 与 `src/index.ts`。
3. **`packages/indexer`**：更新 `src/scanner.ts`（`.suta` 仅读取顶层 `audioSources.youtube` 首条有效项）、`src/batchWriter.ts`，新增 `tests/suta-scanner-indexer.test.ts`。
4. **`apps/desktop`**：更新 `grammarSidecar.ts`、`fileResolver.ts`（展示 `audioSources.youtube` 全部有效项并屏蔽残留 `lrc` 标签）、`lyricsTimelineFileEditor.ts`（保留 `audioSources`）、`libraryIndexer.ts`、`workspaceConfig.ts`、Renderer 文案及对应单元测试；更新 `tests/check-lyrics-grammar.mjs`。
5. **`f:\make-skills`**：改造 `lyrics-translator`、`lyrics-grammar-sidecar`（支持 `audioSources` 提取/归一化与 `--youtube`、`lrc` 禁嵌 `[yt:]`）、`sakurauta-lyrics-workflow` 的脚本、Schema、测试与 Markdown 文档；运行 `npm run format:md && npm run check:md` 与 `selftest.py`。
6. **版本与验证**：在 `f:\SakuraUta` 新增 `change-log/0.87.0.md` 并更新根与桌面端版本；跑通 `pnpm build`、`pnpm check`、`pnpm check:lyrics-grammar`、`pnpm test`、`pnpm --filter @okashi/desktop build`。
7. **临时迁移脚本**：在对话 `scratch/` 准备存量 `.lrc + .json -> .suta` 合并脚本（默认 `--dry-run`），待用户指定目录并批准后执行。
