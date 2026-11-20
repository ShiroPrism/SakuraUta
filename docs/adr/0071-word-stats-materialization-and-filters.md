# ADR-0071: 词频统计物化、首字筛选与虚拟列表

- 状态：已接受（2026-11-20）
- 相关：ADR-0013（统计口径）、ADR-0018（曲库版本缓存失效）、ADR-0038（索引族/唯一连接/HTTP-first）、
  ADR-0048（五十音页移除后的恢复落点）、ADR-0056（顶层视图状态保留）

## 背景

「歌词统计」页进入 2026-11 后有两个同时存在的问题：

1. **每一页都在重算全库。** `/api/word-stats` 的每次请求都在短生命周期 worker 内对
   `lyric_tokens` 执行 `GROUP BY base_form, pos, reading, song_id`，再归并、排序、切片。当前真实库
   932,453 条 token，实测每页 1.6–2.0s；分页只减少了传输量，没有减少计算量。
2. **加载更多重复第一页。** `wordStatsRuntime` 组装 worker 请求时没有传 `offset`，第二页实际仍从 0
   开始。

同时，页面的筛选只有语言/范围/词性/排序，缺少用户需要的首字筛选与「只出现一次」筛选；前端每次
加载更多都追加 DOM 行，长时间滚动会把上万行堆进页面。

ADR-0013 决策 6 当时以「46 万行实时聚合 < 200ms」为由决定不物化统计表。该前提已被数据规模与实测
推翻，需要显式改写这条架构决策；统计口径本身（实词默认、`base_form` 聚合、众数读音/词性、播放
队列范围、点击交互）不变。

## 决策

### 1. 三张派生表 + 一张 meta，由索引族重建

在索引库新增：

- `word_stats_by_song(song_id, lang, base_form, pos, reading, reading_initial, token_count)`：
  按歌的最小聚合事实；
- `word_stats_library(lang, pos_filter, base_form, pos, reading, initial, song_count, token_count)`：
  按六个词性口径预聚合的曲库词表；
- `word_stats_totals(lang, pos_filter, initial, total_songs, total_count, total_words)`：
  按词性口径 × 首字预聚合的汇总；
- `word_stats_meta(schema_version, built_at, source_token_rows)`：
  读路径的就绪标记与 worker 缓存版本键。

`lyric_tokens` 仍是唯一真相；这些表是可整体重建的投影。构建在 `@okashi/indexer` 内完成，
只由索引族 worker 调用；读路径不建表、不迁移、不写库。

### 2. 重建时机

- `rebuild`：总是重建；
- `index`：token 变化或 meta 缺失/版本不符时重建；
- `enrich`：`enriched > 0` 或 meta 缺失/版本不符时重建；
- `reproject`：`projected > 0` 或 meta 缺失/版本不符时重建；
- `backfill` / 纯 `import-online`：不重建。
- 在线歌单 / WebDAV 删除：短事务先删除 token 并作废 meta，再由索引族 light 任务
  `word-stats` 在 worker 内重建；主进程不同步执行 better-sqlite3 重建。

重建在 token 写入事务提交后、索引写锁释放前执行；失败整体回滚，索引任务失败，不广播
`library-updated`。`index` 在 meta 缺失时自举建表，是派生数据初始化，不是旧数据兼容。

### 3. 查询路径

- `library`：读 `word_stats_totals` + `word_stats_library`，按 `pos_filter`、`initial`、
  `singleOnly` 过滤并分页；不再回 `lyric_tokens`。
- `playlist` / `media`：读 `word_stats_by_song`，在 worker 内按 `base_form` 聚合、取众数、
  算首字、过滤、排序；结果按队列签名/媒体身份缓存。
- 统计词的语言归属由 core 的 `isWordStatsWordForLanguage` 判定：`ja` 只收含假名/汉字的词形
  （纯数字保留），`en` 只收含拉丁字母且不含日/韩文字的词形。`lyric_tokens.lang` 仍是行路由
  语种，不能直接当成日语/英语词条语言；日文混排行里的纯拉丁词因此不进入日语榜。
- 词性过滤统一用 `@okashi/core` 的 `posMatchesWordStatsFilter`，不在 SQL 里另拼 `LIKE`。
- 首字归一统一用 `@okashi/core` 的 `normalizeWordStatsInitial`，indexer/search/renderer 共用。

### 4. API

`/api/word-stats` 改为 **POST-only**，路径不变。请求新增：

- `initial`：缺省 = 全部；日语为 46 基本假名之一或 `other`；英语为 A-Z。
- `singleOnly`：缺省 false。
- `word_stats_meta.schema_version` 为 `2`；v1 或缺失时返回 `not_ready`，需要重建派生表。

