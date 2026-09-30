# ADR-0003: 播放路径 fetch 顺序 — 先音频后歌词

- **Status:** Accepted
- **Date:** 2026-08-03

## Context

点击歌曲播放时，原有流程（`useAudioPlayer.ts:65`）：

1. `void fetchSongLines(songId)` — 发 HTTP `/api/song-lines` 到单线程后端
2. `audio.load()` — 发 HTTP `/api/audio-file` 到同一后端

问题：`/api/song-lines` 的 `handleSongLines` 在 DB token 缺 reading 时回退到**同步 sudachi WASM**（`main-dev.ts:194, :236`）。由于 HTTP 后端是单线程 Node http server，`/api/song-lines` 阻塞事件循环 → `/api/audio-file` 排队 → `<audio>` 拿不到 `loadedmetadata` → 播放卡顿数秒。

即便 DB 有完整 tokens，`buildFuriganaHtmlWithFallback` 的 Layer-2 sudachi 回退（当 furigana 结果不含 `<ruby>` 时触发）仍会重新同步分词整行。

## Decision

**重排播放路径**：先 `audio.load()` + `ensureAudioReady` + `audio.play()`，**之后**再 `fetchSongLines`。

```
1. 设 URL / songId / onBeforeSwitchSong（清空歌词面板）
2. audio.load()
3. await ensureAudioReady(audio)
4. audio.currentTime = ...; await audio.play()
5. void fetchSongLines(songId)  ← 移至此处
```

**删除同步 sudachi 回退**：
- `buildFuriganaHtmlWithFallback`：移除 Layer-2 sudachi 重新分词，DB tokens 为权威来源
- `buildRomajiTextWithFallback`：移除 Layer-2 sudachi 补 reading，改用 wanakana 全串转换作为 last resort

DB token 缺 reading 的行（极罕见：标点、符号、未知词）不显示注音——可接受，不影响搜索（`base_form` 仍在）。

`handleSongLines:312` 的"整行无 token"回退保留，但经 worker（非阻塞，ADR-0002）。

## Consequences

**优点：**
- 音频秒起播（`/api/audio-file` 不再排队在 `/api/song-lines` 后面）
- 歌词异步填充，1-2 秒内出现
- 消除了播放路径上的所有同步 sudachi 调用

**代价：**
- 极少数行（标点/符号）无 furigana 注音——视觉上可接受
- 歌词面板有短暂空白（音频起播后才请求）——可接受，远好于数秒卡顿
