# Lyrics Grammar Sidecar Acceptance

This checklist verifies the complete product path. The automated gate uses
temporary fixtures only. For the desktop walkthrough, use an isolated temporary
workspace rather than the real user library.

## Automated Preconditions

```bash
pnpm check:lyrics-grammar
pnpm check:architecture
pnpm typecheck
pnpm check:renderer
pnpm --filter @okashi/desktop build
```

Expected: all commands pass. The cross-repository golden comparison is always
performed against the committed copy; optionally add
`--generator-dir <external-skill-dir>` to also compare the external file.

## Temporary Library Setup

1. Create a new temporary workspace accepted by the existing settings flow.
2. Create a minimal playable audio file and copy `ja-cross-line/source.lrc`
   beside it as `<song>.lrc`.
3. Copy `ja-cross-line/sidecar.json` beside it as `<song>.json`.
4. Use `ja-cross-line/translated.lrc` when checking the bilingual display.
5. Point the app workspace at this temporary library, not a real user library.

No production API is added for this walkthrough, and the fixture audio need not
be a real song. If the settings flow cannot accept synthesized audio, choose a
separate disposable copy of a local audio file with the same basenames.

## Desktop Checklist

- [ ] Start the desktop app on a development instance, add the temporary
      workspace through the existing settings flow, index it, and select the
      fixture song. Search finds the song and the original lyrics render.
- [ ] Original lyrics and accepted translations match the fixture rows; source
      text, metadata tags, timestamps, and line order are unchanged.
- [ ] Romaji / furigana behavior in the existing tokenization and lyrics panels
      remains unchanged.
- [ ] Open the full-screen learning panel and advance playback. The active
      line follows the playback clock; the corresponding block and phrase
      become active without guessing a duplicate timestamp.
- [ ] Verify `ja-cross-line` highlights both overlapping blocks when the
      active line is `今でも覚えている`.
- [ ] Verify the cross-line phrase shows both source lines and marks the current
      segment. One line may belong to multiple blocks.
- [ ] Rename the sidecar to a non-matching name. The status becomes `missing`;
      original lyrics, translations, playback, search, and single-line preview
      continue unchanged.
- [ ] Replace the sidecar with malformed JSON. The status becomes `invalid`
      with a quiet diagnostic; nothing throws and lyrics/playback remain usable.
- [ ] Replace the sidecar with the committed Schema v1 fixture. The status
      becomes `invalid/unsupported-schema-version` and asks for regeneration;
      lyrics, translations, search, and playback remain usable.
- [ ] Use the `repetition` fixture. Three exact chorus occurrences share one
      canonical phrase/meaning while the changed tails and explicit override
      remain block-specific.
- [ ] Change the first source line (or use `stale-source.lrc`). The status
      becomes `ready/partial` with only the still-alignable block; the original
      lyrics and playback still work. Replace all lines with unrelated text and
      confirm the status becomes `unmatched`.
- [ ] Restore the valid sidecar. The status returns to `ready`.
- [ ] Confirm a translation-only edit stays `ready` and does not
      change the original lyrics display.
- [ ] Confirm the metadata panel never uses the sidecar's block `meaning` as a
      per-line translation.
- [ ] Confirm single-line preview plays the selected lyric line, not a sidecar
      range; stop/replay semantics remain unchanged.
- [ ] Confirm search results and navigation are unchanged with a sidecar
      present, missing, invalid, partial, and unmatched.
- [ ] Confirm scrolling lyrics remain the sole realtime lyrics renderer; the
      grammar panel is read-only and does not become a second lyrics list.
- [ ] Check the panel with HTML-looking fixture text. It renders as text; no
      `v-html`, links, or HTML execution is introduced.
- [ ] Inspect console output: no error for missing/invalid/partial/unmatched sidecars.

## Packaged Smoke

```bash
pnpm package:desktop
pnpm check:packaged-desktop
```

Then launch the unpacked app with a temporary userData/workspace and repeat
the ready, missing, invalid, partial, and unmatched checks above. The packaged app must
still expose the existing API and retain the original lyrics/playback paths.
Use the opt-in `OKASHI_TEST_CDP_PORT` only for inspection; do not leave CDP
enabled in a release build.

## Recorded Evidence

| Check | Result | Notes |
| --- | --- | --- |
| Structural fixture gate | Pass | `pnpm check:lyrics-grammar`, 17/17 |
| Generator 39 tests | External | Run `python <generator>/scripts/selftest.py` in the generator checkout |
| Core tests | Pass | `pnpm --filter @okashi/core test`, 50/50 |
| Renderer tests | Pass | `pnpm check:renderer`, 281 pass / 1 conditional symlink skip |
| Desktop typecheck/build | Pass | `pnpm --filter @okashi/desktop build` |
| Architecture gate | Pass | `pnpm check:architecture` |
| Manual language review | Recorded | `MANUAL-QUALITY.md` |
| Packaged smoke | Pass | `0.56.0` unpacked Windows artifact; ready/missing/invalid/stale + UI verified in temporary profile |

The committed automated evidence must not depend on a developer's machine
path. Manual review evidence lives in the fixture directory, not only in chat.
