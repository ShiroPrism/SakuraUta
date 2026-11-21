# 设计：歌词语法 Sidecar 内容重锚与生成解耦

## 1. 目标与边界

本设计把 Sidecar 从“某一份 LRC 快照的强绑定派生文件”改成“可随当前 LRC 正文重锚的注释层”。精确 hash 仍然保留，但只用于快路径和生成链 provenance；产品可用性由正文内容锚定决定。

边界：

- 文件发现仍是同目录同 basename 的 `.json`。
- 不把 Sidecar 写入索引库，不改变 `song_lyrics`。
- 语义内容只读；唯一写回仍是时间轴编辑的 timestamp-only 重投影。
- 不做 Schema v3，不改变行 ID 的生成公式。

## 2. 投影口径

### 2.1 语法投影

新增 `parseLrcWithStats(content, songId, { includeTitleLines: true })`：

- 仍排除空行、无时间戳行、署名行与 `[ti:]` 等元数据标签。
- 保留 timed「标题 - 艺人」行。
- `buildLrcTextProjection` 的 hash 公式不变。

调用点：

- `apps/desktop/src/main/services/grammarSidecar.ts` 读取 LRC 时启用。
- `apps/desktop/src/main/services/lyricsTimelineFileEditor.ts` 的 before/after 投影启用。
- `tests/check-lyrics-grammar.mjs` 的语法投影 helper 启用。
- `packages/indexer`、播放显示、歌词元信息继续使用默认解析（排除标题行）。

### 2.2 显示/索引投影

`parseLrcWithStats` 默认行为不变；标题行仍不进入歌词句、索引和播放。语法 Sidecar 可以包含标题行的 metadata block，但活跃行匹配只针对显示行，不会把标题行当歌词高亮。

## 3. 内容锚定算法

### 3.1 快速路径

`readGrammarSidecarDocument` 先做现有精确校验：

1. 文件安全、UTF-8、大小、Schema v2。
2. `validateGrammarAnalysisAgainstProjection` 严格校验。
3. 成功返回 `ready/exact`。

### 3.2 重锚入口

精确校验返回 `stale` 时调用 `reanchorGrammarAnalysisAgainstProjection({ analysis, projection, lrcFile })`。

输入要求：

- `analysis` 已通过 `validateGrammarAnalysisV2` 的结构校验。
- `projection` 是当前 LRC 的语法投影。

匹配规则：

- 按 `analysis.lines[].sourceOrder` 顺序遍历。
- 文本比较使用 NFC；保留内部空白与标点。
- 在当前 projection 中从上次匹配位置之后寻找第一个 NFC 文本相同的行。
- 重复文本按出现顺序匹配；不使用时间戳、数组下标或同时间戳序号作为锚点。
- 当前 projection 允许有未匹配的额外行；Sidecar 行不要求覆盖当前全部行。

### 3.3 全量匹配

若所有 analysis 行都找到当前行：

- 建立 `oldLineId -> newProjectionLine` 映射。
- 所有块的 lineIds 都可映射；重算 lineIds、timeMs、endTimeMs（有旧 end 时按时间差平移）、块起止（min/max）。
- 所有 sourceSegments 的 lineId 重映射；segment 的 start/end/text 不变（文本已 NFC 匹配）。
- `analysis.source` 更新为当前 `songId`、`lrcFile`、`lineCount`、`lrcProjectionHash`。
- `analysis.lines` 按当前 projection 重建；额外当前行的 `language` 取 `source.sourceLanguages[0]`，无 `languageSpans`。
- 结果 `alignment: 'retimed'`；即使当前 LRC 多出未分析行也属于 `retimed`。

### 3.4 部分匹配

若部分 analysis 行找不到当前行：

- 不修改原分析文件。
- 保留所有 lineIds 都能映射的块；丢弃含缺失行的块。
- 保留的块重映射 lineIds 与时间，块起止取 min/max。
- meaning unit occurrence / phrase occurrence 仅在其块保留且所有 segment lineId 可映射时保留；segment 重映射。
- 丢弃 occurrence 后为空的 meaning unit / phrase。
- relation 仅在两端 phrase 都保留时保留。
- repetition group 仅在至少两个 occurrence 保留时保留；否则整组丢弃。
- grammar note / uncertainty 的 scope 若引用被丢弃的 block / phrase / occurrence，则丢弃该条。
- `analysis.lines` 按当前 projection 重建；未被任何块覆盖的额外行允许存在。
- 结果 `alignment: 'partial'`；若没有任何块保留，返回 `unmatched`。

验证：

- 重锚后再次执行 `validateGrammarAnalysisV2`，使用 `allowUncoveredLines: true`。
- 再执行 `validateGrammarAnalysisAgainstProjection`，同样允许未覆盖行。
- 若重锚结果验证失败，返回 `invalid/reference-invalid`，不展示可能错位的内容。

### 3.5 状态

```ts
type GrammarAlignment = 'exact' | 'retimed' | 'partial';

type GrammarSidecarResult =
  | { status: 'ready'; projectionHash: string; alignment: GrammarAlignment; analysis: GrammarAnalysisV2 }
  | { status: 'missing'; projectionHash: string }
  | { status: 'unsupported'; reason: 'video' | 'non-lrc' | 'remote' }
  | { status: 'invalid'; code: GrammarSidecarInvalidCode; message: string }
  | { status: 'unmatched'; expected: string; actual: string };
```

`unmatched` 替代 `stale`。`expected` / `actual` 只作为 diagnostics，不进入用户文案。

