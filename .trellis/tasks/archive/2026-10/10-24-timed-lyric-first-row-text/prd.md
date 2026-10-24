# 同一时间戳首行固定正文

## Goal

把正文/译文判定统一为硬性规则：**同一时间戳分组内第 1 条固定为正文，其余为译文**。
修复含假名的中文译文被当作正文分词、从而被搜索结果命中的问题。

## Background

### 现场

网易云在线歌词 `remote:netease:1952525605`（ドクター=ファンクビート）的
`remote_tracks.lyric_lrc` 是平台主歌词 + `tlyric` 按同时间戳合并后的文本，主行在前、译文在后：

```text
[00:45.482] 希代の鬼才の素敵なこの大・天・才！
[00:45.482] 绝代的鬼才的极好的我这个大・天・才！Get on!
```

`mergeTranslation` 的顺序正确；问题在 `classifyTimedLyricLines` 当前离线口径
“组内含假名的第一条为正文”。中文译文保留了 `の`/`この` 等假名，导致两行都被判为正文：

```text
125320 希代の鬼才の素敵なこの大・天・才！        tokens=10
125321 绝代的鬼才的极好的我这个大・天・才！Get on!  tokens=13
```

搜索“潜在的”时，候选 `的` 命中中文译文，形成用户看到的误命中。

### 影响范围

真实库中有 **99 组**“正文与译文都含假名”的同时间戳组合，不是单曲特例；
另有 5 组“仅后一条含假名”，说明按字符启发式判定不稳定。

## Requirements

### R1. 单一硬性口径

- `@okashi/core` 的 `classifyTimedLyricLines` 改为：按毫秒键分组，**组内第 1 条为正文，
  其余全部为译文**；不再按是否含假名挑正文。
- 单条组：该条为正文（与现状一致）。
- 顺序以调用方传入顺序为准；索引器按 `song_lyrics.id ASC` 恢复入库顺序，
  LRC/在线歌词按文件解析顺序。

### R2. 展示与索引同源

- `apps/desktop/src/main/services/fileResolver.ts` 的 `buildLyricsEntries`
  与 `apps/desktop/src/renderer/utils/lyricLines.ts` 的 `buildDisplayLyricLines`
  改为同一规则：第 1 条正文、其余译文。
- 不再各自保留“含假名挑正文”的第二份实现。
- 视频字幕展示：`parseSubtitle` 的 `timedCandidates` 已只含 `text` / `translation`；
  同时间戳正文轨在解析层合并，因此第 1 条仍是正文，行为不回归。
- 视频入库仍只取 `role='text'`，不进入本规则。

### R3. 历史数据收敛

- `enrichTokens`、增量 `index()` 收尾与 `rebuild()` 继续复用同一判定，
  自动清理此前被误判为正文的译文 token。
- 不删除 `song_lyrics` 行；在线歌词译文仍供展示。
- 用户需执行一次增量索引/重建后，历史库才完全收敛。

### R4. 回归与文档

- 更新 ADR-0029 与 ADR-0033 的 2026-10-24 注记：删除“含假名挑正文”的旧口径，
  改为“第 1 条固定正文”。
- 更新 `change-log/0.55.4.md` 与版本号。
- 不改变搜索候选编排、分页或播放行为。

## Acceptance Criteria

- [ ] AC1：`希代の鬼才...` 与其中文译文同时间戳时，日文行获取 token，中文行零 token。
- [ ] AC2：含假名的中文译文不再因 `的`/`の` 等被搜索命中。
- [ ] AC3：单行、全无假名、多条正文轨的字幕既有行为不回归。
- [ ] AC4：`enrichTokens` 清理历史误判 token，重复执行幂等；`song_lyrics` 行数不变。
- [ ] AC5：core / indexer / desktop 相关测试全绿；`pnpm check:architecture`、
  `pnpm check:subtitle-pairing`、`pnpm --filter @okashi/desktop build` 通过。
- [ ] AC6：真实库副本验证：目标中文行 token 从 13 → 0，日文行 token 保留。

## Out of Scope

- 修改网易云歌词抓取格式或 `mergeTranslation`。
- 搜索分页、候选编排、排序权重。
- 删除译文行或改变音频译文展示开关。
- 自动改写用户 LRC/字幕文件。

## Open Questions

无阻塞问题。
