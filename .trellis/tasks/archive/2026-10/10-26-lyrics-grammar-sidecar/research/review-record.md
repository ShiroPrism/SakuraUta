# Review Record

- Date: 2026-10-26
- Scope: planning artifacts only
- Implemented application code: none

## Checked

- The parent task states that SakuraUta only reads and renders user-generated sidecars.
- Video subtitles, video entries, and remote tracks are excluded from the feature.
- The LRC is the sole authority for line translations.
- The sidecar carries grammar/learning content, not per-line translations.
- Sidecar path is derived from `text_path`, not from `songId`.
- Line identity does not depend on `song_lyrics.id` or a bare timestamp.
- One line may belong to multiple blocks.
- Phrase spans use code-point offsets.
- `ready` / `missing` / `unsupported` / `invalid` / `stale` are all non-blocking product states.
- Sidecar is not persisted into derived lyrics tables.
- Generation is explicitly outside SakuraUta.

## Structural Sanity

- Draft schema JSON parses.
- Cross-line sample JSON parses.
- Sample line references, block references, phrase references, notes, and Unicode spans pass a temporary standard-library structural check.

## Not Yet Verified

- Full JSON Schema validation (no JSON Schema validator is currently installed; implementation must add or use an existing approved validation mechanism).
- Runtime behavior in the packaged Electron app.
- Real multi-language generation quality.
