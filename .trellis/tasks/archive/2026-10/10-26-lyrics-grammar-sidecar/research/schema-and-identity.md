# Research: Schema and Identity

- Query: How should sidecar reference lyrics stably?
- Scope: internal
- Date: 2026-10-26

## Findings

- `song_lyrics` 允许同一 `song_id` + `timestamp` 存在多行（`packages/indexer/src/index.ts:1435`）。
- 同一时间戳第 1 条是正文，其余是译文（`packages/core/src/lyric-text.ts:76-111`）。
- `song_lyrics.id` 在增量索引 / rebuild 中会重建（`packages/indexer/src/index.ts:609`、`:453`）。
- `/api/song-lines` 当前未显式按 id 稳定排序（`apps/desktop/src/main/services/songLibraryService.ts:86`）。
- `lineTokenLookup` 仍按含假名挑正文，与展示口径有漂移（`apps/desktop/src/main/services/lineTokenLookup.ts:53`）。

## Decision

- 行身份使用 `songId + timeMs + sameTimestampOrdinal + role + NFC(text)`。
- Sidecar 带 `lrcProjectionHash`；只覆盖原文行投影。
- 字符范围按 Unicode code point 定义，不用 JS UTF-16 code unit。
- 不存 `song_lyrics.id`。

## Caveats

- 必须在实现前修复展示查询与 token lookup 的正文选择漂移。
- Hash 算法、字符串分隔与版本必须冻结并有测试向量。
