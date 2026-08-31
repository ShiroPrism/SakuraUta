# Implementation: library song list

1. Read renderer and service conventions and inspect the current library list and song metadata cache.
2. Extend the backend full-library query and shared response types to return cached or extracted display metadata in the single songs response.
3. Update `useSongList` to consume that response and expose the collection size total.
4. Replace the incremental DOM list in `SongListPanel` with a fixed-height virtual viewport, keeping filters, sorting, cover queue, and playback event behavior.
5. Implement the reference-aligned column header and row layout, aggregate-size summary, and the locate-playing-song control using `smoothScrollTo`.
6. Build the desktop app, inspect type and runtime failures, and manually exercise library navigation, filter/sort, locate behavior, play, search, lyric sync, and lyric context menu.
7. Run the Trellis quality check and update relevant project knowledge if a reusable contract was learned.

## Risky files and rollback points

- `apps/desktop/src/main-dev.ts`: database reads and metadata cache writes. Preserve the current per-song metadata fallback until the bulk flow works.
- `apps/desktop/src/renderer/composables/useSongList.ts`: keep its fetch lifecycle and error surface intact.
- `apps/desktop/src/renderer/components/SongListPanel.vue`: virtual range math and DOM positioning must use the same fixed row-height value.

## Validation commands

- `pnpm --filter @okashi/desktop build`
- Manual Electron regression: library load, sorting, filter, play from row, locate current song, app startup, search, lyric follow, and lyric right-click menu.
