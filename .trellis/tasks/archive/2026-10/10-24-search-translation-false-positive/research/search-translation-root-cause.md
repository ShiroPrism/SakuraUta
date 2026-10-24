# 搜索误命中译文行：根因与研究记录

日期：2026-10-24

## 用户可见现象

搜索“潜在的”后：

- 左侧命中《高森奈津美 - 恋》的 01:10.37 等行；
- 右侧详情显示的是日文正文 `指の混ざり 頬の香り`，但“命中”高亮落在中文译文
  `指尖的交缠 脸颊的清香`；
- 高亮 token 是 `的`，不是“潜在”。

## 真实库取证

数据库：`data/okashi.sqlite`，配置词典：`sudachidict`。

### 查询候选

直接调用已构建的 `@okashi/jp-nlp`：

```text
潜在的
wordLayer = ["潜在的"]
candidates = ["潜在的","せんざいてき","センザイテキ","潜在","的","潛在的","潛在"]
```

双路分词：

- `routed`（zh）：`潜在` + `的`
- `jaPath`：`潜在的`（完整词）

### 检索影响

`SqliteSearchService.searchAny(candidates, { primaryTerm: '潜在的' })`：

```text
默认 limit 命中行：2141
命中歌曲组：229
真正包含“潜在的”：16 行 / 2 首
由“的”命中：2125 行 / 227 首不含“潜在”的歌
```

《高森奈津美 - 恋》：

```text
22 个命中全部是中文译文行
含假名的正文行命中：0
```

### 译文行的 token 状态

```text
143620 64.44 距離の中にある鼓動            tokens=6
143621 64.44 隔着距离跳动的心搏              tokens=0 （初次入库时被同时间戳跳过）
143624 70.37 指の混ざり 頬の香り              tokens=6
143625 70.37 指尖的交缠 脸颊的清香            tokens=7
```

`143625` 的 token 中包含：

```text
surface=的 base=的 reading=てき pos=接尾辞-形状詞的
```

说明初始去重并不能阻止译文行最终获得 token。

## 代码路径

### 1. 候选拆词进入无权重 OR

- `packages/jp-nlp/src/search-candidates.ts:154`：按归一化文本调用双路分析。
- `packages/jp-nlp/src/search-candidates.ts:203`：召回口径仅排除助詞/助動詞/記号；
  `的` 在 Sudachi 下是 `接尾辞`，因此被放行。
- `packages/jp-nlp/src/search-candidates.ts:207`：每个 token 的 `base` 直接加入候选。
- `apps/desktop/src/main/services/searchEngine.ts:165`：截断后整组交给 `searchAny`。
- `apps/desktop/src/main/services/searchEngine.ts:167`：没有区分主词与子词权重。
- `packages/search/src/index.ts:164`：SQL 对全部候选做
  `base_form IN (...) OR reading IN (...)` 的单一 OR。

`shouldPreferWholeWordSearch` 只对“无空白、≥2 个 content token 且全为動詞”的查询早退；
“潜在的”只有 1 个日文 content token，因此不触发。

### 2. LRC 译文行入库并最终分词

- `packages/lyric-parser/src/lrc.ts:71`：`parseLrcWithStats` 保留所有带时间戳行，
  不区分译文。
- `packages/indexer/src/index.ts:704`：音频分支直接使用全部 LRC 行。
- `packages/indexer/src/index.ts:847`：`buildRecordsFromTokens` 遇到同时间戳后续行时
  只跳过该轮的 token 生成，仍然写入 `song_lyrics`。
- `packages/indexer/src/index.ts:899`：每一行都会插入 `song_lyrics`。
- `packages/indexer/src/index.ts:1181`：`enrichTokens` 读取全部 `song_lyrics` 行。
- `packages/indexer/src/index.ts:1237` / `:1264`：按 `original_text` 清空并重写 token，
  译文行在此获得真实 token。
- `packages/indexer/src/index.ts:1685`：远程 LRC 投影复用同一 `buildRecordsFromTokens`，
  因此同样受影响。

### 3. 字幕路径的对照

- 视频分支在 `packages/indexer/src/index.ts:692` 只保留 `role='text'`；
- `packages/lyric-parser/src/subtitle/style-role.ts:73` 把 CN 样式族标为 `translation`；
- 字幕译文轨目前在源头上不入库，测试见
  `packages/indexer/tests/subtitle-pairing.test.ts:328`。