响应新增 `matchedWords`（全部筛选后的词数），`totalWords` 仍表示参与汇总/占比分母的词数
（忽略 `singleOnly`）。删除 entry 的 `count` 兼容别名。`limit` 默认 500，`offset` 完整传进 worker。

### 5. 首字与单次词语义

- 日语首字按**读音**归类；片假名归一平假名，浊音/半浊音/小写假名归基本假名
  （が→か、ぱ→は、ゃ→や、っ→つ、ゔ→う），非假名归 `other`。
- 英语按词典形首字母 A-Z，大小写不敏感；不提供 `#` 分类。
- 首字筛选参与顶部汇总与占比分母；语言切换重置首字，其他筛选保留。
- 「只出现一次」= 当前范围内 `tokenCount = 1`。它只筛列表行，不改变顶部汇总与占比分母；
  开启后所有行计数为 1，最终排序退化为词形升序。

### 6. 长驻只读 worker

统计 worker 改为单例长驻：只开一次索引库只读连接（dbPath 变化时重开），单在途 + 单排队（最新
覆盖），旧结果按 requestId 丢弃，30s 超时重启，退出终止。统计 worker 仍不取索引库写锁、不参与
索引族互斥。

### 7. 虚拟列表

统计页改为固定行高 44px、可视区 ± 6 行 overscan 的窗口化列表；500 条/页，距底部约一屏预取下一页；
表头固定在滚动容器外；保留 `role=table/row/columnheader/cell` 语义。任意时刻 DOM 行数 ≤ 50。

### 8. 不做兼容

项目未发布、无用户。本次删除旧 GET 分支、`count` 别名、旧实时聚合实现、旧短生命周期 worker、
旧 `useWordStats` 前缀缓存与 offset 缺失逻辑。派生表缺失时返回 `not_ready`，界面提示重建；
不写旧库回填或双读兼容。

## 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 长驻 worker 缓存全量结果 + 索引后预热 | 首次冷加载仍 1.6–2.0s；预热不保证早于用户打开页面 |
| 客户端一次拉全量 + 虚拟滚动 | 首屏仍要全量聚合，payload 更大；分页 + 物化更稳 |
| 只物化曲库，队列/单曲实时聚合 | 500 首队列实测约 1–2s，达不到队列预算 |
| 为每个播放队列建持久化物化表 | 队列变化频繁、失效规则复杂；worker 内按签名缓存足够 |
| 继续 LIMIT/OFFSET 实时聚合，只加索引 | 现有索引下全量 GROUP BY 仍约 1.8s，不能稳定达到 150ms |
| 旧库回填/双读兼容 | 未发布、无用户；双路径会重新制造第二份真相 |

## 后果

正面：

- 曲库分页从 1.6–2.0s 降到约 20–25ms（500 行排序/序列化，真实库实测），500 首队列约 128ms，
  单曲约 1ms。
- 首字/单次词筛选成为索引化查询，不再每次全库重算。
- 列表 DOM 从线性增长降为固定窗口，长时间滚动不再堆行。

代价 / 需要接受：

- 每次 token 变更后的索引任务多约 10–15s 后台重建时间（当前真实库实测 12.5s）；重建期间
  仍按现有「重建中」状态处理。
- 新增三张派生表与约 27.6 万 / 7.1 万 / 429 行的存储；它们不含用户数据，可安全 DROP/重建。
- 旧库没有派生表时统计页必须明确提示重建，不能直接出数；这是「未发布、不做兼容」的显式选择。
- `/api/word-stats` 从 GET/POST 双形态收敛为 POST-only，调用方与测试同步更新。

## 回滚

revert 代码后 DROP `word_stats_by_song` / `word_stats_library` / `word_stats_totals` /
`word_stats_meta`，再按旧链路重建即可；`lyric_tokens` 与用户数据不受影响。

## 2026-11-20 实施补充：标题行与统计语言 cohort

- LRC 首部「标题 - 艺人」行改由 ADR-0017 的窄规则排除；这些行不再进入
  `song_lyrics` / `lyric_tokens`，也不进入任何词频榜。
- 统计词语言 cohort 见 ADR-0013 的 2026-11-20 补充；它只作用于派生表构建，不改变搜索与
  词元学习面的 `lang`。
- 本次验证需要在真实库执行一次全量 `rebuild`（标题行）并等后台 `enrich` 完成；仅增量
  `index` 不会重解析未变化的 LRC。

ADR-0072 进一步把 `Token.lang` 改为 token 自身语言。混排行中的英文词现在会以 `lang='en'`
进入英语词频；上面的统计 cohort 保留为派生表防线，不再是“日文榜排除拉丁词”的唯一机制。
