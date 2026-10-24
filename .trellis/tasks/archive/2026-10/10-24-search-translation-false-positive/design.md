# 设计：修复搜索误命中译文行

## 1. 问题拆解

两处缺陷必须分别修复，且不能用一层掩盖另一层：

1. 查询侧把“潜在的”拆成 `潜在 / 的`，并把 `的` 作为等权候选，导致召回面从 16 行扩大到
   2,141 行；
2. 索引侧把双语 LRC 的译文行当成正文补 token，使译文句可被任意词检索。

只在查询侧压缩候选，译文行仍会被其他单字/短词查询命中；只清理索引，搜索“潜在的”仍会
因为 `的` 带进 227 首无关歌曲。两者都修，才能满足 AC1/AC2。

## 2. 边界与职责

### 2.1 `@okashi/core`：正文/译文角色判定单一来源

展示层已有“同时间戳分组 → 含假名者作正文 → 另一条作译文”的口径，但实现分别在：

- `apps/desktop/src/main/services/fileResolver.ts` 的 `buildLyricsEntries`；
- `apps/desktop/src/renderer/utils/lyricLines.ts` 的 `buildDisplayLyricLines`。

索引器需要同一判定来阻断译文 token。为避免三份分叉，新增一个**纯函数**到
`packages/core/src/lyric-text.ts`（导出经 `packages/core/src/index.ts`）：

```ts
export interface TimedLyricLineLike {
  time: number;
  rawText: string;
}

/** 同一时间戳的一组歌词行，哪些属于正文、哪些只作为译文展示。 */
export function classifyTimedLyricLines<T extends TimedLyricLineLike>(
  lines: readonly T[]
): { text: T[]; translation: T[] };
```

规则（与现有展示口径逐字一致）：

- 按 `time.toFixed(3)` 分组；
- 组内优先选含假名（`[\u3040-\u30ff]`）的第一条为正文；
- 若组内没有含假名行，第一条为正文；
- 其余不含假名的行是译文；
- 含假名的非首条是否存在？现有实现只选**第一条含假名行**作正文，其余行中
  “不含假名”的才是译文；含假名的额外行不是译文，但当前语料形态不出现。
  `classifyTimedLyricLines` 返回 `text` 时应包含所有非译文行，保持“只有明确判为译文的行
  才零 token”的保守边界，避免误删纯汉字日文正文。

**为什么不新增 `is_translation` 列**：

- 需要 schema 迁移、旧库回填、远程投影/客户端读路径全部兼容；
- 判定口径已经存在于展示层，抽取纯函数即可复用；
- `song_lyrics.id` 的自增顺序保留了同组插入顺序，足以重建分组。

**为何不在 `@okashi/search` 过滤**：搜索层拿不到“原始行角色”的稳定信息，且按是否含假名
过滤会误伤纯汉字日文正文，违反 ADR-0010。

### 2.2 `@okashi/indexer`：阶段一、enrich、历史清理共用判定

#### a. 阶段一 `buildRecordsFromTokens`

当前对同时间戳后续行只 `continue` 跳过本轮 token，但仍写行。改为：

- 先按 `(songId, time)` 的顺序对整个 `lines` 调 `classifyTimedLyricLines`；
- 仍为每一行写哨兵 `IndexRecord`（保持 `song_lyrics` 行与展示译文读取）；
- 仅为 `text` 集合中的行写 token records；
- 删除/改写 `searchableTimestamps` 的“首行即正文”假设。它的去重仍可用于
  `duplicateTimestampLineCount` 诊断，但不能再决定 token 归属。

注意 `lines` 的顺序就是解析文件顺序；分组内 `classifyTimedLyricLines` 按传入顺序决策。

#### b. `enrichTokens`

当前读全部 `song_lyrics` 并按 `original_text` 回写 token。改为：

- 同时读取 `id, song_id, timestamp, original_text`；
- 按 `song_id` 分组，再按 `timestamp` 分组；组内按 `id` 升序恢复插入顺序；
- 用同一条 `classifyTimedLyricLines` 得到可索引的 `lyric_id` 集合；
- 只对这些行执行 `line_token_cache` 查询、分词、`DELETE + INSERT`；
- 译文行的既有 token 也要显式 `DELETE`（幂等收敛）；
- 缓存 key 仍只由文本/路由/词典决定，不因角色不同而分裂缓存。

实现上建议先构建 `indexableLyricIds: Set<number>`，再让缓存 key 映射只覆盖这些行的 original。
共享 `original_text` 时，译文行与正文行可能同文；必须按 `lyric_id` 决定是否写 token，
不能按 `original_text` 全局判定。

#### c. 历史数据收敛

即使 LRC mtime 未变，`index()` 也必须清理已有译文 token。把清理作为增量索引的
**每次固定收尾步骤**（在 `changedSongs` 处理完成后、返回 summary 前）：

