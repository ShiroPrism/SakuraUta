# Add lyric preview to player progress bar

## Goal

Let users preview the lyric or subtitle line at any point on the bottom playback progress bar before seeking, without opening the full-screen learning panel. The preview must work for both audio lyrics and video subtitles and must fall back cleanly when no timed text is available.

## Background

- The bottom bar has exactly one full-width progress control: `PlayerProgressBar.vue`.
- Its existing hover/drag hint renders only the time (`previewLabel`).
- `App.vue` already owns the current media projection and both display-line sources: audio `lyricsTimeline.displayedSongLines` (`App.vue:431-440`) and video `videoDisplayLines` (`App.vue:610-613`).
- No new HTTP endpoint, database field, or second lyric cache is needed.

## Requirements

1. The existing hover/drag time hint must also show the line whose start time is the last line at or before the hovered time.
2. The preview follows the current media:
   - Audio: the current audio song's display lyric lines.
   - Video: the current video item's subtitle display lines.
3. The preview shows only the original text. Translation, romaji, and furigana stay excluded, even when their panel toggles are on.
4. When the hovered time is before the first line, no lyric text is shown; the time-only hint remains.
5. When the hovered time is after the last line, the last line remains shown.
6. Hover and dragging both show the preview; leaving the bar or ending a drag hides it, preserving the existing interaction shape.
7. The preview does not depend on whether the full-screen playback panel is open.
8. Missing/loading lyrics, no timed text, or video subtitles without usable text must degrade to the existing time-only hint, without a placeholder, error, or request.
9. A line with empty or whitespace-only original text must not produce an empty lyric row in the hint.
10. The hint reads as a compact chapter marker rather than a second lyrics panel: a `surface-2` card with a `border-strong` edge and 8px radius; the header uses a 5px brand dot and secondary time, while the original text is the only primary reading level. The original text may occupy at most two lines, is ellipsized beyond that, and the hint is capped at roughly 420px while staying fully inside the window.
11. If the current media or its display lines change while the hint is open, the hint must refresh against the current media instead of retaining a stale line from the previous item.

## Out of Scope

- New search or lyric APIs, schema changes, or indexing changes.
- Adding translation, romaji, furigana, or multi-line lyric preview to the hint.
- Snapping the pointer or changing seek behavior.
- Reworking the progress bar layout, thumb, or halo behavior.
- Persisting a new user preference or adding a settings toggle.

## Acceptance Criteria

- [ ] Hovering an audio progress position shows the time and the audio lyric line that is active at that position.
- [ ] Dragging the audio progress bar updates the lyric preview continuously and seeking still lands at the pointer position.
- [ ] Hovering a video progress position shows the corresponding subtitle line from the current video item.
- [ ] Switching between audio and video changes the preview source with the current media; no stale line from the previous item appears.
- [ ] With translation/romaji/furigana enabled in the lyric panel, the progress hint still shows only original text.
- [ ] Before the first line and after the last line, behavior matches requirements 4 and 5.
- [ ] No timed text / not-yet-loaded lyrics / blank text yields the time-only hint and no error or placeholder.
- [ ] Preview works with the full-screen panel both open and closed.
- [ ] Long lines stay within the two-line cap and the hint never runs past the window edge.
- [ ] The hint uses the chapter-marker hierarchy (brand dot + secondary time, then primary original text) and remains legible in both themes.
- [ ] Switching media while the hint is open refreshes its text; no previous song/video line remains.
- [ ] Pointer leave, pointer cancel, and drag release clear the hint; keyboard seek remains unchanged.
- [ ] `pnpm --filter @okashi/desktop build` passes.
- [ ] `pnpm check:renderer` passes with focused pure-logic coverage for the hovered-time line selection and text sanitization.
- [ ] Real-machine check: startup, search, click-to-play, lyric synchronization, and both audio and video progress hover/drag.

## Technical Notes

- The hovered time must use the same "last line whose start is at or before the time" rule as playback. `findLineIndexAtOrBefore` (`renderer/utils/lyricLines.ts:102`) has a playback-specific before-first fallback that returns the first line; the preview must guard that case first and return no lyric text.
- The combination root (`App.vue:546-551` current-media projection) owns "which lines belong to the current media" and passes the current audio lyric or video subtitle display lines through the existing bottom-bar prop chain. The progress component only maps its local pointer ratio to a time and asks the shared pure helper for text.
- The existing lyric click offset is a seek/playback correction, not a hover coordinate correction; the preview maps the pointer time directly against display-line start times.
- Keep the single hint container (`PlayerProgressBar.vue:36-45`) and existing tokens/motion. This is an extension of the current preview, not a second tooltip.
- The hint remains `pointer-events: none` and `aria-hidden="true"`; the slider's existing `aria-valuetext` stays time-based. This change does not add a second keyboard interaction or a second announcement channel.
