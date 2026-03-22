# @okashi/search

`@okashi/search` 负责把查询词转换为 SQLite 命中结果，并输出统一的歌词命中结构（`SearchHit[]`）。

## 当前搜索逻辑（2026-03）

### 1) 输入与归一化

- 上游（desktop backend）会先做输入归一化（含 WanaKana 罗马音转假名）。
- `searchAny(terms)` 内会：
  - 去重、去空白；
  - 限制最多 16 个候选词；
  - 对候选词执行受控词典扩展（见下文）。

### 2) 受控词典扩展（JMDict）

扩展目标：补足 `かな/漢字` 双向召回，但避免误扩展。

策略：

1. 从 `jmdict` / `jmdict_examples` 表读取可用词列（`japanese/kanji/kana`）。
2. 用 `LIKE` 先召回候选行；
3. **仅当该行分裂后的词项中包含“精确输入词项”时，才采纳该行扩展**；
4. 若输入词包含汉字，则跳过纯假名扩展词项（防止 `仕込む -> しこむ` 引发误召回）。

### 3) SQLite 查询方式

核心查询对 `lyric_tokens` 做并集匹配：

- `lt.base_form IN (...)`
- `lt.surface IN (...)`
- `lt.reading IN (...)`

其中 `base_form` 是词根精确匹配，不做 `%term%` 包含匹配。

### 4) 结果组装

- 先按命中 lyric 行收集元信息（`song_id/timestamp/original_text`）；
- 再批量回查整行 token；
- 为每个 token 标记 `matched`；
- 命中的 `base_form` 可附带 `jmdict` gloss（若可用）；
- 最终按“命中数优先、歌曲 ID、时间”排序输出。

## 与 desktop 的协作约定

- desktop 在上游负责：
  - 词法分析（Kuromoji）
  - 候选生成（含受控动词 `た/て` 形补充）
  - 按歌曲聚合 API 响应
- `@okashi/search` 负责：
  - 候选扩展与命中检索
  - token 命中标注与排序

## 关键回归词例

每次调整召回/精度建议至少回归：

- `仕込む`：不得误命中 `差し込む/射しこむ`
- `押し寄せる`：应可命中 `押し寄せた`
- `騙す` 与 `だます`：双向召回基本一致

## 构建

```bash
pnpm --filter @okashi/search build
```
