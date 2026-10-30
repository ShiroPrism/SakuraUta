# Parent Validation Evidence

## Implementation Commits

- `F:/make-skills` `883df79`: rename Schema directory to v2 only.
- `F:/make-skills` `21e8bca`: v2 generator, repetition discovery, semantic audit, hash chain.
- `F:/SakuraUta` `a83b630`: v2 core/main contract and v1 rejection.
- `F:/SakuraUta` `ff79883`: block-level shared-span cues.

## Automated Gates

- Generator self-test: 39/39 passed.
- `git diff --exit-code -- skills/lyrics-translator`: passed.
- Cross-repository `pnpm check:lyrics-grammar`: 17/17 passed.
- Core tests: 50/50 passed.
- Renderer tests: 281 passed, 1 Windows symlink case skipped.
- `pnpm typecheck`: passed.
- `pnpm check:architecture`: 11/11 passed.
- Desktop build: passed.

## Real Sidecar Chain

The actual `ときめきエモーション` sidecar was regenerated through:

- source projection and frozen translation;
- a fresh grammar child (`01a18b94-...`) writing the v2 draft;
- deterministic candidate freeze;
- a different fresh semantic-audit child (`01a18b9a-...`);
- grammar/audit isolation proofs;
- v2-only finalizer and `validate_all.py`.

`validate_all.py` returned `ok: true` with zero errors. The production JSON now
contains 6 exact repetition groups. The three chorus core blocks share the
same 8-line canonical core; the second chorus has its own six-line variant and
each chorus tail is independently analyzed.

## Real Electron Results

After restarting the dev app so main and renderer both loaded v2:

- `/api/lyric-grammar` returned `ready` for the real song.
- Overview rendered the real v2 blocks and their `共用 N 行` metadata.
- The shared core detail displayed `与其他 2 段共用 8 行`.
- Block 6 and block 14 had the same canonical phrase and note content.
- Block 12 kept its own flower/dawn variant and reported `共用 6 行`.
- No per-phrase/note/relation reuse badge appeared.
- At 1920x1030, the reading grid was two columns with no horizontal overflow.
- At 900x700, it stacked to one column with no page/detail overflow.
- Light and dark theme measurements both preserved the 11px muted cue.
- `听本段` changed to `停止试听` with `aria-pressed=true`, marked the first line
  as `当前句`, and returned to `听本段` after stopping.
- Final tail detail rendered the faithful meaning
  “在那天那个地方，彼此许下的约定，我们两人的约定。” without editorial expansion.

The fixture's double-punctuation artifact was corrected in both repositories;
generator and app gates were rerun afterward and remained green.
