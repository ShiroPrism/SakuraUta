# Refactor library song list

## Goal

Make the local-library page immediately usable for a complete music collection: load the complete song dataset in one request, keep scrolling responsive with virtual rendering, and provide the metadata and playback-location affordances shown in the supplied reference.

## Confirmed facts

- The renderer currently requests `GET /api/songs` once in `useSongList.ts`, and the backend reads every `song_state` row in `handleAllSongs`.
- The page only mounts an initial 120 songs and then appends groups of 80 while scrolling. This is incremental rendering rather than API pagination.
- Song title and artist fall back to parsing `songId`; album metadata is currently only available through per-song metadata requests and is therefore empty in the library list.
- Song-state rows already provide file size, modification time, and duration. Cached metadata columns exist and are populated on individual metadata lookups.
- The Electron renderer needs timer-driven smooth scrolling through `renderer/utils/smoothScroll.ts`; native smooth scrolling is unreliable.

## Requirements

1. Request and retain the full local-song collection in the library view, including title, artist, album, cover availability, duration, and file size. Reuse persisted metadata and progressively populate missing cached metadata without per-row renderer requests.
2. Replace incremental list mounting with a virtualized fixed-height list so the mounted DOM is limited to the visible rows plus an overscan buffer, while the scrollbar represents the entire filtered and sorted result set.
3. Redesign each library row into a stable column layout matching the reference: ordinal number, artwork, title and artist, album, duration, and size. Remove the existing hover-only detail panel and the unused operation column.
4. Display both song count and aggregate audio-file size beside the page summary.
5. Add an accessible floating lower-right control that scrolls the virtual list to center the currently playing song. Hide or disable it when the playing song is absent from the current filtered result.
6. Preserve filtering, sorting, refresh, click-to-play, lazy/concurrency-limited cover loading, dark/light tokens, and existing playback and lyric synchronization behavior.

## Out of scope

- Changes to indexing, tokenization, search matching, playback queue semantics, or lyric timing.
- Favourites, row action menus, playlist management, and new library-management operations.
- Schema migrations beyond the existing lazily cached song metadata columns.

## Acceptance criteria

- [ ] Opening or refreshing the library produces one full-library payload, and the UI can filter and sort every loaded song without requesting successive pages.
- [ ] A large collection keeps a bounded number of mounted rows during scrolling and shows the complete list height and scrollbar range.
- [ ] Every visible row has number, cover fallback, title, artist, album, duration, and file-size columns; no operation control or hover detail remains.
- [ ] The header reports the loaded song count and the sum of their file sizes using readable units.
- [ ] Activating the locate-playing-song button centers the active row, including when that row is outside the mounted virtual range; the control communicates unavailable state if filtering excludes it.
- [ ] Sorting, filtering, refresh, keyboard focus, row playback, cover loading, and theme appearance remain functional.
- [ ] The desktop build succeeds and manual regression verifies startup, search, click-to-play, lyric synchronization, and the lyric context menu.

## Key decisions

- The library's full dataset will be fetched in one API response. Virtualization controls DOM cost, not data availability.
- Metadata enrichment belongs in the backend bulk response path so the renderer never fans out a request per song.
- The row height will be fixed so virtual offsets and locate scrolling remain deterministic.

## Risks and deferred items

- First-time metadata extraction for an uncached large library can delay its initial response. Metadata will be persisted in existing cache columns, making subsequent refreshes fast; extraction progress UI is deferred.
- The running remote-debug address exposes only the Chromium debugging landing page, not the app WebContents, so visual validation will use the production build and the available Electron session if it becomes attachable.
