# Validation Evidence

- Repository: `F:/SakuraUta`
- Branch: `codex/lyrics-grammar-sidecar-v2`
- Commit: `a83b630`

## Checks

- `pnpm check:lyrics-grammar --generator-dir F:/make-skills/skills/lyrics-grammar-sidecar`:
  17/17 passed.
- `pnpm --filter @okashi/core test`: 50/50 passed.
- `pnpm check:renderer`: 277 passed, 1 Windows symlink case skipped with `EPERM`.
- `pnpm typecheck`: passed.
- `pnpm check:architecture`: 11/11 passed.
- `pnpm --filter @okashi/desktop build`: passed.
- `pnpm lint`: passed during check-agent review.

## Contract Results

- Schema v1 is rejected at main ingress as `unsupported-schema-version`.
- Deep or cyclic-looking `extensions` are traversal-bounded and remain a
  non-blocking `invalid` result.
- Repetition, shared-occurrence, meaning coverage, scopes, overrides, Unicode,
  learner-language, HTML, and path guards are covered.
- Renderer projection selects per-block occurrences and composes meaning while
  retaining existing component behavior. Shared-span cues remain for the next
  child.
