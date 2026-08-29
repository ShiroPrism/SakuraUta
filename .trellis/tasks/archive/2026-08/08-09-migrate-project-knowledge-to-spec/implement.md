# Implement Plan — Migrate Project Knowledge into Trellis Spec

## Execution Checklist

1. Build repository knowledge summary from AGENTS + changelog + structure evidence.
2. Rewrite `frontend/index.md` as a real index with pre-development checklist.
3. Replace placeholder frontend guideline files with project-real conventions.
4. Add repository architecture/operations guide under `.trellis/spec/guides/`.
5. Link the new guide from `.trellis/spec/guides/index.md`.
6. Validate changed markdown files for consistency and internal links.
7. Confirm no business code files were touched.

## File Plan

- Update:
  - `.trellis/spec/frontend/index.md`
  - `.trellis/spec/frontend/directory-structure.md`
  - `.trellis/spec/frontend/component-guidelines.md`
  - `.trellis/spec/frontend/hook-guidelines.md`
  - `.trellis/spec/frontend/state-management.md`
  - `.trellis/spec/frontend/quality-guidelines.md`
  - `.trellis/spec/frontend/type-safety.md`
  - `.trellis/spec/guides/index.md`
- Create:
  - `.trellis/spec/guides/repository-architecture-and-operations.md`

## Validation

- Sanity read all changed `.trellis/spec/**/*.md` files.
- `git status --short` confirms scope limited to `.trellis/**`.
- No runtime tests required (docs-only task), but no contradictions against AGENTS constraints.

## Risky Areas / Checks

- Do not accidentally turn historical changelog notes into mandatory current behavior unless supported by AGENTS or current structure.
- Keep rebuild reminder (`pnpm dev:cli -- rebuild`) explicitly documented for index/token/schema/search-chain changes.

## Rollback Points

- Each spec file edit is independently revertible.
- If needed, drop the new guide file and revert updated indexes.
