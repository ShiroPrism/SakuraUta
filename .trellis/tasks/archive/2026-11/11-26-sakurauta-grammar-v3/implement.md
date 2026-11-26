# Implementation Plan: SakuraUta Schema v3

> **前置条件**：必须先完成 Child 1（`11-26-make-skills-grammar-v3`）并确认 `F:/make-skills/skills/lyrics-grammar-sidecar/schema/v3/` 与 `golden-vectors.json` 已定稿。

## Ordered Steps

1. **Upgrade `@okashi/core` & `@okashi/lyric-parser`**
   - 更新 `packages/core/src/lyrics-grammar.ts` 与 `packages/core/src/index.ts`：定义 `GrammarAnalysisV3` / `HydratedGrammarAnalysisV3`、`LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION = 3`、`buildLrcContentProjection`、`validateGrammarAnalysisV3`（拒绝 v1/v2）、`anchorGrammarAnalysisToLrc`（`full | partial | unmatched`），移除 `retimeGrammarAnalysisForTimelineEdit`。
   - 检查并清理 `packages/lyric-parser/src/lrc.ts` 的 `includeTitleLines`（及 `packages/lyric-parser/tests/parse.test.ts`）。
   - 更新 `packages/core/tests/lyrics-grammar-contract.test.ts` 并运行单包测试与构建。
2. **Update Main Services & Remove Timeline Retiming Writeback**
   - 更新 `apps/desktop/src/main/services/grammarSidecar.ts`：切换默认 `parseLrcWithStats`（ADR-0017）、v3 读取与内存水合，移除所有 Sidecar 写回逻辑。
   - 更新 `apps/desktop/src/main/services/lyricsTimelineFileEditor.ts`、`lyricsTimelineEditor.ts`、`apps/desktop/src/shared/types/lyrics.ts`（删除 `sidecar` 同步字段与撤销快照）。
3. **Update Renderer Components & Utilities**
   - 更新 `apps/desktop/src/renderer/components/LyricsMetadataPanel.vue`（移除 sidecar 同步提示）。
   - 更新 `apps/desktop/src/renderer/utils/grammarPanel.ts`、`GrammarSidecarPanel.vue`、`useGrammarSidecar.ts`（`full | partial`、按块首行 `sourceOrder` 排序、更新 `contentHash` 身份）。
4. **Update Fixtures, Tests & Frontend Spec**
   - 同步 Child 1 的 `schema-v3.json`、`golden-vectors.json` 至 `tests/fixtures/lyrics-grammar/` 并升级所有测试夹具（含 v2 拒绝夹具与 Cover 同正文不同时间轴/文件名用例）。
   - 更新 `tests/check-lyrics-grammar.mjs`、`apps/desktop/tests/grammar-sidecar.test.mjs`、`grammar-panel.test.mjs`、`lyrics-timeline-file-editor.test.mjs`。
   - 更新 `.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md`。
5. **Run Full Gates & Real Electron Check**
   - 执行全量测试、架构门禁、跨仓黄金门禁与桌面构建；并在临时夹具目录或真实 Electron（CDP）下验证 Cover 复用、时间轴编辑只写 LRC 与段落解析排序/试听。

## Validation Commands

```powershell
cd f:\SakuraUta
pnpm --filter @okashi/core build
pnpm --filter @okashi/lyric-parser build
pnpm --filter @okashi/core test
pnpm --filter @okashi/lyric-parser test
pnpm check:lyrics-grammar --generator-dir F:/make-skills/skills/lyrics-grammar-sidecar
pnpm check:renderer
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

## Review Gate

- 上述所有命令全部通过，且 `pnpm check:lyrics-grammar --generator-dir F:/make-skills/skills/lyrics-grammar-sidecar` 确认两仓 Schema v3 与黄金向量零偏差。
- 编辑 LRC 时间轴测试断言生产 `.json` 文件 mtime 与字节完全未变。
