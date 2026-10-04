# Library List Contract

## Scenario: full library payload and virtualized renderer

### 1. Scope / Trigger

- Trigger: changing `GET /api/songs`, `useSongList`, or `SongListPanel` changes the backend-to-renderer library contract.
- The full song collection is retained in renderer memory for local filtering and sorting. Virtualization limits mounted DOM rows, not the response payload.

### 2. Signatures

- `GET http://127.0.0.1:3001/api/songs`
- Response: `{ songs: SongListItem[], roots: string[] }`
- `SongListItem`: `{ songId, audioPath, rootPath, relativeDir, dirPath, fileSize, modifiedAt, duration, title, artist, album, hasCover }`
- Renderer entry point: `useSongList(): { songs, songCount, roots, totalFileSize, isLoading, error, fetchSongs, refreshSongs }`

### 3. Contracts

- `songId`, `audioPath`, `title`, and `artist` are strings. `album` may be an empty string.
  ⓘ `audioPath` 在 0.30.0 起读自 `song_state.media_path`（原名 `audio_path`，ADR-0030 §2）。字段名保持不变是因为**本列表只收音频**（`WHERE media_kind = 'audio'`），它拿到的确为音频文件路径 —— 中性的列名不等于消费方要放弃自己的具名。
- `fileSize`, `modifiedAt`, and `duration` are finite numeric values, with zero representing unavailable file metadata.
- `hasCover` only confirms embedded metadata artwork. The renderer must still attempt the cover endpoint because folder-based artwork is also supported.
- `roots` is the configured **audio** scan roots, verbatim, in configured order (duplicates collapsed to their first spelling). `rootPath` on each item equals one of those strings **verbatim**, or is `null` when the file sits outside every configured root. `relativeDir` is the directory under that root with forward slashes, `''` for files stored directly in the root, and `null` when `rootPath` is `null`. `dirPath` is the file's absolute directory and is always present.
  > **Warning**: `roots` and each item's `rootPath` must come from **one and the same** `getWorkspacePaths()` read (`main/server/apiServer.ts`). Do **not** source `roots` from `GET /api/settings` — that endpoint reflects the settings page's **editable draft** (`useSettings.ts:59/134`, also restored from localStorage by `useUiPreferences.ts:150`), so unsaved directories would be rendered as real nodes.
- `dirPath` deliberately overlaps `rootPath + relativeDir`: the renderer must not do any path joining or separator handling. It is both the tree node identity (and therefore the route query value) and the breadcrumb's absolute path. **Do not re-normalize it in the renderer** — the node `id` must stay byte-identical to what the backend produced, or the route query can never select that node.
- Backend enriches missing metadata with a bounded concurrent read and persists it in `song_state` cache columns. A single unreadable file must use parsed title/artist fallbacks rather than failing the complete response.
- The sort menu's first option is 默认排序 (the **initial** selection) = **keep the incoming array order** — `SongListPanel` does not re-sort for it (descending = the incoming order reversed). `GET /api/songs` therefore returns rows **ordered by `first_seen_at ASC, song_id ASC`**: the first-seen (ingress) order. `first_seen_at` is written once on first insert, **never rewritten** by re-index/upsert, and **preserved across `rebuild`**; legacy rows are backfilled from `updated_at` when the column is first added. If the column is absent (un-migrated DB), the query falls back to `song_id` order and nothing breaks.

### 4. Validation and error matrix

| Condition | Required behavior |
| --- | --- |
| `/api/songs` is not OK | `useSongList.error` reports the failed fetch and clears loading state |
| A song file lacks readable tags | Return parsed title/artist, empty album, and `hasCover: false` |
| Active song is excluded by a filter | Disable the locate-playing-song control and expose that state through its label |
| Active song is outside the current virtual range | Compute its full-list index and scroll to its fixed row offset before mounting it |
| Component unmounts during locate animation | Cancel its timer-driven smooth scroll and pending measurement timer |
| `roots` / `relativeDir` are absent (older main process) | Degrade without throwing: `roots = []` and `relativeDir = null` on every item ⇒ the folder view collapses into a single flat 「未归属」 node instead of an empty library |
| A file's absolute path falls outside every configured root | Keep returning the item with `rootPath: null` / `relativeDir: null` (and its `dirPath`); the view groups it under 「未归属」. **Never drop it silently** |

### 5. Good, base, and bad cases

- Good: 10,000 songs are returned once, sorted or filtered locally, and only the viewport plus overscan rows are mounted.
- Base: cached metadata is returned without reparsing audio; songs with no album render an em dash.
- Bad: mount every song row, request `/api/song-metadata` for every row, or use list indices from the unfiltered collection when locating the playing song.

### 6. Tests required

