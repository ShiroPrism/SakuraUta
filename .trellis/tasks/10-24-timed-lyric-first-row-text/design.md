# 设计：同一时间戳首行固定正文

## 1. 领域规则

同一时间戳的分组只有一个正文：

```text
group[t] = [line0, line1, ...]   // 调用方按入库顺序 / 文件顺序传入
正文 = line0
译文 = line1...
```

这是对 ADR-0029/0033 旧口径“含假名者作正文”的修订。依据：

- `mergeTranslation` 明确把主歌词行放在前、译文行放在后；
- 字幕解析层对同时间戳正文轨先合并，`timedCandidates` 的 `text` 行仍排在译文前；
- 真实库存在 99 组“正文与译文都含假名”的组合，字符启发式会稳定误判。

## 2. core 实现

`packages/core/src/lyric-text.ts`：

```ts
export function classifyTimedLyricLines<T extends TimedLyricLineLike>(
  lines: readonly T[]
): { text: T[]; translation: T[] } {
  // 按 timedLyricGroupKey 分组，保留索引
  // 每组 index 0 → text；其余 → translation
}
```

删除 `KANA_CHAR_PATTERN` 与找“第一条含假名行”的分支。
`timedLyricGroupKey` 不变（毫秒键）。

## 3. 展示层

### 3.1 main fileResolver

`buildLyricsEntries` 改为：

```ts
const primary = group[0];
const translation = group[1]; // 只取第一条译文，与当前返回形状一致
```

`translationText` 仍只返回一条字符串；不做数组扩展。

### 3.2 renderer lyricLines

`buildDisplayLyricLines` 同样使用 `group[0]` 作为 primary、`group[1]` 作为 translation。
`endTime` 仍取组内 max；`rubyText` / `romajiText` 只取 primary。

### 3.3 字幕

- 视频入库：`parseSongForIndex` 先 `.filter(role === 'text')`，规则不变；
- 视频展示：`timedCandidates` 已按解析顺序（正文合并行先于译文）产生，因此第 1 条为正文；
- 若真实字幕出现译文行排在正文前，`parseSubtitle` 的 `timedCandidates` 顺序由
  `mergeSameTimestampTextLines` 保持原文件顺序 —— 需要测试钉住“同时间戳正文合并后仍排在译文前”。
  若发现字幕排序不满足，则在 `parseSubtitle` 构建 `timedCandidates` 时把 `text` 排到同组前，
  但**不改变 `lines` 诊断顺序**。

## 4. 索引与历史清理

`classifyStoredLyricRows` 与 `buildRecordsFromTokens` 已调用 core 判定，无需改调用形状；
行为自动变为“第 1 条正文”。

- 阶段一：`song_lyrics` 全行保留；只有第 1 条写 token。
- enrich：只富化第 1 条 lyric_id；其余显式清 token。
- `pruneTranslationTokens`：清理所有同组第 2 条及以后的 token。
- 全部沿用现有写锁与事务边界，无 schema 变化。

## 5. 风险

| 风险 | 缓解 |
| --- | --- |
| 旧 LRC 译文行排在正文前 | 规则明确以“入库顺序”为准；`mergeTranslation` 与平台导入保证主行在前。真实库抽样验证 |
| 字幕译文行排在正文前 | `parseSubtitle` 的 `timedCandidates` 排序加测试；必要时只在候选层调整 |
| 多正文轨（同时间戳双人字幕） | 解析层已合并成一条 `text`，不会出现多条正文 |
| 旧库历史 token | 增量索引/重建收尾自动清理；真实库副本验证 |

## 6. 测试

### core

- 日文正文 + 含假名中文译文：第 2 条判译文。
- 中文正文 + 日文译文：仍第 1 条正文（规则不看字符）。
- 单行、空组、多行组、毫秒浮点尾差。

### indexer

- 目标行 `希代の鬼才...` / 中文译文：中文 token 0。
- 既有双语 LRC、enrich 清理、增量清理、远程投影用例保持全绿。
- 共享 `original_text` 的正文/译文按 lyric_id 区分。

### desktop

- `buildDisplayLyricLines`：第 1 条为 primary，第 2 条翻译。
- `buildLyricsEntries`：同口径。
- 字幕 `timedCandidates` 顺序断言。

### 真实库副本

- `remote:netease:1952525605` 45.482：中文行 13 → 0，日文行 10 保留。
- 全库译文 token 进一步下降，行数不变。
