# Implementation Plan

## Scope

- `apps/desktop/src/renderer/utils/songId.ts`: add one pure presentation helper for video title identity and lock the existing audio fallback behavior.
- `apps/desktop/src/renderer/App.vue`: derive video title from the helper, stop deriving/staging a video artist, and keep audio projection unchanged.
- `apps/desktop/src/renderer/components/navigation/BottomPlayerBar.vue`: support a media-kind-aware two-line video title, omit its second line, and use the matching no-cover icon.
- `apps/desktop/src/renderer/components/NowPlayingTitleBar.vue`: omit artist for the empty string without adding a second line.
- `apps/desktop/tests/*.test.mjs`: add an offline display-identity regression test.
- `CONTEXT.md`: record the display invariant for video as current media.
- `change-log/0.53.2.md` and the two package versions.

## Checklist

1. Add a pure helper that strips the video namespace and directory, returns the complete basename, and never infers an artist.
2. Update the shared current-media title projection only; audio metadata and fallback path stay unchanged.
3. Make the bottom bar title one line for audio and at most two lines for video without changing the 84px bar height.
4. Keep the media badge top-aligned and make the no-cover icon media-kind-aware.
5. Make the now-playing title bar omit an empty artist while retaining its 38px single-line layout.
6. Add a regression test for video identity/title, audio fallback, and the component-level two-line/empty-artist contract where feasible.
7. Update `CONTEXT.md`, change-log, and version metadata.

## Validation

- `pnpm check:renderer`
- `pnpm --filter @okashi/desktop build`
- `pnpm check:architecture`
- Real-machine: video with a long filename; audio with metadata; toggle now-playing panel; verify toolbar, artist, icon and alignment.

## Review Gates

- No backend/API/schema changes; no rebuild.
- No second media-kind decision inside child components.
- Video file names remain uncleaned beyond namespace/directory removal.
