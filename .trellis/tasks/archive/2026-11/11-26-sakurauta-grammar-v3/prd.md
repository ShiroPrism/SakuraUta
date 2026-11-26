# Child 2: SakuraUta — Schema v3 纯内容锚定与废除时间轴写回

- **Parent**: `11-26-lyrics-grammar-v3-content-only`
- **Target Repo**: `f:\SakuraUta`
- **Depends On**: `11-26-make-skills-grammar-v3`（必须先完成并锁定 `schema/v3/` 与 `golden-vectors.json`）

## Goal

在 `SakuraUta` 仓内全面落地 [ADR-0078](../../../docs/adr/0078-lyrics-grammar-v3-content-only.md)：升级 `@okashi/core` 与桌面端为 **Schema v3-only** 纯内容无时间轴契约，统一歌词正文投影口径（排除标题行与署名行），按歌词正文锚定并注入运行时时间戳，废除 ADR-0069 决策 5 的 `.json` 写回逻辑，并同步更新夹具、测试与前端契约文档。

## Requirements

1. **`@okashi/core` 升级至 Schema v3-only**：
   - `LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION = 3`，持久化 JSON Schema 去除 `timeMs`、`endTimeMs`、`startTimeMs`、`lrcFile`、`songId`、`lrcProjectionHash`。
   - `source` 仅要求 `sourceLanguages`、`lineCount`、`contentHash`；`lineId` 为 1-based `l_001` 顺序标识；`v1` 与 `v2` 文件均返回 `invalid/unsupported-schema-version`（提供明确中文诊断提示，引导使用确定性迁移脚本或重新生成）。
   - `buildLrcContentProjection` 与外部生成器保持字节级一致的 `contentHash` 与 `l_001` 公式。
   - 重锚函数按 NFC 正文（快路径 `contentHash` + 逐行相等 → 保序 LCS）对齐当前 LRC 并在内存中水合运行时时间戳；删除 `retimeGrammarAnalysisForTimelineEdit`。
2. **统一歌词正文口径（ADR-0017）**：
   - `apps/desktop/src/main/services/grammarSidecar.ts` 调用 `parseLrcWithStats(lrcRead.text, songId)` 默认口径（排除「标题 - 艺人」首行、署名行、空行与无时间戳标签），不再使用 `includeTitleLines: true`。
3. **废除时间轴编辑的 JSON 写回例外（ADR-0069 决策 5）**：
   - 移除 `retimeGrammarSidecarForTimelineEdit`、`lyricsTimelineFileEditor.ts` 中对 Sidecar 的读取/重投影/写入/撤销逻辑，以及 `LyricsTimelineSidecarResult` 和 `LyricsMetadataPanel.vue` 中的“段落解析同步”摘要文案。
   - Sidecar 恢复 100% 只读，保存 LRC 时间轴后由读取端按正文重新注入时间。
4. **对齐状态与界面表现收敛**：
   - `GrammarAlignment` 收敛为 `'full' | 'partial'`（加顶层 `'unmatched'`），移除 `'exact'` 与 `'retimed'`。
   - `full` 状态不显示任何顶部对齐提示条（原唱与 Cover 一视同仁）；`partial` 保留「部分段落无法与当前歌词对齐，仅显示可用段落。」。
   - 段落列表改为按块首行 `sourceOrder`（歌词文本顺序）排序，而非注入后的 `startTimeMs`。
   - 取消 `b_meta` 元数据块相关逻辑（或保证在 v3 中无标题元数据块时概览与详情表现干净）。
5. **夹具、门禁与前端 Spec 同步**：
   - 同步升级 `tests/fixtures/lyrics-grammar/*` 与 `tests/check-lyrics-grammar.mjs`；更新 `.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md`。

## Acceptance Criteria

- [ ] `@okashi/core`、`main`、`shared`、`renderer` 完全切换至 Schema v3-only，拒绝 v1/v2 并返回明确诊断文案。
- [ ] 同正文、不同时间轴或不同艺人/文件名的 Cover `.lrc` 匹配同 basename v3 `.json` 时，返回 `ready` + `alignment: 'full'`，界面不弹重锚提示条，且高亮、跟随、`sourceOrder` 排序与试听正常。
- [ ] `lyricsTimelineFileEditor.ts` 编辑保存 LRC 时间轴时只写 `.lrc`，不读取/修改/撤销 `.json`；保存后重新打开段落解析仍正常可用并按新时间试听。
- [ ] 跨仓黄金门禁 `pnpm check:lyrics-grammar --generator-dir F:/make-skills/skills/lyrics-grammar-sidecar` 通过。
- [ ] `pnpm --filter @okashi/core test`、`pnpm --filter @okashi/lyric-parser test`、`pnpm check:renderer`、`pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build` 全部通过。
- [ ] `.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md` 已同步至 Schema v3 契约。
