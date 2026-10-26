# Lyrics Grammar Sidecar Validation Evidence

- Date: 2026-10-26
- Scope: external generator, core/reader contract, renderer projection, integration validation
- Product runtime: Electron desktop; no browser-only path added

## Automated Results

| Check | Result |
| --- | --- |
| `pnpm check:lyrics-grammar` | 12/12 passed |
| Generator `python skills/lyrics-grammar-sidecar/scripts/selftest.py` | 29/29 passed |
| Cross-repository golden vectors | 3/3 exact matches against `@okashi/core` |
| `pnpm --filter @okashi/core test` | 44/44 passed |
| `pnpm check:renderer` | 229 passed, 1 Windows symlink case skipped |
| `pnpm typecheck` | passed |
| `pnpm check:architecture` | passed |
| `pnpm --filter @okashi/desktop build` | passed |
| `git diff --exit-code -- skills/lyrics-translator` | generator checkout unchanged |

## Contract Evidence

- Generator and App use the same projection version, line-id payload,
  fingerprint payload, and projection-hash payload.
- Sidecar path is derived from the local LRC `text_path`, not concatenated from
  `songId`.
- The reader supports only local audio LRC; video/subtitle and remote inputs
  return `unsupported`.
- LRC remains the only per-line translation source. The sidecar stores no
  per-line translation.
- The reader returns `ready`, `missing`, `unsupported`, `invalid`, and `stale`
  as ordinary data; expected product states are not transport failures.
- The renderer maps active lines only by a unique `(timeMs, displayed text)`
  match. Ambiguous duplicate matches produce no highlight.
- Sidecar strings render through text interpolation; no `v-html` is used.

## Running Electron Smoke

Performed on 2026-10-26 against an isolated `0.56.0` dev instance using
`OKASHI_TEST_USER_DATA_DIR`, CDP on `9333`, and a temporary workspace. The
workspace contained a real WAV plus the ja cross-line LRC and generated
sidecar; the user's real library was not touched.

Observed:

- `/api/info` returned `{ version: "0.56.0", mode: "dev" }`.
- The right panel exposed the `语法学习` tab after playback started.
- Clicking the tab rendered both overlapping blocks, all phrases, the
  cross-line source segments, grammar notes, relation, uncertainty, and the
  block meaning.
- Active playback state highlighted both `b_sentence` and `b_memory`, and the
  phrase `p_remember`; the panel text was rendered as text and contained no
  `v-html`.
- Console capture showed only Vite connection debug messages and Electron's
  existing development CSP warning; no exception or feature error was
  observed.
- Renaming the sidecar away made the API return `missing`, removed the
  `语法学习` entry after leaving and re-entering the page, and left the
  original lyrics/playback usable.
- Restoring the sidecar made `/api/lyric-grammar` return `ready`; leaving and
  re-entering the panel restored the tab and content.
- The isolated instance was then stopped and the temporary workspace was
  removed.

This confirms the product UI path in an actual Electron renderer. The packaged
artifact smoke remains pending until `pnpm package:desktop` is run.
