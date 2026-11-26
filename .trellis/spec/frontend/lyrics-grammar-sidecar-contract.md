# 歌词语法 Sidecar 契约（Schema v3）

> 本文档是 `packages/core/src/lyrics-grammar.ts`、桌面端只读 reader，以及 `f:\make-skills\skills\lyrics-grammar-sidecar` 生成器之间关于 Schema v3 纯正文 Sidecar、对齐判定与前端呈现的单一设计口径（决策见 ADR-0051 / ADR-0073 / ADR-0078）。

## 1. 设计目标与硬边界

1. **纯正文、零时间轴、零文件名/songId 耦合**：磁盘 `.json`（`sakurauta.lyrics-grammar-analysis`，`schemaVersion: 3`）不包含 `timeMs`、`startTimeMs`、`endTimeMs`、`lrcFile`、`songId` 或 `lrcProjectionHash`；翻唱（Cover）或修改 LRC 时间轴后无需修改 Sidecar 文件，直接复用。
2. **单一真相与只读读取**：主进程（`grammarSidecar.ts`）永远以只读方式打开 `.json` 与 `.lrc`，按 **ADR-0017 默认口径**（`parseLrcWithStats(text, songId)`，自动排除 timed `Title - Artist` 首行、署名行、空行与 untimed 标签）建立纯正文投影并计算 `contentHash`，通过 `anchorGrammarAnalysisToLrc` 在内存中注入播放时间轴（`HydratedGrammarAnalysisV3`）。桌面端不写回、不重投影 `.json`（废除 ADR-0069 决策 5）。
3. **v3-only**：reader 与校验器仅接受 `schemaVersion: 3`；遇到 v1 或 v2 显式返回 `{ status: 'invalid', code: 'unsupported-schema-version' }`，引导使用外部离线迁移工具 `migrate_v2_to_v3.py` 或重新生成。
4. **学习块顺序与 UI 对齐反馈**：`blocks` 始终按每块首行的 `sourceOrder` 升序排列（不按时间戳排序）；`GrammarAlignment` 收敛为 `'full' | 'partial'`（加上顶层 `'unmatched'`）；`'full'` 不展示任何对齐提示横幅，仅 `'partial'` 展示轻量提示。

## 2. 跨仓核心常量与公式（Python & TypeScript 必须逐字节一致）

| 常量/公式 | 值 / 计算规则 |
| --- | --- |
| `schema` | `'sakurauta.lyrics-grammar-analysis'` |
| `schemaVersion` | `3` |
| `projection` 版本前缀 | `'sakurauta-lrc-content-projection-v3'` |
| `lineId`（`sakurauta-lyric-line-id-v3`） | 1-based 补零顺序 ID：`l_${String(sourceOrder + 1).padStart(3, '0')}`（`l_001`, `l_002`, ...） |
| `fingerprint`（`sakurauta-lyric-text-fingerprint-v1`） | `'sha256:' + sha256("sakurauta-lyric-text-fingerprint-v1\n" + NFC(text))` |
| `contentHash` | `'sha256:' + sha256("sakurauta-lrc-content-projection-v3\n" + N + "\n" + lines.map(NFC).join("\n"))` |
| 最短精确重复长度 | `8` Unicode 码点（NFC 后跨行边界匹配，不模糊） |

## 3. 磁盘 Schema v3 vs 运行态补水（Hydrated）

- **磁盘结构（`GrammarAnalysisV3`）**：
  - `source`: `{ sourceLanguages: string[], lineCount: number, contentHash: string }`
  - `lines[i]`: `{ lineId: "l_001", sourceOrder: 0, text: string, fingerprint: string, role: "text", language: string, languageSpans?: GrammarLanguageSpan[] }`
  - `blocks[i]`: `{ blockId: string, lineIds: string[], meaning: { parts }, register?, labels, confidence, notes? }`（禁止 `b_meta` 与时间戳）
  - `repetitionGroups`、`meaningUnits`、`phrases`、`relations`、`grammarNotes`、`uncertainties`、`extensions: { learnerLanguage, ... }`
- **内存运行态（`HydratedGrammarAnalysisV3`）**：
  - 主进程 `anchorGrammarAnalysisToLrc` 完成两段式锚定后在内存中生成：
    1. **O(N) 快路径**：当 `analysis.source.contentHash === projection.contentHash` 且逐行 `lineId`、`sourceOrder`、`NFC(text)` 与 `fingerprint` 全等时，直接按 `lineId` 注入每行 `timeMs` 与每块 `[startTimeMs, endTimeMs]`（取成员行 min/max），返回 `alignment: 'full'`。
    2. **有序 LCS 兜底路径**：仅当正文增删或局部变化导致 `contentHash` 不同时运行；按 NFC 正文做保序 LCS，保留全部成员行及语义片段完整命中的块（按首行 `sourceOrder` 排序），0 块命中返回 `unmatched`；全行与全块命中返回 `'full'`，否则返回 `'partial'`。

## 4. IPC / HTTP 五态与渲染层契约

`GET /api/lyric-grammar?songId=...` 返回 `GrammarSidecarResult`：
- `'ready'`: `{ status: 'ready', contentHash, alignment: 'full' | 'partial', matchedLineCount, totalLineCount, unmatchedLineCount, analysis: HydratedGrammarAnalysisV3 }`
- `'missing'`: `{ status: 'missing', contentHash }`
- `'unsupported'`: `{ status: 'unsupported', reason: 'video' | 'non-lrc' | 'remote' }`
- `'invalid'`: `{ status: 'invalid', code, message }`
- `'unmatched'`: `{ status: 'unmatched', expected, actual }`

渲染层 `grammarPanel.ts` 仅读取 `@okashi/core` 导出的类型，不解析 LRC、不重算哈希，且所有文本均为纯文本（禁止 `v-html`）。
