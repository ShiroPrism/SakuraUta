# Design: SakuraUta Schema v3 改造

本设计覆盖 `@okashi/core`、`@okashi/lyric-parser`、`apps/desktop`（main / shared / renderer）、测试夹具与 `.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md`。

## 1. `@okashi/core`（`packages/core/src/lyrics-grammar.ts`）

### 1.1 持久化类型 vs 运行时水合类型

- **持久化类型（`GrammarAnalysisV3`）**：对应磁盘 JSON Schema v3，完全不含 `timeMs`、`endTimeMs`、`startTimeMs`、`lrcFile`、`songId`、`lrcProjectionHash`。
  - `LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION = 3 as const`
  - `LYRICS_GRAMMAR_CONTENT_PROJECTION_VERSION = 'sakurauta-lrc-content-projection-v3'`
  - `validateGrammarAnalysisV3(value, options?)`：遇到 `schemaVersion === 1 || schemaVersion === 2` 时在 Schema 校验前返回 `unsupported-schema-version`；中文错误提示更新为「语法分析文件是旧版格式，请使用迁移脚本升级或重新生成 Schema v3 文件。」。
- **运行时水合类型（`HydratedGrammarAnalysisV3`）**：继承 `GrammarAnalysisV3` 的所有语义字段，在内存中补充：
  - `lines`: `HydratedGrammarLineV3[]`（新增 `timeMs: number`）
  - `blocks`: `HydratedGrammarBlockV3[]`（新增 `startTimeMs: number`、`endTimeMs: number`）
  - `source`: `{ sourceLanguages, lineCount, contentHash }`（保持纯内容，不回填 `lrcFile` / `songId`）

### 1.2 内容投影与正文锚定（替代 `buildLrcTextProjection` & `reanchor...`）

- `buildLrcContentProjection({ lines })`（不再需要 `songId` 参与 hash/ID 计算）：
  - 输入 `lines` 来自 `parseLrcWithStats(lrcText, songId).lines`（ADR-0017 单一歌词正文口径，已过滤空行、署名行与首部标题行）。
  - 为每条非空正文行计算 `sourceOrder`（0-based）、`lineId = l_${String(sourceOrder + 1).padStart(3, '0')}`、`timeMs = Math.max(0, Math.round(line.time * 1000))`、`fingerprint`，以及全局 `contentHash`。
- `anchorGrammarAnalysisToLrc({ analysis, projection })`：
  1. **快路径**：当 `analysis.source.contentHash === projection.contentHash` 且行数与逐行 `NFC(text)` 一致时，直接 1:1 注入当前 `timeMs` 与派生块起止，返回 `{ status: 'ready', alignment: 'full', analysis: hydrated }`。
  2. **保序 LCS 回退**：沿用现有的 `Uint32Array` 保序 LCS（`MAX_REANCHOR_LCS_CELLS = 4_000_000`），按块/片段完整性剪枝（含 `remapGrammarSegments` 校验相邻行 `sourceOrder` 连续与 Unicode code-point 区间匹配）：
     - 全部 `analysis.lines` 匹配 → `alignment: 'full'`；
     - 仅部分块可完整对齐 → `alignment: 'partial'`；
     - 零块可保留 → `{ status: 'unmatched', expected: analysis.source.contentHash, actual: projection.contentHash }`。
  3. **注入块区间**：为每个保留块计算成员行 `timeMs` 的 `Math.min` / `Math.max` 作为运行时 `startTimeMs` / `endTimeMs`。
- **删除**：彻底移除 `retimeGrammarAnalysisForTimelineEdit`、`GrammarRetimeResult`、`GrammarRetimeRefusalReason` 及旧 `grammarLineId`（含 `timeMs` 与 `songId` 的公式）。

## 2. `@okashi/lyric-parser`（`packages/lyric-parser/src/lrc.ts`）

