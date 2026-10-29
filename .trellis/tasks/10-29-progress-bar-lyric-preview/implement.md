# Progress Bar Lyric Preview Implementation Plan

## Ordered Checklist

1. Add a pure display-line helper in `apps/desktop/src/renderer/utils/lyricLines.ts`:
   - guard no lines / non-finite time / before-first line
   - reuse `findLineIndexAtOrBefore`
   - return trimmed `rawText` or `null`
2. Add focused renderer tests in `apps/desktop/tests/progress-lyric-preview.test.mjs`:
   - empty, before-first, exact-first, between-lines, after-last
   - whitespace-only selected line
   - no translation/romaji/ruby leakage
3. Extend the prop chain:
   - `App.vue`: project `progressPreviewLines` from current media
   - `BottomPlayerBar.vue`: forward `previewLines`
   - `PlayerProgressBar.vue`: consume it
4. Extend the existing hint in `PlayerProgressBar.vue`:
   - build the compact chapter-marker header (brand dot + secondary time)
   - add two-line-clamped original text
   - refresh from last pointer ratio when duration or lines change
   - coalesced width measurement + edge clamp using `nextTick`
5. Update `DESIGN.md` wording if implementation details differ from the planned visual contract.
6. Add a new `change-log/0.58.0.md` behavior entry and bump root + `apps/desktop/package.json` to `0.58.0`.
7. Run validation and real-machine checks.

## Validation Commands

```bash
pnpm check:renderer
pnpm --filter @okashi/desktop build
pnpm check:architecture
```

## Real-Machine Checks

- Start the desktop app and search for a playable audio song.
- Play the song, then hover and drag across the top progress bar:
  - time and lyric update together
  - gaps retain the previous line
  - before the first line shows time only
  - after the last line retains the last line
  - seek lands at the pointer position
- Turn on translation, romaji, and furigana in the learning panel; confirm the progress hint still shows only original text.
- Open and close the full-screen panel; confirm the preview is unaffected.
- Play a video item and repeat hover/drag; confirm subtitle text appears and no audio lyric leaks through.
- Switch audio to video while the hint is open; confirm the text refreshes.
- Move the pointer to both window edges with a long line; confirm the bubble remains inside the window and caps at two lines.
- Check light and dark themes; confirm text has explicit `--ok-*` colors and no black fallback.

## Rollback Points

- The helper and tests are additive and can remain independently useful.
- The component change is isolated to the existing hint; reverting the `previewLines` prop chain restores the time-only behavior.
- No database rebuild or migration is involved.

## Review Gate

Do not run `task.py start` until the user approves the final planning summary.
