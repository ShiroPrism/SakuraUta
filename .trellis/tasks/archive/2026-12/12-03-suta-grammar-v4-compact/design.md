# Schema v4 `.suta` 精简瘦身与无损迁移技术设计

## 1. Schema v4 与容器排版规范

### 1.1 `.suta` 半紧凑序列化契约（跨仓逐字节对齐）

容器外层 `schema: "sakurauta.lyric-study-bundle"` 与 `formatVersion: 1` 保持不变，TypeScript（`packages/core/src/suta-bundle.ts` 的 `serializeSutaBundle`）与 Python（`sidecarlib.py` 的 `serialize_suta_bundle`）产出完全一致的 UTF-8（无 BOM、LF 换行、末尾带 `\n`）半紧凑格式：

```json
{
  "schema": "sakurauta.lyric-study-bundle",
  "formatVersion": 1,
  "audioSources": {"netease":["https://music.163.com/song?id=28190728"],"youtube":["https://youtu.be/asSqfb7YP4Y"]},
  "lrc": [
    "[00:00.00]DAYS of DASH - 铃木木乃美 (鈴木このみ)",
    "[00:20.48]過ぎるだけの時間じゃ悔しい 刻まなくちゃ",
    "[00:20.48]不甘任时光空流逝 必须刻下印记"
  ],
  "grammar": {"schema":"sakurauta.lyrics-grammar-analysis","schemaVersion":4,...}
}
```

- 键顺序固定：`schema` → `formatVersion` → `audioSources`（仅当非空时输出）→ `lrc` → `grammar`；
- `lrc` 每条独占一行（4 空格缩进），保证 Git PR 审校时间轴/译文与 ADR-0079 一致；
- `audioSources` 与 `grammar` 内部使用紧凑单行序列化（无多余空格；Python 侧 `grammar` 内部键顺序按规范 `sort_keys=True` 或稳定字段序，`separators=(",", ":")`, `ensure_ascii=False`）。

### 1.2 `grammar` Schema v3 → v4 变更对照

| 位置 | Schema v3 | Schema v4 | 说明 |
| --- | --- | --- | --- |
| `schemaVersion` | `3` | `4` | 仅接受 `4`；1/2/3 一律报 `unsupported-schema-version` |
| `source` | `{ sourceLanguages, lineCount, contentHash }` | 保持不变 | 继续复用 `sakurauta-lrc-content-projection-v3` 与 `sakurauta-lyric-line-id-v3` 公式，无需更换行 ID 与哈希算法 |
| 顶层 `lines` | 必填数组（含 `lineId`, `sourceOrder`, `text`, `fingerprint`, `role`, `language`, `languageSpans`） | **移除** | 由读端结合 `.suta` 内嵌 `lrc` 实时投影重建 |
| `$defs.segment` | `{ lineId, start, end, text }` | `{ lineId, start, end }` | 严格 `additionalProperties: false`；`start >= 0`, `end > start`（Unicode 码点索引） |
| 其余顶层键 | `repetitionGroups`, `meaningUnits`, `blocks`, `phrases`, `relations`, `grammarNotes`, `uncertainties`, `extensions` | 保持结构与语义不变 | 内部所有 `sourceSegments` 均使用 v4 `$defs.segment` |

### 1.3 `bilingual-lyrics.json`（Schema v2）去哈希

- `schemaVersion`: `1` → `2`；
- `lines[]`: `{ lineId, sourceOrder, text, translation }`（**移除 `fingerprint`**）；
- 保留顶层 `lineCount` 与 `contentHash` 用于 `verify_translation.py` 冻结一致性校验与上游工作流完整性保证。

---

## 2. `SakuraUta` 架构与核心层设计

### 2.1 `packages/core/src/lyrics-grammar.ts`

1. **常量与类型收敛**：
   - `LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION = 4 as const`；
   - 删除 `LYRICS_GRAMMAR_FINGERPRINT_VERSION`、`grammarLineFingerprint`、`GrammarLanguageSpan`、`GrammarAnalysisLineV3` 与磁盘态 `fingerprint` 字段；
   - `GrammarSourceSegment`（磁盘态）收敛为 `{ lineId: string; start: number; end: number }`；新增 `HydratedGrammarSourceSegment = GrammarSourceSegment & { text: string }` 供运行时补水使用；
   - 保留 `HydratedGrammarAnalysisLineV4`（`{ lineId, sourceOrder, timeMs, text, role: 'text', language }`）与 `HydratedGrammarBlockV4`（含 `startTimeMs` / `endTimeMs`），使 `apps/desktop/src/renderer/` 呈现逻辑无需重写。
