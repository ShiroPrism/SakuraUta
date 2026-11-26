# Design: Lyrics Grammar Sidecar v3 跨仓技术契约

本设计将 [ADR-0078](../../../docs/adr/0078-lyrics-grammar-v3-content-only.md) 细化为 `make-skills`（生成端）与 `SakuraUta`（消费端）共用的跨仓数据结构、算法与边界契约。

## 1. 持久化 Schema v3 契约（`GrammarAnalysisV3`）

生产 `<song>.json` 仅包含纯内容与语法语义，完全不含时间轴、文件名与歌曲身份：

```ts
export const LYRICS_GRAMMAR_ANALYSIS_SCHEMA = 'sakurauta.lyrics-grammar-analysis';
export const LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION = 3 as const;
export const LYRICS_GRAMMAR_CONTENT_PROJECTION_VERSION = 'sakurauta-lrc-content-projection-v3';
export const LYRICS_GRAMMAR_FINGERPRINT_VERSION = 'sakurauta-lyric-text-fingerprint-v1';

export interface GrammarAnalysisLineV3 {
  lineId: string;         // 1-based 顺序标识: "l_001", "l_002", ... (f"l_{sourceOrder + 1:03d}")
  sourceOrder: number;    // 0-based 正文行序
  text: string;           // 原文歌词行（保留原字符，校验/哈希时做 NFC）
  fingerprint: string;    // "sha256:" + sha256("sakurauta-lyric-text-fingerprint-v1\n" + NFC(text))
  role: 'text';
  language: string;
  languageSpans?: GrammarLanguageSpan[];
}

export interface GrammarBlockV3 {
  blockId: string;
  lineIds: string[];
  meaning: GrammarBlockMeaning;
  register?: string;
  labels: GrammarLabel[];
  confidence: number;
  notes?: string;
}

export interface GrammarAnalysisV3 {
  schema: typeof LYRICS_GRAMMAR_ANALYSIS_SCHEMA;
  schemaVersion: 3;
  source: {
    sourceLanguages: string[];
    lineCount: number;
    contentHash: string;  // "sha256:..."
  };
  lines: GrammarAnalysisLineV3[];
  repetitionGroups: GrammarRepetitionGroup[];
  meaningUnits: GrammarMeaningUnit[];
  blocks: GrammarBlockV3[];
  phrases: GrammarPhraseV2[];
  relations: GrammarRelationV2[];
  grammarNotes: GrammarNoteV2[];
  uncertainties: GrammarUncertaintyV2[];
  extensions: Record<string, unknown> & {
    learnerLanguage: string;
  };
}
```

### 1.1 `contentHash` 与 `lineId` 公式（两仓必须字节级一致）

- **正文行过滤口径（ADR-0017 单一口径）**：与 `@okashi/lyric-parser` 的 `parseLrcWithStats(content, songId)` 默认行为一致——排除空行、无时间戳标签、署名行（`isCreditLine`）、同时间戳译文行（第 2 条及以后），以及首部定时「标题 - 艺人」行（`time <= 2.5s` 且匹配歌曲参考标题/艺人）。
- **`contentHash`**：
  ```text
  payload = "sakurauta-lrc-content-projection-v3\n" + str(lineCount) + "\n" + "\n".join(NFC(line.text) for line in lines)
  contentHash = "sha256:" + sha256_hex(utf8(payload))
  ```
- **`lineId`**：`l_${String(sourceOrder + 1).padStart(3, '0')}`（超过 999 行自然扩展如 `l_1000`），满足 `^[a-z][a-z0-9_-]{2,63}$`。

## 2. 运行时水合契约（`HydratedGrammarAnalysisV3`）

桌面端主进程读取磁盘 v3 JSON 后，根据当前 LRC 投影在内存中执行正文锚定并注入运行时时间戳，供 renderer 高亮、跟随与试听：

1. **快路径**：若 `analysis.source.contentHash === currentProjection.contentHash` 且逐行 `NFC(text)` 相等，所有行 1:1 映射，状态为 `ready` + `alignment: 'full'`。
2. **保序 LCS 回退**：否则用 `NFC(lines[].text)` 对当前 LRC 正文行做保序 LCS；按块覆盖校验剪枝：
   - 全部 `analysis.lines` 均匹配 → `ready` + `alignment: 'full'`（即使当前 LRC 多出未分析行或时间轴不同，只要分析覆盖行全命中即为 `full`，不弹降级提示）。
   - 仅部分块的所有引用行和片段可完整对齐 → `ready` + `alignment: 'partial'`。
   - 零块可保留 → `unmatched`。
