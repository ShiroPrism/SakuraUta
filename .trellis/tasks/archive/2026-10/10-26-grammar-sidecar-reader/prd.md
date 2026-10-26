# 歌词语法 Sidecar：核心类型、读取与确定性校验

## Goal

在 SakuraUta 中实现本地 LRC 同名 JSON 的发现、共享类型、运行时校验和 HTTP 读取接口；不新增索引表、不生成分析内容、不改写 LRC。

## Requirements

- 仅对 `media_kind = audio` 且 `text_path` 扩展名为 `.lrc` 的条目工作。
- 使用现有 `resolveTextPath` / `resolveSongMediaKind`；不自行打开数据库。
- sidecar 路径由 `text_path` 推导：同目录、同 basename、`.json`。
- 读取必须限制文件大小、只接受 UTF-8、拒绝符号链接逃逸。
- 必须校验 Schema v1。
- 必须重新构造当前 LRC 的原文投影，并比较 `lrcProjectionHash`。
- 必须校验行身份、`sourceOrder`、`timeMs`、文本指纹、Unicode code point 范围、引用完整性。
- 必须返回 `ready` / `missing` / `unsupported` / `invalid` / `stale`。
- HTTP handler 只做 transport；业务规则在 service。
- 响应不暴露绝对路径、内部堆栈或原始错误文本。
- 不新增 JSON 到索引库的内容表。

## Acceptance Criteria

- [ ] 合法本地 LRC + 合法 sidecar → `ready`。
- [ ] 无 sidecar → `missing`，不是 500。
- [ ] 视频、字幕、远程曲目 → `unsupported`。
- [ ] 非法 JSON / Schema 错误 → `invalid`。
- [ ] 原文、时间轴或顺序变化 → `stale`。
- [ ] 仅 LRC 译文变化 → 仍为 `ready`。
- [ ] 重复歌词、同时间戳多行、emoji、组合字符均能正确校验。
- [ ] 不存在仅按行号或裸时间戳的匹配路径。
- [ ] handler 不包含数据库访问。

## Notes

- 实现前必须冻结 Schema v1 与 hash 规范化。
- 实现前应修复 `/api/song-lines` 的稳定排序和 `lineTokenLookup` 的正文选择口径漂移，否则 sidecar 行关联会与现有展示不一致。
- JSON 解析与校验只有一份实现；renderer 不重复校验文件。
