# ADR-0084 — 歌词学习包采用紧凑语法 Schema v4

- 状态：已接受（2026-12-04）
- 相关：[ADR-0017](./0017-lyric-text-ingestion-filter.md)、[ADR-0078](./0078-lyrics-grammar-v3-content-only.md)、[ADR-0079](./0079-suta-lyric-study-bundle.md)

## 背景

Schema v3 在 `.suta` 的 LRC 之外再次保存整行正文、逐行指纹和片段原文。深层 JSON 缩进进一步扩大文件。生成器也会把逐行指纹交给分析与审计流程，增加输入体积。

## 决策

1. 外层保留 `sakurauta.lyric-study-bundle` 和 `formatVersion: 1`。按 `schema`、`formatVersion`、可选 `audioSources`、`lrc`、`grammar` 顺序输出 UTF-8 无 BOM，使用 LF 并保留末尾换行。LRC 每条缩进四空格独占一行，方便审查时间轴和译文。音源对象与语法分析各占一行紧凑 JSON。写回使用已校验的原始音源映射，保留已有平台键、空数组及非空字符串的原值。空对象可省略。
2. 内嵌语法仅接受 v4。v1、v2、v3 返回 `unsupported-schema-version`。v4 删除 `grammar.lines`，片段持久化为 Unicode 码点半开区间 `{ lineId, start, end }`。继续沿用 ADR-0017 投影、原有内容哈希与行 ID 公式。
3. 读取端校验结构，再以当前 LRC 的 `lineCount` 和 `contentHash` 精确锚定。正文不匹配返回 `unmatched`。内容匹配时校验片段边界、短语原文、重复语义与意义覆盖，并在内存恢复片段文字、行时间和段落起止时间。结果为 `ready/full`。保序 LCS 与 `partial` 提示退场。时间轴和译文修改继续复用同一份分析，只要正文投影保持一致。
4. 生成器的双语中间产物升级为 v2，保留整首内容哈希。作者仍可用 `{ lineId, text }` 指定片段。生成器解析后写入区间，审计时通过冻结双语正文取得片段文字。隔离证明维持独立的 v3 契约。
5. `migrate_v3_to_v4.py` 是旧版文件的离线入口。它核对旧版正文、指纹和片段切片，校验转换结果及序列化往返，再原子替换。先用 `--dry-run` 盘点，用 `--backup-dir` 保留原始字节。旧版逐行语言标注随 `lines` 退场，可从备份取回。

## 验收

- Python 与 App 对同一测试向量产生一致的序列化字节。
- 原地迁移 1,378 份合法文件，Python 校验全部通过，App 全部返回 `ready/full`。9 份已有异常逐字节保留。
- 日语主目录顶层从 105,927,915 字节降至 39,190,017 字节，减少 63.00%。备份与原件哈希逐份一致。