3. **运行时注入字段**：
   - `HydratedGrammarLineV3`：在 `GrammarAnalysisLineV3` 基础上注入当前匹配行的 `timeMs: number`（以及可选派生区间所需字段），并在重锚后将 `lineId` / `sourceOrder` / `sourceSegments[].lineId` 同步映射为运行时一致身份（或保留 v3 `lineId` 并按当前 LRC `lineId` 重映射；细节见 Child 2 `design.md`）。
   - `HydratedGrammarBlockV3`：注入派生 `startTimeMs` / `endTimeMs`（成员行 `timeMs` 的最小/最大值），仅用于播放器预览区间计算；**面板块顺序改为按块首行 `sourceOrder` 升序**。
   - `GrammarSidecarResult`：
     - `ready`: `{ status: 'ready', contentHash: string, alignment: 'full' | 'partial', analysis: HydratedGrammarAnalysisV3 }`
     - `missing`: `{ status: 'missing', contentHash: string }`
     - `unsupported` / `invalid` / `unmatched`

## 3. 无时间轴双语输入契约（`make-skills` 内部工作文件）

`lyrics-grammar-sidecar` 核心流水线与 `sakurauta-lyrics-workflow` 交接的标准输入为 `<workdir>/bilingual-lyrics.json`（与 `<workdir>/blocks-plan.json`）：

```json
{
  "schema": "sakurauta.bilingual-lyrics",
  "schemaVersion": 1,
  "sourceLanguages": ["ja"],
  "learnerLanguage": "zh-CN",
  "lineCount": 12,
  "contentHash": "sha256:...",
  "lines": [
    {
      "lineId": "l_001",
      "sourceOrder": 0,
      "text": "夜明けの歌を君と歌う",
      "fingerprint": "sha256:...",
      "translation": "与你同唱那首黎明之歌"
    }
  ]
}
```

- **拟声词 / 未译行**：`translation` 为 `null`（明确区分于未配对或漏译），解决 `.tmp.txt` 裸交替文本无法区分“下一行是译文还是下一句未译拟声词”的问题。
- **双源生成**：
  1. **主路径（`sakurauta-lyrics-workflow`）**：翻译/审校 Agent 仍读写 `.tmp.txt` + `blocks-plan.json`；Stage 3 仲裁后、`lrc_merge.py` 之前，确定性脚本读取 `<song.lrc>`（仅用于提取 ADR-0017 正文行序列，丢弃时间轴）+ `<song.lrc>.tmp.txt` → 写出 `<workdir>/bilingual-lyrics.json`。
  2. **外部双语 `.lrc` 适配路径**：薄适配脚本读取已双语化的 `<song.lrc>`，剥离时间戳并按 ADR-0017 过滤标题/署名行，按同时间戳组提取 `{ text, translation }` 写出 `<workdir>/bilingual-lyrics.json`；若 `<workdir>/blocks-plan.json` 不存在，Grammar Child 先根据 `bilingual-lyrics.json` 作者化生成自然语义分段的 `blocks-plan.json`，再走同一条 `scaffold_draft.py` 流程。

## 4. 离线确定性 `v2 → v3` 迁移契约

`migrate_v2_to_v3.py` 对存量 v2 `.json` 执行纯确定性无损升级：
- 若输入已是 `schemaVersion === 3`，校验后跳过或原地确认。
- 识别并剔除 `discourse:metadata` 元数据块（如 `b_meta`）及其独占的标题行、专属 `meaningUnits`、专属 `grammarNotes` / `uncertainties`；保留跨普通块数据。
- 对剩余学习正文行按 `sourceOrder` 升序重排为 `0..N-1`，重算 `lineId` 为 `l_001..l_NNN`。
- 同步重写 `blocks[].lineIds` 及所有 `sourceSegments[].lineId`（`repetitionGroups`、`meaningUnits`、`phrases`），删掉 `lines[].timeMs`、`lines[].endTimeMs`、`blocks[].startTimeMs`、`blocks[].endTimeMs` 与旧 `source` 字段。
- 重新计算 `source.contentHash` 并写回 `schemaVersion: 3`，最后通过 v3 校验器全量校验。

## 5. 兼容性与回滚策略

- **不兼容 v1 / v2 运行时双读**：Schema v3 启用后，产品只认 v3，v1 / v2 一律报错 `unsupported-schema-version`；迁移通过 `migrate_v2_to_v3.py` 解决，不在代码里留兼容分支。
- **回滚边界**：Child 1 在修改 `make-skills` 前按 `/skill-creator` 要求留存旧技能快照；两仓均按独立任务提交，在 Child 2 未合入前，`SakuraUta` 主分支不受 Child 1 影响。