2. **两阶段校验与补水流程**：
   - **纯结构校验 `validateGrammarAnalysisV4(value)`**：
     - 若 `isRecord(value)` 且 `value.schemaVersion` 为 `1 | 2 | 3`，直接返回 `{ ok: false, issue: schemaIssue('$.schemaVersion', 'unsupported-schema-version') }`；
     - 用 JSON Schema v4 校验字段闭集、类型、区间与必填项；
     - 使用仅依赖行 ID、码点索引与 `blockId` 的结构/引用规则校验：
       - `blocks[].lineIds` 必须按 `l_001..l_NNN` 顺序严格单调且覆盖 `1..source.lineCount` 全集（无缺行、无越界）；
       - `sourceSegments[].lineId` 必须属于所属块 `block.lineIds` 且按 `sourceOrder` 严格连续跨行；
       - `sourceSegments[]` 区间 `0 <= start < end` 合法（此时尚未持有原文文本，切片越界与 `surface` 一致性在锚定补水阶段结合 `projection` 校验）。
   - **锚定与补水 `anchorGrammarAnalysisToLrc({ analysis, projection })`**：
     - 校验 `analysis.source.lineCount === projection.lineCount && analysis.source.contentHash === projection.contentHash`：不一致即直接返回 `{ status: 'unmatched', expected: analysis.source.contentHash, actual: projection.contentHash }`；
     - 对每条 `sourceSegments[]` 结合 `projection.lines` 做最终切片与 `surface` 校验：
       - `end <= codePointLength(line.text)`；
       - 从 `projection` 切片出 `text = sliceByCodePoint(line.text, start, end)`；
       - 对每条 `phrase.occurrences[i]` 验证 `isValidPhraseSurface(phrase.surface, segmentTexts)`，对同一 `repetitionGroup` 验证各 `occurrence` 切片拼接后的 NFC 文本一致且 `>= 8` code points；若任一项失配返回 `{ status: 'invalid', code: 'reference-invalid' }`；
     - 全部通过后在内存中构建 `HydratedGrammarAnalysisV4`：
       - `lines` 由 `projection.lines` 注入 `timeMs` 与 `language = analysis.source.sourceLanguages[0] ?? 'und'`；
       - `blocks` 注入 `startTimeMs` / `endTimeMs`；
       - 各 `sourceSegments` 补回 `text`，返回 `{ status: 'ready', alignment: 'full', contentHash: projection.contentHash, matchedLineCount: projection.lineCount, totalLineCount: projection.lineCount, unmatchedLineCount: 0, analysis: hydrated }`。
3. **`GrammarAlignment` 简化与死代码清理**：
   - 移除 `mapGrammarLinesToProjection`（LCS）、`remapGrammarSegments` 与 `allowUncoveredLines`；
   - `GrammarAlignment` 收敛为 `'full'`（保留 `alignment: 'full'` 字段或按 `grammarSidecar.ts` 契约透传）；
   - `grammarAlignmentMessage`、`GrammarSidecarPanel.vue` 的 `partial` 横幅及 `zh-CN.ts` / `en.ts` 中 `grammar.alignment.partial` 一并清理（经确认当前无任何其他调用方）。

### 2.2 `apps/desktop` 与 `packages/core/src/suta-bundle.ts`

- `packages/core/src/suta-bundle.ts`：修改 `serializeSutaBundle` 输出半紧凑格式；`parseSutaContainer` 保持兼容（JSON.parse 不受空白影响）。
- `apps/desktop/src/main/services/grammarSidecar.ts`：版本拦截扩展至 `schemaVersion === 1 || schemaVersion === 2 || schemaVersion === 3` → `grammarInvalid('unsupported-schema-version')`，调用 `validateGrammarAnalysisV4` + `anchorGrammarAnalysisToLrc`。
- `apps/desktop/src/main/services/lyricsTimelineFileEditor.ts`：复用 `serializeSutaBundle`，在时间轴编辑写回 `.suta` 时自动保持半紧凑格式且原样保留 `grammar` 与 `audioSources`。

---

## 3. `make-skills` 工具链与迁移设计

### 3.1 Schema 与共享库重构

- 新增 `skills/lyrics-grammar-sidecar/schema/v4/`（6 个 schema：`bilingual-lyrics.schema.json` v2、`isolation-proof.schema.json`、`lyric-study-bundle.schema.json`、`lyrics-grammar-analysis.schema.json` v4、`repetition-candidates.schema.json`、`semantic-audit.schema.json`），并移除废弃的 `schema/v3/` 目录。
- `sidecarlib.py`：
  - `SCHEMA_VERSION = 4`、`BILINGUAL_VERSION = 2`；删除 `FINGERPRINT_VERSION` 与 `grammar_line_fingerprint`；
  - 新增 `serialize_suta_bundle(bundle)` 实现半紧凑序列化，`write_suta_bundle_atomic(path, bundle, replace=...)` 专供 `.suta` 原子写盘；
  - `validate_bilingual_lyrics` 与提取逻辑适配 `bilingual-lyrics.schema.json` v2（无 `fingerprint`）。