- 排查 `includeTitleLines` 的全仓调用点：此前仅 `grammarSidecar.ts`、`lyricsTimelineFileEditor.ts` 与相关测试使用；v3 改为使用默认 ADR-0017 口径后，可清理 `ParseLrcOptions.includeTitleLines`（如无其它外部调用方，顺手简化 `parseLrcWithStats` 并同步更新 `packages/lyric-parser/tests/parse.test.ts`）。

## 3. 桌面端 Main & Shared

- **`apps/desktop/src/main/services/grammarSidecar.ts`**：
  - `readGrammarSidecar` 使用 `parseLrcWithStats(lrcRead.text, songId).lines`（默认排除标题与署名行）。
  - 调用 `buildLrcContentProjection` + `validateGrammarAnalysisV3` + `anchorGrammarAnalysisToLrc` 返回 `{ status: 'ready', contentHash, alignment: 'full' | 'partial', analysis }`（`missing` 携带 `contentHash`）。
  - 彻底删除 `retimeGrammarSidecarForTimelineEdit`、`hasFullLineCoverage`、`serializeGrammarSidecar`、`writeFileAtomic` 等写入函数——Main 服务恢复 100% 只读。
- **`apps/desktop/src/main/services/lyricsTimelineFileEditor.ts` & `lyricsTimelineEditor.ts`**：
  - 删除 `retimeGrammarSidecarForTimelineEdit` 调用、`oldSidecar` 读取与撤销恢复逻辑、以及 `LyricsFileEditResult.sidecar`。
  - 编辑保存 LRC 时间轴时，只原子写回 `.lrc` 文件并触发增量索引。
- **`apps/desktop/src/shared/types/lyrics.ts`**：
  - 移除 `LyricsTimelineSidecarResult` 与 `LyricsTimelineEditResult.sidecar`（同步更新 `LyricsTimelinePanel` / `apiClient` / 相关测试）。

## 4. 桌面端 Renderer

- **`apps/desktop/src/renderer/components/LyricsMetadataPanel.vue`**：
  - 保存时间轴后的状态反馈改为纯 LRC 保存提示（例如「已保存歌词时间轴」），删除 `result.sidecar.status === 'retimed' / 'skipped'` 等分支。
- **`apps/desktop/src/renderer/utils/grammarPanel.ts` & `GrammarSidecarPanel.vue`**：
  - `grammarAlignmentMessage(alignment: 'full' | 'partial')`：`full` 返回 `null`（不弹任何顶部提示）；`partial` 返回 `'部分段落无法与当前歌词对齐，仅显示可用段落。'`。
  - **块排序改为 `sourceOrder`**：`buildGrammarPanelPresentation` 与 `partitionGrammarBlocks` 按块成员首行的最小 `sourceOrder` 升序排列（兜底文档顺序），不再按 `startTimeMs` 排序。
  - `analysisIdentity` 使用 `${result.analysis.source.contentHash}` 或 `${songId}\0${result.contentHash}`。
  - 检查 `discourse:metadata` 相关逻辑：因为 v3 不再生成 `b_meta`，可在 UI 投影保持空兼容或精简。
- **`apps/desktop/src/renderer/composables/useGrammarSidecar.ts`**：确认结果字段名（`contentHash` / `projectionHash`）同步更新。

## 5. 测试、夹具与 Spec 文档

- **`tests/fixtures/lyrics-grammar/`**：更新 `schema-v3.json`、`golden-vectors.json`、`catalog.json`、各语种 `sidecar.json`（移除时间轴与 `b_meta`），新增 `invalid/v2-rejected.json` 验证 v2 被拒绝。
- **`tests/check-lyrics-grammar.mjs` & 单元测试**：
  - `packages/core/tests/lyrics-grammar-contract.test.ts`
  - `apps/desktop/tests/grammar-sidecar.test.mjs`
  - `apps/desktop/tests/grammar-panel.test.mjs`
  - `apps/desktop/tests/lyrics-timeline-file-editor.test.mjs`（验证编辑时间轴时 `.json` 字节完全不变且无写回）
- **`.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md`**：全面同步为 Schema v3-only、无写回例外、`full | partial`、按 `sourceOrder` 排序及 ADR-0017 单一口径。
