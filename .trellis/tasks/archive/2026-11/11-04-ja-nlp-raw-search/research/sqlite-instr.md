# Research — SQLite `instr()` 字面语义、Unicode 与性能

## 结论摘要

- `instr()` 是字面连续子串匹配；`%` / `_` 不会变成 LIKE 通配符。
- `lower()` 只折叠 ASCII；`instr(lower(text), lower(?))` 足以实现英文大小写不敏感，且不改变字符串长度（可安全映射 JS 偏移）。
- `instr()` 返回的是 Unicode 码点位置，不是 JS UTF-16 code unit；astral 字符（emoji）下二者不同。**DB 只用于选行，命中范围必须在 JS 侧用 `indexOf` 计算。**
- 10 万行内存库实测：`instr` / `instr+lower` 全表扫描约 13–15ms/次；7.7 万行真实库预计更低，v1 不需要 FTS5。

## 实测环境

- Node `v24.18.0`；`better-sqlite3@13.0.2`；内存库。
- 表：`song_lyrics(id, song_id, timestamp, original_text, media_kind)`。
- 10 万行，7 种文本轮换：日语 / 英语 / 中文 / 韩语 / emoji / `%`/`_` / 片假名混合。
- 每词预热 3 次、计时 20 次取平均。

## 结果

| 查询 | 命中行数 | 平均耗时 |
| --- | ---: | ---: |
| `instr(original_text, '君の名前')` | 14,286 | 13.43ms |
| `instr(original_text, '中文歌词')` | 14,286 | 13.57ms |
| `instr(original_text, '한국어')` | 14,286 | 13.45ms |
| `instr(original_text, '😀')` | 14,286 | 14.76ms |
| `instr(original_text, '%')` | 14,285 | 14.55ms |
| `instr(original_text, '_')` | 14,285 | 14.15ms |
| `instr(original_text, 'notfound')` | 0 | 13.63ms |
| `instr(lower(original_text), lower('hello'))` | 14,286 | 同量级 |
| `instr(lower(original_text), lower('HELLO'))` | 14,286 | 同量级 |

LIKE 对照：

- `original_text LIKE '%' || '%' || '%'` → 100,000 行（`%` 成为通配符）；
- `instr(original_text, '%') > 0` → 14,285 行（字面 `%`）。

## Unicode 偏移

| 表达式 | 结果 |
| --- | ---: |
| `instr('A😀B', 'B')` | 3 |
| `instr('A😀B', '😀')` | 2（码点） |
| `'A😀B'.indexOf('B')` | 3（UTF-16） |
| `'A😀B'.indexOf('😀')` | 1（UTF-16） |

结论：不能把 SQLite 的 `instr()` 位置直接用于 JS `slice()`；否则 emoji / 补充平面字符会错位。原文搜索的 `matches` 必须在 main 侧用 JS `indexOf` 生成。

## 大小写

- SQLite `lower()` 只折叠 ASCII A–Z；`Ä`、`İ`、`ß` 等不折叠。
- 产品口径：ASCII 大小写不敏感；非 ASCII 大小写按字面。文档与测试必须明确。
- JS 侧用 ASCII-only lower 计算范围，保持与 SQL 一致且不改变长度：

```ts
function asciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
}
```

## 设计含义

1. SQL：`WHERE instr(lower(original_text), lower(?)) > 0`。
2. 空查询 / 纯空白：不查库，直接返回 `[]`。
3. `%` / `_`：参数绑定 + `instr`，天然字面。
4. `matches`：JS `indexOf` + ASCII lower；返回全部非重叠范围；偏移为 UTF-16 code unit。
5. 性能门槛：10 万行夹具 p95 < 100ms；不引入 FTS5。
6. 真实 DB 性能在实现 Stage 4 用临时脚本复测；结果写 change-log。
7. NFC/NFD 不做归一化；v1 视为不同字面文本。若未来成为真实问题，再评估归一化/FTS5，不在本任务引入。
