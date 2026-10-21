# useSongLyrics 版本化缓存：技术设计

## 1. 现状

`useSongLyrics` 维护 `linesBySongId: Record<string, SongLine[]>`，只按 songId 命中。`songId` 是相对扫描根的路径；换库后同一 songId 可能指向另一首歌，旧歌词行会被无限期复用。

`useLyricsMetadata` 已在 0.52.1 采用版本化缓存，本任务复用同一形状，不抽通用缓存抽象。

## 2. 缓存形状

```ts
interface CachedSongLines {
  lines: SongLine[];
  revision: number;
}
```

`linesBySongId` 改为 `Record<string, CachedSongLines>`。

## 3. 读取与请求

- `ensureSongLines(songId)`：
  - 空 songId 返回 `[]`。
  - 命中条件：条目存在且 `entry.revision === getCorpusRevision()`。
  - 版本不符：删除该条，按 miss 处理。
  - 同一 songId 有 pending：直接返回 pending。
  - 请求开始记录 `requestRevision = getCorpusRevision()` 与 `requestEpoch = cacheEpoch`。
  - 成功时只有 `requestEpoch === cacheEpoch && requestRevision === getCorpusRevision()` 才写缓存并返回 `lines`；否则返回 `[]`。
  - 失败时若 epoch/revision 已变，直接返回 `[]`；否则保持既有错误语义（ApiError → 固定文案，其余原样抛出）。

- `getSongLines(songId)`：
  - 条目存在且版本相同才返回；否则返回 `[]`，不触发请求。

## 4. 曲库变更

- `onCorpusChanged`：
  - `cacheEpoch += 1`。
  - 清空 `linesBySongId` 与 `pendingRequests`。
  - 若 `primarySongId` 非空，立即 `void ensureSongLines(primarySongId)`。
- 在 `getCurrentScope()` 存在时用 `onScopeDispose` 退订。
- `primarySongId` 变更（切歌）仍沿用既有行为：`useAudioPlayer` 已调用 `ensureSongLines`；本 composable 不新增切歌自动取数，避免与播放链路形成第二触发源。

## 5. App.vue 接线

```ts
const songLineStore = useSongLyrics({ primarySongId: audio.playingSongId });
```

`audio` 在 `songLineStore` 之前创建，满足现有依赖顺序。播放上下文 `playbackSongLines` 与搜索上下文 `useSearchHitContext` 的注入不变。

## 6. 测试

扩展 `apps/desktop/tests/corpus-revision.test.mts`：

- 场景 12：同曲库同 songId 重复 `ensureSongLines` 命中缓存，请求数不增。
- 场景 13：版本前进后 `getSongLines` 立即返回 `[]`；当前 `primarySongId` 自动重取新歌词行。
- 场景 14：旧版本在途请求在版本变化后返回，`ensureSongLines` 返回 `[]`，缓存不写入旧行。

请求计数用现有假后端扩展 `/api/song-lines` 分支；用 `effectScope` 隔离实例，避免跨场景订阅泄漏。

## 7. 文档与版本

- ADR-0023 把 `useSongLyrics` 版本债标记为已清偿。
- `docs/glossary.md` 派生缓存失效补 `useSongLyrics`。
- 新增 `change-log/0.52.2.md`：用户可见变化、实现、验证、残留。
- root / desktop / `tests/check-packaged-desktop.mjs` 升至 `0.52.2`。

## 8. 风险

| 风险 | 处置 |
| --- | --- |
| 换库后当前歌曲自动重取造成额外请求 | 只在版本前进时触发一次；同 songId pending 合并。 |
| 旧请求收尾删掉新请求的 pending | 与 `useLyricsMetadata` 相同：只有 map 中仍是自己时才删除。 |
| 搜索上下文读到当前播放歌曲的歌词 | 缓存仍按 songId 分键，读路径不变；只增加版本维度。 |
| 切歌未自动取数 | 既有 `useAudioPlayer` 已负责切歌 `ensureSongLines`；不新增第二触发源。 |
