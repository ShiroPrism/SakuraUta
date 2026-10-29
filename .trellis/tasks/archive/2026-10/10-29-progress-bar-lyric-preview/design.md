# Progress Bar Lyric Preview Design

## Scope

This is a renderer-only presentation change. It adds text to the existing bottom progress hint. There is no API, IPC, schema, index, cache, or persisted-preference change.

## Ownership and Data Flow

```
App.vue (composition root)
  currentMediaIsVideo
  audio display lines OR video display lines
        |
        v
BottomPlayerBar.vue
  forwards previewLines
        |
        v
PlayerProgressBar.vue
  pointer ratio -> hovered time
  shared pure helper -> original text at that time
  existing seek path stays unchanged
```

- `App.vue` owns the "current media" decision (`App.vue:546-551`) and projects one display-line array (`App.vue:431-440`, `App.vue:610-613`):
  - audio: `lyricsTimeline.displayedSongLines`
  - video: `videoDisplayLines`
- `BottomPlayerBar.vue` remains a transparent prop forwarder.
- `PlayerProgressBar.vue` owns only the local hover/drag preview state. It does not decide media type.
- The shared pure helper lives beside the existing display-line selection logic in `renderer/utils/lyricLines.ts:102`, so line selection has one implementation.

## Preview Text Contract

The helper returns trimmed original text or `null`:

1. no lines, invalid time, or time before the first line -> `null`
2. otherwise select the last line whose start is at or before the time
3. empty/whitespace-only selected line -> `null`

The preview never reads `translationText`, `romajiText`, `rubyText`, or a panel toggle. Audio lyrics and video subtitles both use `rawText`.

## Reactive Refresh

The component stores the last pointer ratio, not only the last timestamp. A watch on `duration` and `previewLines` recomputes time, label, and text while the hint is open. This prevents a stale previous-song or previous-video line when media changes under a stationary pointer, and recomputes the time label if duration changes.

## Layout and Edge Safety

- The existing single hint container remains the only tooltip.
- The hint is a compact chapter marker: `surface-2` card, `border-strong` edge, 8px radius. The header is a 5px brand dot + secondary time; the primary original text follows as the only main reading level and is capped at two lines with ellipsis.
- CSS caps the bubble with `min(420px, calc(100vw - 32px))`.
- The bubble width is measured after Vue's DOM flush; horizontal position is clamped using the measured half-width plus a fixed edge gap. This replaces the old fixed 40px center margin, which is insufficient for a wide lyric bubble.
- Measurement is coalesced with `nextTick`; no `requestAnimationFrame` is used because the renderer environment does not reliably run rAF callbacks.
- Existing motion tokens and the `Time Hint` shadow are reused.

## Interaction and Accessibility

- Hover, drag, pointer capture, pointer leave, pointer cancel, and seek behavior keep their current shape.
- `aria-valuetext` remains `currentTime / duration`; the visual hint stays `aria-hidden`. Adding lyric text to slider announcements would make every arrow-key seek verbose and is outside this request.
- Keyboard seek and `seek` event payloads are unchanged.

## Alternatives Considered

| Alternative | Why rejected |
| --- | --- |
| Let `App.vue` pre-resolve one text string | Pointer time is local to the progress component; passing a hovered timestamp upward and back would add a round trip and a second interaction state. |
| Let the component inspect media type and fetch lines | Violates current-media ownership in the composition root and creates a second media branch. |
| Use nearest-line selection | Conflicts with playback's "last line at or before time" rule and flickers in gaps. |
| Show translation/romaji/furigana | Turns a quick preview into a second learning panel and couples it to unrelated display toggles. |
| Keep the old fixed 40px edge clamp | A two-line lyric bubble can be much wider and would overflow near the window edges. |

## Risks and Mitigations

- **Stale text on media switch:** watch display lines and duration, not only pointer movement.
- **Long-line overflow:** two-line clamp, max width, measured edge clamping.
- **Layout work on pointer move:** coalesce measurement per Vue flush and only use synchronous geometry reads in that flush.
- **Regression to seeking:** keep `emitSeekAtClientX` and keyboard handlers untouched; the preview is a parallel read-only computation.

## Documentation

- Domain term: `CONTEXT.md` -> 播放进度歌词预览.
- Visual contract: `DESIGN.md` -> Player -> Top Progress Bar.
- Behavior change: new `change-log` minor-version entry after implementation.
- No ADR: the change is reversible, follows existing ownership patterns, and introduces no hard-to-reverse trade-off.
