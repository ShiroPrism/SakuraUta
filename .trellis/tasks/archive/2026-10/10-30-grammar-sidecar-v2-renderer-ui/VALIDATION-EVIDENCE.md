# Validation Evidence

- Repository: `F:/SakuraUta`
- Branch: `codex/lyrics-grammar-sidecar-v2`
- Commit: `ff79883`

## Checks

- `pnpm check:renderer`: 281 passed, 1 Windows symlink case skipped.
- `pnpm typecheck`: passed.
- `pnpm check:architecture`: 11/11 passed.
- `pnpm check:lyrics-grammar`: 17/17 passed.
- `pnpm --filter @okashi/desktop build`: passed.
- `git diff --check`: passed.

## Presentation Results

- Repetition summaries aggregate unique shared line IDs and peer block IDs.
- Overview appends `共用 N 行`; detail shows one block-level peer cue.
- Metadata is excluded from learning ordinals.
- No per-phrase/note/relation reuse badges or second discovery path.
- Narrow-header layout keeps the cue from colliding with actions.

## Real-Product Follow-Up

- The actual `ときめきエモーション` v2 sidecar has been finalized separately
  with grammar and audit proofs.
- The remaining real-machine matrix is run in the parent integration gate.
