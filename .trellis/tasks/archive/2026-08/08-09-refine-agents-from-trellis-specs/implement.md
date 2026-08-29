# Implement Plan — Refine AGENTS from Trellis Specs

## Steps

1. Rewrite root `AGENTS.md` to emphasize global constraints, structure map, validation baseline, and spec links.
2. Refine `apps/desktop/AGENTS.md` wording and references to match frontend Trellis specs.
3. Refine `packages/AGENTS.md` wording and references to match repository operations guide.
4. Ensure all AGENTS files keep critical reminders (including `pnpm dev:cli -- rebuild` trigger conditions).
5. Validate consistency across three AGENTS files (scope and overlap sanity check).
6. Verify edit scope remains documentation-only.

## Target Files

- `AGENTS.md`
- `apps/desktop/AGENTS.md`
- `packages/AGENTS.md`

## Validation

- Read back all edited AGENTS files for consistency.
- Run `git status --short` and confirm no business code changes.

## Rollback

- Revert AGENTS files individually if wording is too aggressive or ambiguous.