- Backend: seed cached and uncached rows; assert every response item includes all display fields and an unreadable file does not fail the response.
- Composable: mock the response and assert metadata normalization and `totalFileSize` aggregation.
- Panel: assert virtual range bounds for a large list, filtering/sorting resets scroll, and locate scrolling uses the active filtered index.
  ⚠️ A **background data refresh must not reset the scroll**: the viewport follows list-state changes (filter / sort) plus
  the explicit `context-key` prop (the folder view passes the selected directory id). Tying the reset to the `songs`
  array identity is the 0.41.2 bug — every `refreshSongs` (library-updated event, startup enrich/backfill, manual refresh)
  replaces that array.
- Manual desktop regression: refresh the library, filter and sort, play a row, locate an offscreen current song, verify covers, then verify search, lyric synchronization, and lyric context menu behavior.

### 7. Wrong vs correct

#### Wrong

```ts
const renderedSongs = computed(() => filteredSongs.value.slice(0, visibleCount.value));
```

This progressively increases the mounted DOM and does not scale with collection size.

#### Correct

```ts
const startIndex = Math.max(0, Math.floor(scrollTop.value / ROW_HEIGHT) - OVERSCAN);
const endIndex = Math.min(filteredSongs.value.length, startIndex + visibleRowCount.value + OVERSCAN * 2);
const visibleSongs = computed(() => filteredSongs.value.slice(startIndex.value, endIndex.value));
```

Keep each row at the same fixed height and position the visible layer at `startIndex * ROW_HEIGHT`.

#### Wrong

```ts
// 从设置页的「可编辑草稿态」取根，并在渲染层自己把路径拼回去
const roots = settings.settingsAudioDirs.value;              // 可能含尚未保存的目录
const nodeId = `${song.rootPath}/${song.relativeDir}`;        // 拼接/分隔符规则的第二份实现
```

Two independent mistakes: the root list must come from the same read as `rootPath`, not from the settings page's
editable draft; and a node id must stay byte-identical to the backend's `dirPath`, because that same string is the
route query key — re-joining it in the renderer introduces a second separator rule and the node becomes unselectable.

#### Correct

```ts
const roots = songLibrary.roots.value;   // returned by the same /api/songs read as rootPath
const nodeId = song.dirPath;             // absolute directory from the backend, used verbatim
```

## Scenario: `SongListPanel` remote variant (online playlist)

### 1. Scope / Trigger

- Trigger: changing `SongListPanel`'s `variant` prop, the online-playlist track rows, or `PlaylistView`'s row adapter.
- The online playlist page reuses the **same** virtual-list component as the library / folder pages. There is exactly one list implementation — `variant: 'library' | 'remote'` — never a second panel.

### 2. Signatures

- `SongListPanel` props: `variant?: 'library' | 'remote'` (default `'library'`), `songs: SongListRow[]`, `contextKey?: string`; scoped slot `row-action` (rendered for the remote variant only).
- `SongListRow = SongMeta & { remote?: { lyric: 'ok' | 'untimed' | 'missing'; audio: 'local' | 'online' | 'unavailable'; cache: 'cached' | 'caching' | 'none' } }`.

### 3. Contracts

- `variant='library'` renders **byte-identically** to before: columns `# / 歌曲 / 专辑 / 时长 / 大小`, sort menu 歌曲名/歌手/时长/文件大小/修改时间/文件路径, no `row-action`.
- `variant='remote'` appends `歌词 / 音频 / 缓存 / 操作`; the three status cells read `SongListRow.remote` (display-state enums only — the panel must **not** import `@shared/types/remote`; the adapter/mapping lives in `PlaylistView`). The sort menu is restricted to 默认排序 / 歌曲名 / 歌手 / 时长.
- Row click emits `play` (play the whole song) in **both** variants, matching the library/folder semantics.
- The trailing row action is a **sibling** of the row `<button>` (absolutely positioned over the last grid column) — never a nested `<button>` (invalid HTML, flagged by a11y audits).
- Virtualization, filtering, locate-playing, cover preload and the `contextKey` scroll-reset are shared by both variants and must not be forked.

### 4. Validation and error matrix

| Condition | Required behavior |
| --- | --- |
| A remote row lacks `remote` | Status columns fall back to missing / `—`; no crash |
| A playlist has zero tracks | `emptyHint` empty state (not the library's "configure path" copy) |
| Switching playlist | `contextKey` change resets the viewport; a background refresh must not (see the 0.41.2 bug above) |
| No valid selection on entry | Resolve **locally** to the remembered playlist (if still present), else the first — **without writing the route query** (bare `#/playlists` stays bare); the right pane always has a detail target |

### 5. Tests required

- Panel: for `variant='remote'`, assert the extra columns render and the sort menu excludes file-size / mtime / path.
- Manual desktop regression: playlist page — auto-select first, leave/enter keeps selection, filter + sort, row play, per-row download (disabled rules: already local / no timed lyric / download running), locate-playing, light/dark.