- 对全库 `song_lyrics` 按 song + timestamp 分组；
- 选出译文 `lyric_id`；
- `DELETE FROM lyric_tokens WHERE lyric_id IN (...)`；
- 单事务、分批、幂等；只删 token，不删行。

`rebuild` 会从零写，阶段一已保证译文零 token，无需重复清理；但可复用同一清理函数作为
防御式收尾（成本可控时）。`reprojectRemoteLyrics` 同理走 `buildRecordsFromTokens`，首投影即正确；
已有投影若需收敛，后续 `enrich` 的清理会覆盖。

**清理必须走写连接与索引任务锁**：在 `indexUnlocked` / `rebuildUnlocked` / `enrichTokensUnlocked`
内部复用同一个已打开的 `Database`，不得调用 `indexDb` 只读路径，也不得在查询/展示路径顺手写库。
`index()` 的清理发生在 `withIndexWriteLock` 已持有期间；若单独暴露维护入口，也要走同一锁。
清理函数返回删除行数，供日志/诊断使用，但不得改变既有 summary 形状。

**性能约束**：全库 77k 行，按 `id` 顺序扫描与分组在内存中完成，一次 `DELETE ... IN`
不能超过 SQLite 参数上限。按 chunk（如 500 个 lyric id）执行，复用现有 chunk 风格。
同一 `song_id + timestamp` 的分组按 `id` 升序恢复插入序；跨歌曲不共享顺序。
删除前先算完整个待删 id 集合，避免边删边 Query 产生的迭代失效。

#### d. 解析层是否过滤 LRC 译文行

**不在 `parseLrcWithStats` 过滤**。理由：

- 解析器不知道“哪个语言是正文”，只有同时间戳配对与展示口径能判定；
- 音频侧译文读取依赖这些行继续入库；
- 在解析层删行会改变 `song_lyrics` 行数、展示与远程投影行为。

角色判定放在索引写入/富化边界，符合“解析层保留原貌、入库层决定可检索性”的分工。

### 2.3 查询侧：单正文词优先查“窄候选”，无命中再回退

目标：`潜在的` 的召回不让 `的` 这类**单字扩展**混入；但纯单字查询 `的`、合法多词查询
`夢の中` / `食べて寝る`、形态变化查询 `押し寄せる` 仍保持现有召回。

**不能采用“整词层有命中就只返回整词层”**：`押し寄せる` 的整词层可能有命中，但同曲中
`押し寄せた` 的 token base 也是 `押し寄せる`；若整词层只有某个原文 token 命中，就会错误
排除其他合法形态。设计改为“窄候选优先”，窄候选仍包含所有非单字候选与读音/变体：

1. `buildSearchCandidates` 的返回增加一个 `narrowCandidates`（或等价结构化字段）：
   - 与现有完整 `candidates` 相比，只去掉**由单个字 token 派生**的候选；
   - **不能按候选字符串长度过滤**：`爱 → 愛`、`风 → 風`、`梦 → 夢`、`铁 → 鐵/鉄`
     是有效的跨形查询，单字查询必须保留 `wordLayer` 与汉字变体；
   - 判定“单个字 token”时看分析出的 token（`[...token.base].length === 1`），而不是最终
     候选的字符数；
   - `wordLayer` 中的候选、双字以上 token base、reading / kana 变体、汉字变体全部保留；
   - 插入序不变，仍由调用方按预算截断；
   - 该字段不改变现有 `candidates` / `wordLayer` 数组，因此 golden 零变化。
2. `executeSearch` 只有当以下条件全部成立时才先查 `narrowCandidates`：
   - 输入无空白；
   - 归一化输入长度 > 1；
   - `analyzed` 的日文主路径恰有 **1 个 content token**（`isRecallContentPos`）。
3. `narrowCandidates` 查询：
   - 有命中 → 返回窄候选结果；
   - 零命中 → 回退现有完整候选（32 预算）。
4. 既有 `shouldPreferWholeWordSearch`（全动词多 token 早退）保持原样，且排在窄候选逻辑之前。
5. 纯单字输入（`的`、`爱`、`风`、`梦`、`铁`）不满足长度 > 1，直接走完整候选，
   行为不变；不能因为“去掉单字候选”把单字跨形查询清空。
6. `夢の中` / `食べて寝る` 的主路径 content token ≥ 2，不走窄候选，行为不变。
7. `押し寄せる` 主路径只有一个 content token，会走窄候选；窄候选保留其读音、假名、
   動詞変形（若该 flag 开启）等所有非单字候选，因此形态召回不回归。

**为什么不是直接在 builder 里删单字候选**：

- 用户明确搜索单字时仍需要它；
- 删除会改变所有查询的候选 golden，且无法表达“窄候选无命中时回退”的动态行为；
- ADR-0039 已把调用方控制流（整词优先）留在 `executeSearch`，这是既有边界。