- 将 `v3lib.py` 升级重命名为 `v4lib.py`（所有 `scripts/*.py` 统一导入 `v4lib`）：
  - `validate_grammar_analysis_v4(doc, *, bilingual=..., ...)`：当 `bilingual` 传入（`prepare.py` / `finalize.py` / `validate.py`）时，利用 `bilingual["lines"]` 解析并验证所有 `sourceSegments` 的码点区间、`phrase.surface` 与 `repetitionGroups` 文本等价性；当校验独立 `.suta` 时，从 `.suta` 内嵌 `lrc`（经过 `project_lrc_content_from_lines`）重构内存行表来执行同等力度的切片与 `surface` 校验！

### 3.2 下游脚本分工（作者友好性与落盘精简兼得）

1. **`scaffold_draft.py`**：生成 v4 骨架（顶层不含 `lines`）；`meaningUnits[].occurrences[].sourceSegments` 仅输出 `{ lineId, start, end }`（不写 `text`）。
2. **`resolve_spans.py`**：
   - 输入端 `enrichment.json` **继续允许作者写 `{"lineId", "text"}`**（零书写负担退化）；
   - 脚本根据 `bilingual-lyrics.frozen.json` 解析出 `[start, end)` 与推导 `phrase.surface` 后，**剥离 `seg["text"]`，只向 `semantic-draft.json` 写入 `{"lineId", "start", "end"}`**。
3. **`discover_repetitions.py`**：通过 `bilingual-lyrics.frozen.json` 查表获得行文本与 `lineId` 映射，执行重复发现、跨行连接检验与 `--check-draft`（同步使用 `v4lib` 验证）。
4. **`audit_summary.py`**：从 `bilingual-lyrics.frozen.json` 读取每行原文和译文，从 `analysis-candidate.json` 的 `sourceSegments` 仅取 `{ lineId, start, end }` 实时切片展示给 Audit Child，彻底杜绝文本重复与十六进制指纹噪音。
5. **`finalize.py` / `validate.py` / `validate_all.py`**：使用 `serialize_suta_bundle` 写出半紧凑 v4 `.suta`；`validate_suta_bundle` 拒收 v1/v2/v3，并以 `.suta` 内嵌 `lrc` 投影逐切片校验 `grammar`。

### 3.3 离线无损迁移脚本（`migrate_v3_to_v4.py`）

- 位置：`skills/lyrics-grammar-sidecar/scripts/migrate_v3_to_v4.py`
- 能力：
  - 支持单个 `.suta` 或目录递归扫描，支持 `--dry-run` 与 `--backup-dir <dir>`；
  - 对每个输入文件：
    1. 若已是 `schemaVersion == 4`：先运行 `validate_suta_bundle`（v4），合法则计为 `already-v4` 跳过；
    2. 若为 `schemaVersion == 3`：先校验外层与 v3 结构/切片有效性（若类似原本 2 个损坏文件的 `surface-mismatch` 则记为 `skipped-invalid` 并打印详细原因，**原文件一字节不动**）；
    3. 合法 v3 执行确定性无损变换：`schemaVersion = 4`、删除 `grammar.lines`、删除所有 `sourceSegments[].text`；
    4. 对转换结果运行 `validate_suta_bundle`（v4）自检，通过后用 `write_suta_bundle_atomic` 原子写回。
- **可逆性保障**：因为 v4 删除的所有信息（`lines` 全文/顺序/`fingerprint`、`sourceSegments[].text`）均可 100% 由 `.suta` 内嵌 `lrc` 与 `{ lineId, start, end }` 确定性重建，且迁移支持 `--backup-dir`，风险完全可控。

---

## 4. 风险、权衡与缓解

| 风险点 | 影响 | 缓解措施 |
| --- | --- | --- |
| 删掉 `grammar.lines` 后手改 `lrc` 正文会直接 `unmatched`（不再有 `partial`） | 编辑单句歌词文字后不再显示部分段落 | 编辑时间轴与编辑译文均不改变正文投影，100% 保持 `ready/full`；通过技能或迁移后重跑分析即可同步正文 |
| `packages/indexer`、`desktop` 测试夹具大量写死 `schemaVersion: 3` 与 `lines` | 单测编译与断言失败 | 在 Phase A 集中检索并升级全部核心、桌面端、索引器测试夹具及 `tests/fixtures/lyrics-grammar/` 黄金夹具 |
| `F:\Music` 存量迁移万一中途异常 | 曲库文件损坏风险 | 迁移脚本先在内存完成 v4 全量校验再原子写回，损坏 v3 自动跳过，且先执行 `--dry-run` 确认 1,311/1,313 预期分布后再实写 |
