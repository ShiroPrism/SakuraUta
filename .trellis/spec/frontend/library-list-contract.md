# Library List Contract

## Scenario: full library payload and virtualized renderer

### 1. Scope / Trigger

- Trigger: changing `GET /api/songs`, `useSongList`, or `SongListPanel` changes the backend-to-renderer library contract.
- The full song collection is retained in renderer memory for local filtering and sorting. Virtualization limits mounted DOM rows, not the response payload.

### 2. Signatures

- `GET http://localhost:3001/api/songs`
- Response: `{ songs: SongListItem[] }`
- `SongListItem`: `{ songId, audioPath, fileSize, modifiedAt, duration, title, artist, album, hasCover }`
- Renderer entry point: `useSongList(): { songs, totalFileSize, isLoading, error, fetchSongs, refreshSongs }`

### 3. Contracts

- `songId`, `audioPath`, `title`, and `artist` are strings. `album` may be an empty string.
  ⓘ `audioPath` 在 0.30.0 起读自 `song_state.media_path`（原名 `audio_path`，ADR-0030 §2）。字段名保持不变是因为**本列表只收音频**（`WHERE media_kind = 'audio'`），它拿到的确为音频文件路径 —— 中性的列名不等于消费方要放弃自己的具名。
- `fileSize`, `modifiedAt`, and `duration` are finite numeric values, with zero representing unavailable file metadata.
- `hasCover` only confirms embedded metadata artwork. The renderer must still attempt the cover endpoint because folder-based artwork is also supported.
- Backend enriches missing metadata with a bounded concurrent read and persists it in `song_state` cache columns. A single unreadable file must use parsed title/artist fallbacks rather than failing the complete response.

### 4. Validation and error matrix

| Condition | Required behavior |
| --- | --- |
| `/api/songs` is not OK | `useSongList.error` reports the failed fetch and clears loading state |
| A song file lacks readable tags | Return parsed title/artist, empty album, and `hasCover: false` |
| Active song is excluded by a filter | Disable the locate-playing-song control and expose that state through its label |
| Active song is outside the current virtual range | Compute its full-list index and scroll to its fixed row offset before mounting it |
| Component unmounts during locate animation | Cancel its timer-driven smooth scroll and pending measurement timer |

### 5. Good, base, and bad cases

- Good: 10,000 songs are returned once, sorted or filtered locally, and only the viewport plus overscan rows are mounted.
- Base: cached metadata is returned without reparsing audio; songs with no album render an em dash.
- Bad: mount every song row, request `/api/song-metadata` for every row, or use list indices from the unfiltered collection when locating the playing song.

### 6. Tests required

- Backend: seed cached and uncached rows; assert every response item includes all display fields and an unreadable file does not fail the response.
- Composable: mock the response and assert metadata normalization and `totalFileSize` aggregation.
- Panel: assert virtual range bounds for a large list, filtering/sorting resets scroll, and locate scrolling uses the active filtered index.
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