因此本缺陷的当前明确来源是 LRC 与远程 LRC 投影；字幕约束不能回退。

### 4. 为什么不能直接删除译文行

- `apps/desktop/src/main/services/songLibraryService.ts:514` 对音频条目读取
  `translationRow?.raw_text`；
- `apps/desktop/src/main/services/lineTokenLookup.ts:58` 明确从同时间戳行中挑“不含假名”的
  译文行；
- ADR-0033 决策 5 接受音频条目继续走 DB，视频条目才读原文件。

所以正确边界是：**保留译文行，阻断其 token**。删除行会让音频侧译文与分词面板当前行卡片回归。

## 历史规范冲突

- `docs/adr/0029-subtitle-ingestion-policy.md:85` 明说双语 LRC 的译文行“恰好也入库了”。
- `docs/adr/0033-per-token-romaji-and-subtitle-translation-display.md:18` 重复了该前提。
- 同文件 `:81` 又规定任何译文展示必须走读原文件、不得从 `song_lyrics` 找译文。

任务需要在 ADR 中把“音频 DB 译文读取”明确为受控例外，同时明确“译文行零 token”，
避免下一位维护者把当前偶然行为当成预期。

## 设计约束

1. 译文行识别必须与展示层“同时间戳分组、含假名作正文、另一条作译文”的口径一致，
   不能另造第二套判定。可抽取为 `@okashi/core` 或现有纯函数中的单一能力。
2. 不能在 `@okashi/search` 里按“是否含假名”临时过滤结果；这只会掩盖入库缺陷并破坏
   纯汉字日文正文。
3. 历史清理不能依赖 LRC mtime 变化。增量索引跳过未变歌曲，但每次索引仍然可以执行一次
   幂等的译文 token 清理。
4. 清理必须按 `(song_id, timestamp)` 分组后只清译文 `lyric_id` 的 token；
   共享 `original_text` 的正文行不得受影响。
5. enrich 应与阶段一共享同一“该行是否可索引”的判定，避免两条写入路径分叉。

## 待设计确认的技术选择

### A. “可索引正文 / 仅展示译文”判定归属

候选：

1. 放到 `@okashi/core`，供 indexer 的阶段一、enrich、历史清理、remote 投影与展示层共用；
2. 放到 `@okashi/lyric-parser`，但 enrich 只读取 DB，不持有原始顺序，难以判断；
3. 在 indexer 内新增数据库辅助列（如 `is_translation`）持久化角色。

倾向 1：不新增 schema；但 enrich 只有 `song_lyrics` 行，必须按 `(song_id, timestamp)`
恢复分组顺序。当前 `song_lyrics` 用自增 `id` 保持原始插入顺序，可以按 `id` 排序重建组内顺序。
需要确认该顺序在所有写入路径稳定（upsert 逐行插入，remote 投影同样按文件顺序）。

方案 3 最确定，但会新增列、迁移和所有读路径兼容面；本任务优先避免 schema 扩张。

### B. 搜索误召回的修复层级

候选：

1. 在 `buildSearchCandidates` 中不把单字/助词类 token 加入候选；
2. 在 `searchEngine` 保留全部候选但分级查询，整词有结果时只返回整词层；
3. 在 `SqliteSearchService` 新增候选权重/必需词约束。

倾向 2：它能保持“整词优先”已有语义，同时不删除 `wordLayer` 的有效命中；但需要在
整词命中不足时决定是否回退到子词层。ADR-0039 要求召回编排单一实现，因此若采用分级查询，
应把分级数据从 `buildSearchCandidates` 结构化返回，而不是在 desktop/CLI 各写一份。

候选 1 简单，但会改变所有查询中“单字有效子词”的召回，例如用户明确搜索 `的`；
需要对纯单 token 查询保留原行为。

## 现有测试覆盖缺口

- `tests/check-search-recall.mjs` 词表没有“潜在的”这类“完整词 + 低信息量拆词”探针。
- `packages/search/tests/*` 验证了候选命中与排序，但没有“整词优先不应被子词淹没”的用例。
- `packages/indexer/tests/indexer.test.ts` 的 `enrichTokens` 用例没有双语同时间戳行。
- `subtitle-pairing.test.ts` 只覆盖字幕路径，不覆盖 LRC 译文 token。
- 远程投影测试未断言 `tlyric` 合并后译文行零 token。
