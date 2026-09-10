# @okashi/search

`@okashi/search` 负责把查询词转换为 SQLite 命中结果，并输出统一的歌词命中结构（`SearchHit[]`）。

## 当前搜索逻辑（2026-09）

### 1) 输入与归一化

- 上游（desktop backend）会先做输入归一化（含 WanaKana 罗马音转假名）。
- `searchAny(terms)` 内会：
  - 去重、去空白；
  - 限制最多 16 个候选词。

### 2) SQLite 查询方式

核心查询对 `lyric_tokens` 做并集匹配：

- `lt.base_form IN (...)`
- `lt.surface IN (...)`
- `lt.reading IN (...)`

其中 `base_form` 是词根精确匹配，不做 `%term%` 包含匹配。

### 3) 结果组装

- 先按命中 lyric 行收集元信息（`song_id/timestamp/original_text`）；
- 再批量回查整行 token；
- 为每个 token 标记 `matched`；
- 最终按“命中数优先、歌曲 ID、时间”排序输出。

### 4) 词频统计

- `wordStats()` 按 `base_form` 聚合 `lyric_tokens` 计数；
- 词性与读音都取众数；
- `totalCount` / `totalWords` 不受 `limit` 影响。

## 与 desktop 的协作约定

- desktop 在上游负责：
  - 词法分析（Lindera / `@okashi/jp-nlp`）
  - 候选生成
  - 按歌曲聚合 API 响应
- `@okashi/search` 负责：
  - 命中检索
  - token 命中标注与排序
  - 词频统计聚合

## 关键回归词例

每次调整召回/精度建议至少回归：

- `仕込む`：不得误命中 `差し込む/射しこむ`
- `押し寄せる`：应可命中 `押し寄せた`
- `騙す` 与 `だます`：双向召回基本一致

## 构建

```bash
pnpm --filter @okashi/search build
```
