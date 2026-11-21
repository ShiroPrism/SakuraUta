# Lyrics Grammar Sidecar Validation Evidence

> Historical evidence from 2026-10-26. ADR-0073 later replaced the `stale`
> terminal state with `unmatched` and made timestamp-only changes re-anchor as
> `retimed`; see `change-log/0.80.6.md` for the current behavior.

- Date: 2026-10-26
- Scope: external generator, core/reader contract, renderer projection, integration validation
- Product runtime: Electron desktop; no browser-only path added

## Automated Results

| Check | Result |
| --- | --- |
| `pnpm check:lyrics-grammar` | 13/13 passed |
| Generator `python skills/lyrics-grammar-sidecar/scripts/selftest.py` | 29/29 passed |
| Cross-repository contract | 3/3 golden vectors + ja/ko/zh/en/edge sidecars accepted by `@okashi/core` |
| `pnpm --filter @okashi/core test` | 46/46 passed |
| `pnpm check:renderer` | 230 passed, 1 Windows symlink case skipped |
| `pnpm typecheck` | passed |
| `pnpm check:architecture` | passed |
| `pnpm --filter @okashi/desktop build` | passed |
| `pnpm package:desktop` | passed (`0.56.0`, Windows NSIS + unpacked) |
| `pnpm check:packaged-desktop` | passed (packaged API/resources/privacy) |
| `git diff --exit-code -- skills/lyrics-translator` | generator checkout unchanged |

## Contract Evidence

- Generator and App use the same projection version, line-id payload,
  fingerprint payload, and projection-hash payload.
- Projection input preserves physical LRC line order, so reordering text lines
  cannot be masked by timestamp sorting.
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
- Cross-line phrase `surface`, global entity ID uniqueness, source-language
  membership/span overlap, and self-relations are validated before `ready`.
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

This confirms the product UI path in an actual Electron renderer.

## Packaged Electron Evidence

Performed on 2026-10-26 against the unpacked `0.56.0` Windows artifact with
`OKASHI_TEST_USER_DATA_DIR`, opt-in CDP on `9444`, and a temporary workspace.
The workspace contained a 10-second synthetic WAV, the ja cross-line LRC, and
the generated sidecar. The real user library and profile were not touched.

Observed:

- `pnpm package:desktop` produced `SakuraUta-0.56.0-setup-x64.exe` and the
  unpacked app; `pnpm check:packaged-desktop` reported mode `packaged`,
  version `0.56.0`, required resources present, and no personal data leaked.
- The packaged app indexed the temporary song and `/api/song-lines` returned
  all four source rows plus their LRC translations.
- `/api/lyric-grammar` returned `ready` after the temporary fixture's
  `source.lrc` reference was changed to the song's real basename.
- The packaged UI opened `语法学习`; at 5.2 seconds it highlighted both
  overlapping blocks (`b_sentence`, `b_memory`) and the `p_remember` phrase.
  Cross-line phrase source segments and labels rendered as text; no `v-html`
  was present.
- `/api/lyrics-metadata` continued to read all four per-line translations from
  the LRC, while the sidecar supplied only block meanings and grammar data.
- Removing the JSON returned `missing` and, after closing/reopening the panel,
  the `语法学习` entry disappeared while playback and lyrics stayed usable.
- Malformed JSON returned `invalid/json-parse`; a changed source line returned
  `stale`; restoring the original LRC and JSON returned `ready` and restored
  the learning panel.
- The temporary packaged profile/workspace was removed and the default
  development instance was restarted afterward.

Residual packaged caveat: the Windows symlink rejection case remains a
conditional skip because creating symlinks locally returns `EPERM`; the
reader's symlink/escape checks are covered by the service contract tests on
platforms that permit link creation.