## 4. Schema 与非单调块

### 4.1 允许块内时间倒序

`validateBlocks` 保留 `lineIds` 的 `sourceOrder` 单调校验；删除 `timeMs` 单调校验。

理由：

- 用户可以在 App 内单独校准某一行，源顺序不变但时间可能倒序。
- 块的语义边界是源顺序；起止时间取 min/max 仍可表达播放范围。
- 不再让“一行时间倒序”导致整份 Sidecar 不可用。

`retimeGrammarAnalysisForTimelineEdit` 删除 `block-non-monotonic` 拒绝分支，块起止仍取 min/max。

Python `v2lib.py` 同步删除块时间单调检查；保留 `sourceOrder` 单调检查。这样 App 写回的非单调 JSON 也能通过 `validate_all.py`。

### 4.2 允许未覆盖行（仅读取重锚）

`validateGrammarAnalysisV2` 增加选项：

```ts
interface GrammarValidationOptions {
  allowUncoveredLines?: boolean;
}
```

默认 `false`，保持生成器/契约校验的严格性。重锚后的内存分析传 `true`，允许当前 LRC 的额外行未被任何块覆盖。

`validateGrammarAnalysisAgainstProjection` 接收同一选项并透传。

## 5. 读取与时间轴写回

### 5.1 读取

`readGrammarSidecarDocument` 返回：

```ts
type GrammarSidecarDocumentReadResult =
  | { status: 'ready'; alignment: GrammarAlignment; document: GrammarSidecarDocument }
  | { status: 'missing' }
  | { status: 'invalid'; code: GrammarSidecarInvalidCode }
  | { status: 'unmatched'; expected: string; actual: string };
```

`readGrammarSidecar` 将 `alignment` 透传给 renderer；`projectionHash` 始终是当前投影 hash。

### 5.2 时间轴写回

`retimeGrammarSidecarForTimelineEdit`：

- 读取旧 Sidecar 时允许重锚；只有 `exact` / `retimed` 且完整覆盖当前正文行时写回。
- `partial` 或存在未覆盖额外行时返回 `skipped: 'partial'`，保留旧 JSON；下次读取仍可重锚。
- 写回前用 afterProjection 严格校验；写回后复核失败则恢复旧字节。
- 不再因块内时间倒序拒绝。

`editLyricsFile` 的 before/after 投影启用 `includeTitleLines: true`。

## 6. Renderer

- `GrammarPanelState` 的 `stale` 改为 `unmatched`。
- `isGrammarPanelEntryVisible`：`ready` / `invalid` / `unmatched` 可见。
- `grammarStatusMessage` 增加 `unmatched`。
- `GrammarSidecarPanel` 在 ready 分支显示 alignment 提示：
  - `retimed`：已按当前歌词自动对齐时间轴。
  - `partial`：部分段落无法与当前歌词对齐，仅显示可用段落。
- 不显示 hash；不把 `unmatched` 文案写成“重新生成”这类唯一出路，允许用户提供同正文 LRC。
- 歌词、译文、搜索、播放路径不改。

## 7. 生成链解耦

- `lyrics-grammar-sidecar` 的 Required Inputs 改为“任意来源的已验收双语 LRC”。
- `sakurauta-lyrics-workflow` 增加 Grammar-only 模式：
  - 若 `<song>.lrc` 已是可接受双语 LRC：跳过 Phase 1 翻译，直接 project / freeze / grammar / audit / finalize。
  - 若只有源 LRC：停止并提示先翻译；不凭空生成 learner-facing 语义。
- `lyrics-translator` 仍是默认翻译实现，但不是 Sidecar 的运行时依赖。
- 最终 `<song>.json` 自包含；分发说明只要求接收方 LRC 的正文 NFC 顺序一致，时间戳可不同。

## 8. 兼容与迁移

- 现有含 timed 标题行的 Sidecar：App 修正投影后直接 `exact`，无需重生成。
- 现有时间戳不同的 Sidecar：读取时 `retimed`，文件不变。
- 现有正文部分不同的 Sidecar：`partial` 或 `unmatched`；不会强行贴附。
- 现有 `stale` API 消费者：同步改类型与 renderer；无外部 API 兼容承诺。
- 不引入 Schema v3；`lineId` 公式不变。
- 时间轴写回只处理完整覆盖，避免生产 JSON 出现未覆盖行。

## 9. 风险与回滚

- 重锚匹配是确定性文本匹配；若用户大幅改写正文，结果会退化为 partial/unmatched，这是预期安全行为。
- 额外行的语言标注可能不准确；只影响展示，不影响块锚定。
- 放宽块时间单调与未覆盖行只作用于读取校验；生成器仍可通过 Python 严格检查覆盖与语义。
- 回滚点：
  1. 只回滚标题行 projection 修复会导致旧 `stale` 回归。
  2. 保留重锚但恢复 `stale` 状态会回到整份不可用。
  3. 删除重锚代码并保留 `allowUncoveredLines` 选项不会影响精确路径。

## 10. 验证策略

- Parser：`includeTitleLines` 单测。
- Core：重锚全量/额外行/部分/无块/非单调块/文本改动；retime 非单调。
- Desktop：真实临时 LRC + Sidecar 读取；标题行、时间戳-only、社区 songId、文件字节不变；时间轴编辑写回。
- Renderer：五态、alignment 文案、入口可见性。
- Root gate：`pnpm check:lyrics-grammar` 更新五态断言与跨仓 golden。
- Skill：`selftest.py`；`git diff --exit-code -- skills/lyrics-translator`。
