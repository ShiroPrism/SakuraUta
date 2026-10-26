# Research: Source Boundary

- Query: Which SakuraUta text sources may own a grammar sidecar?
- Scope: internal
- Date: 2026-10-26

## Findings

- 本地音频条目的 `songId` 是 LRC 相对歌词扫描根的路径去掉扩展名（`packages/indexer/src/scanner.ts:366`）。
- 音频条目以 `.lrc` 为 `text_path`，并靠音频与 LRC 的相对 base key 配对（`packages/indexer/src/scanner.ts:567-596`）。
- 视频条目以 `video:` 加视频路径去扩展名命名；`text_path` 是首选字幕，不是歌词（`packages/indexer/src/scanner.ts:637-651`）。
- 远程曲目以 `remote:<provider>:<externalId>` 命名，歌词来自 `remote_tracks.lyric_lrc`，不在用户歌词文件夹里。
- 字幕解析有单独的 ASS/SRT 模型、角色与结束时间（`packages/lyric-parser/src/subtitle/types.ts`）。
- 用户已明确：字幕是自然说话节奏，不需要歌词式跨行语法分析；只支持 LRC。

## Decision

Sidecar 只适用于本地音频 + `.lrc`。视频、字幕、远程曲目返回 `unsupported` 或不进入入口。

## Caveats

- `songId` 外观可能像 `Artist - Song`，但它是路径派生，不是歌名解析。
- 路径必须来自 `text_path`，不能用 `songId` 拼接。
