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

## Not Yet Executed

- Manual Electron walkthrough in a running development instance.
- Packaged desktop smoke with a temporary workspace.

These are actionable in `ACCEPTANCE.md`. They are not recorded as passed until
performed on a running Electron or packaged artifact.
