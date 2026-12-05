# 歌词学习包语法契约（Schema v4）

## 1. 适用范围

本地音频的 `.suta` 同时提供 LRC 和语法分析。普通 `.lrc` 返回 `missing`。语法契约故障由 main/core 隔离，歌词和播放继续消费外层已校验的 LRC。决策见 [ADR-0084](../../../docs/adr/0084-suta-grammar-v4-compact-projection.md)。

## 2. 接口

- `parseSutaContainer(rawText)` 校验容器，返回 LRC、`rawGrammar`、供播放使用的规范化 `audioSources` 及供写回使用的 `rawAudioSources`。
- `validateGrammarAnalysisV4(value)` 校验持久化结构与引用。通过后将 `value` 传给 `anchorGrammarAnalysisToLrc({ analysis, projection })`。
- `GET /api/lyric-grammar?songId=…` 返回 `GrammarSidecarResult`，renderer 只消费该结果。
- 离线迁移入口为 `python -X utf8 <skill>/scripts/migrate_v3_to_v4.py <文件或目录> [--dry-run] [--backup-dir <目录>]`。

## 3. 持久化与补水

- 顶层固定顺序为 `schema` → `formatVersion` → 可选 `audioSources` → `lrc` → `grammar`。文件为 UTF-8 无 BOM，LF 结尾。LRC 每条四空格缩进，语法和音源各占紧凑单行。
- `grammar` 仅接受 `schemaVersion: 4`。持久化的 `source` 含 `sourceLanguages`、`lineCount` 和 `contentHash`。正文在 `lrc`，片段只存 `{ lineId, start, end }`。每个片段范围为 Unicode 码点 `[start, end)`，跨行后续片段从 0 开始。
- 行 ID 以 1 为起点，格式为 `l_001` 等。哈希输入由 `sakurauta-lrc-content-projection-v3`、行数、NFC 正文序列按 LF 连接。投影沿用 ADR-0017，排除元数据、空行、署名和同时间戳译文。
- `HydratedGrammarAnalysisV4` 包含补水的行、片段 `text` 和段落起止时间。段落起止为成员行时间的最小值和最大值。精确重复按 NFC 比较，最短 8 个码点。
- 保存时间轴使用 `serializeSutaBundle`。从 `rawAudioSources` 保留原始平台数组和字符串，从 `rawGrammar` 保留磁盘语法。

## 4. 状态矩阵

| 场景 | HTTP 结果 |
| --- | --- |
| 行数和哈希一致且片段有效 | `ready`，`alignment: 'full'`，`unmatchedLineCount: 0` |
| v1、v2 或 v3 | `invalid/unsupported-schema-version` |
| v4 结构错误或正文范围、语义引用错误 | `invalid/schema-invalid` 或 `invalid/reference-invalid` |
| 正文行数或哈希不同 | `unmatched`，附 `expected` 和 `actual` |
| 普通 LRC | `missing` |
| 视频、非 LRC 或远程输入 | `unsupported` |

## 5. 常见输入

- 仅修改时间轴，新的时间进入内存结果。仅修改同时间戳的译文，正文哈希保持一致。
- 修改正文或删去全部正文，合法的 v4 分析返回 `unmatched`。
- 格式正确但实际越界的码点区间在锚定时返回 `reference-invalid`。

## 6. 回归断言

- `pnpm check:lyrics-grammar --generator-dir <skill>` 比对两端 Schema、行 ID、内容哈希、Unicode 切片和序列化字节。
- 桌面时间轴测试覆盖补水后的新版时间、原始音源键和空数组保留、撤销恢复原始字节。
- 生成器 `selftest.py` 覆盖旧版拒收、作者文本选择器、迁移预演、备份、异常跳过和重复执行。

## 7. 写入示例

```ts
serializeSutaBundle({ lrc: editedLrc, grammar: container.rawGrammar, audioSources: container.rawAudioSources });
```

把补水对象作为 `grammar` 写回会引入行、时间和片段原文，使持久化校验失败。用规范化音源对象写回会丢失已有空平台键。

## 8. 简中学习文本的繁中显示

- `GrammarSidecarPanel` 在 `shouldConvertSimplifiedContent.value` 为真时请求繁中展示投影。`buildGrammarPanelPresentation` 仅转换明确标注简中（`zh-CN` 或 `zh-Hans` 系列）的内容。
- 白名单覆盖拼接后的段落释义、可见备注、短语解释和义项、关系与语法说明、不确定性说明及有文字含义的标签。释义先应用 occurrence override 并拼接 `textBefore`，再整句转换。仅转换能确认属于学习者说明的候选项。
- 明确引用、已知正文片段及难以拆分的假名或谚文混合片段保留原样。无标记且无法与正文对应的纯汉字日语仍有歧义。
- 分析缓存和补水结果保留原始内容。时间、ID、`contentHash`、片段原文、offset、机器标签和未知扩展沿用现有契约。切换转换时保留当前段落浏览位置和播放同步。