**对 CLI 的影响**：CLI 的 `handleSearch` 也有自己的候选消费逻辑。为保持“召回编排单一实现”，
若 CLI 同步此策略，则把“是否使用窄候选”抽成 `buildSearchCandidates` 返回的策略字段或
一个纯函数，两处共用。不要在 CLI 再写一份判定。

**真实库验证**：

- `潜在的`：窄候选保留 `潜在的 / 潜在 / せんざいてき / 潛在的 / 潛在`，去掉由
  `的` token 产生的 `的`；不得出现 `的` 带来的 2,125 行。
- `的` 与单字跨形查询 `爱/风/梦/铁`：单字输入，行为不变。
- `食べて寝る`：既有全动词早退分支仍命中。
- `夢の中`：两个 content token，不走窄候选。
- `押し寄せる`：窄候选保留形态/读音候选，`押し寄せた` 仍命中。
- `可愛い / かわいい`：读音候选与整词层行为不回归。

## 3. 数据流

```text
LRC/字幕/远程 LRC
  → parseLrcWithStats / parseSubtitle（保留原文行）
  → 按 song + time 分组
  → classifyTimedLyricLines（core）
      ├─ 正文行 → song_lyrics + lyric_tokens
      └─ 译文行 → song_lyrics（仅供展示），零 lyric_tokens
  → enrichTokens（同一判定，只给正文补 token）
  → searchAny（只查 lyric_tokens）→ 搜索/词频只看到正文
  → 展示层（fileResolver / buildLyricsEntries）仍可读取译文行
```

## 4. 兼容与迁移

- 无 schema 变更；旧库启动后首次 `index()` 或 `enrichTokens()` 会执行幂等译文 token 清理。
- `song_lyrics` 行数与时间戳保持不变，视频字幕路径行为不变。
- 音频侧 `/api/line-tokens` 继续从 `song_lyrics` 找同时间戳“不含假名”行作译文；
  该行仍在库中，因此 `translationText` 不回归。
- 纯汉字日文正文（如 `蟻!? 梨!?`）不得被误判为译文：`classifyTimedLyricLines` 只把
  “组内已有含假名正文时的不含假名行”或“无假名组中的非首条”判为译文；
  无假名组首条始终保留为正文。

## 5. 测试设计

### 5.1 core

- `classifyTimedLyricLines`：含假名正文 + 中文译文；两行都无假名；三行组；
  乱序输入；空组。
- 与现有展示实现一致性：同一夹具经 `buildDisplayLyricLines` 与 core 判定，译文集合相同。

### 5.2 indexer

- 双语 LRC：原文行 token > 0、译文行 token = 0、两行都在 `song_lyrics`。
- `enrichTokens`：先伪造译文行 token，再运行，断言被清空且正文 token 保留。
- 增量索引：先构造旧库/旧 token，再 `index()`（LRC mtime 不变），断言清理生效。
- 同 `original_text` 的正文/译文行：只清译文 `lyric_id`，正文 token 不变。
- 远程投影：`tlyric` 合并后的 LRC 投影，译文行零 token。
- 清理前后 `song_lyrics` 行数不变，只有 `lyric_tokens` 差异。
- 只读查询路径不触发清理（清理只发生在写任务内）。

### 5.3 search / desktop

- `searchEngine`：整词层有命中时不回退完整候选；整词层无命中时回退。
- 真实库形态夹具：`潜在的` 不得命中只有 `的` 的行。
- 单字 `的` 仍可命中正文中的 `的`。

### 5.4 golden

- 若 `buildSearchCandidates` 的返回结构新增字段但不改变 `candidates` / `wordLayer`，
  golden 应零变化；
- 若改变候选数组，按 ADR-0039 独立 commit 更新 golden，并在 change-log 说明
  “潜在的”行为变化。

## 6. 风险与回滚

| 风险 | 缓解 |
| --- | --- |
| 纯汉字日文正文被误判为译文 | 只删“明确译文”集合；无假名组首条保留；加视频中文/纯汉字日文夹具 |
| 音频译文展示回归 | 不删 `song_lyrics` 行；加 `/api/line-tokens` 相关测试 |
| 全库清理过慢或锁持有过久 | 分批 + 单事务短写；清理在索引任务内执行，遵循单任务互斥 |
| 窄候选导致合法子词查询漏召回 | 按 token 而非字符串长度识别单字；只对“无空白、长度 > 1、单个 content token”启用；无命中回退完整候选；加多词/形态/单字跨形查询回归 |
| golden 被误改 | 不改现有 `candidates` 数组；若必须改，单独 commit 并人工审阅 |

回滚点：

1. core 判定函数与 indexer 写入隔离：可先回滚 indexer，不影响展示。
2. 历史清理单独函数：可临时禁用而不回滚 schema。
3. 查询窄候选改动与索引改动分开 commit，避免互相掩盖。
