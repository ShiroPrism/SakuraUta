# Design: library song list

## Boundaries and data flow

`main-dev.ts` owns a single complete library response. It queries `song_state`, ensures the existing cached metadata fields are available, and returns the base file fields plus title, artist, album, and cover status. Missing cache entries are read from the audio file and written back before they are returned. The media handler remains a transparent HTTP serializer.

`useSongList.ts` owns fetching and normalizing that response into `SongMeta[]`. It exposes an aggregate byte total derived from the in-memory collection. No renderer component imports file or database APIs, and no per-row metadata calls are made.

`LibraryView.vue` forwards the full list, current playing ID, and events. `SongListPanel.vue` owns local filtering, sorting, virtual viewport state, cover preloading for rendered rows, and the locate control. It emits existing `play` and `refresh` events only.

## Virtual-list model

Rows use one CSS-defined fixed height. The scroll container contains a spacer with the total filtered-list height and one absolutely positioned row layer. The mounted range is computed from `scrollTop`, viewport height, row height, and a small overscan. Sorting or filtering resets the scroll position and cover queue. The locate action finds the playing song's filtered index and uses `smoothScrollTo` to center its fixed offset; it then waits for Vue to mount the new range before the cover queue observes it.

## UI model

The header keeps the existing filter, sort, and refresh actions, and changes its summary to “N songs · total size”. The list presents a labelled grid header and matching rows:

1. ordinal
2. compact cover, title, and artist
3. album
4. duration
5. size

The playing row receives the existing brand-colour treatment and a volume icon. The lower-right locate button uses the Lucide crosshair-style icon, an accessible label, current design tokens, focus state, hover state, and disabled state when no matching active row exists.

## Compatibility and rollback

The API remains `GET /api/songs` and only adds response fields, so old renderers continue to work. Existing cached metadata columns are retained. If metadata extraction exposes format-specific failures, that one item falls back to the existing parsed title/artist and blank album rather than failing the entire list. Reverting the renderer restores the previous incremental list presentation without changing stored data.
