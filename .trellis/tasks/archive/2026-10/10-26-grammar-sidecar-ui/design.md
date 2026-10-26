# 歌词语法 Sidecar：UI 设计

## Placement

First release mounts a read-only grammar panel adjacent to the existing lyrics
surface. Candidate hosts must be decided during implementation discovery:

- `LyricsDisplayPanel` is the only live-lyrics display component;
- it must not be replaced by a second lyrics renderer;
- the grammar panel consumes `songId` plus an active-line projection from
  existing playback state.

## Data Contract

The UI consumes only `apiClient.lyricGrammar(songId)`.

It must not:

- read the `.json` file;
- recompute projection hash;
- re-parse LRC;
- guess line IDs from timestamps;
- interpret unknown schema versions.

## Rendering Model

```text
grammar panel
  ├─ status
  ├─ block card
  │    ├─ source lines
  │    ├─ block meaning
  │    ├─ phrase list
  │    └─ grammar notes
  ├─ relation descriptions
  └─ uncertainties
```

Blocks are ordered by `startTimeMs`, then source order. Phrases are ordered by
their first source segment. Ties keep document order.

## Active Line

Use the existing playback-derived display line / time. Map that line's stable
ID to sidecar blocks. Highlight every block that contains the line.

Do not create a new `requestAnimationFrame` playback clock in the grammar
component.

## Status UI

| Status | UI |
| --- | --- |
| `ready` | panel |
| `missing` | subtle empty state or no entry |
| `unsupported` | no entry |
| `invalid` | non-blocking inline diagnostic |
| `stale` | non-blocking “re-generate sidecar” diagnostic |

No status may pause audio, clear lyrics, or navigate away.

## Safety

- render all strings as text;
- no `v-html` for sidecar content;
- no external links from user-provided strings;
- no dangerouslySetInnerHTML-equivalent;
- no HTML/Markdown parser for explanation fields.

## Accessibility

- status has text, not color alone;
- active block/phrase has `aria-current` or an equivalent text marker;
- keyboard users can read all explanation content;
- reduced motion disables decorative transitions;
- panel scrolling does not steal scroll from lyrics.
