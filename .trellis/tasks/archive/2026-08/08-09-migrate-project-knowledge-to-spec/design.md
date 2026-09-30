# Design — Migrate Project Knowledge into Trellis Spec

## Problem

Current project conventions live across AGENTS files and changelog history, while `.trellis/spec/frontend/*` remains mostly templated. Contributors need a Trellis-native source of truth for architecture boundaries and verification rules.

## Design Goals

1. Convert scattered conventions into stable, reusable spec docs.
2. Keep specs concise and operational, not release-note copies.
3. Preserve existing Trellis layout and avoid introducing extra hierarchy unless needed.
4. Restrict edits to documentation files only.

## Inputs and Evidence

- Root and scoped AGENTS files:
  - `AGENTS.md`
  - `apps/desktop/AGENTS.md`
  - `packages/AGENTS.md`
- Historical evolution references:
  - `change-log/0.1.0.md` to `change-log/0.9.3.md`
- Repository layout:
  - monorepo roots under `apps/`, `packages/`, `assets/`, `data/`, `docs/`, `scripts/`

## Target Spec Surface

1. Update `frontend/index.md` to act as real entry point and checklist.
2. Replace placeholder content in:
   - `frontend/directory-structure.md`
   - `frontend/component-guidelines.md`
   - `frontend/hook-guidelines.md`
   - `frontend/state-management.md`
   - `frontend/quality-guidelines.md`
   - `frontend/type-safety.md`
3. Add one repository-level guide in `.trellis/spec/guides/` for architecture boundaries + validation matrix + changelog-derived milestones.
4. Update `.trellis/spec/guides/index.md` to reference the new repository-level guide.

## Knowledge Mapping Strategy

- AGENTS -> normative rules (must/should boundaries, commands, required regressions).
- Changelog -> durable decisions and recurring risk controls (engine migrations, search/rebuild invariants, packaging/runtime constraints).
- Source tree -> concrete ownership map and module boundaries.

## Trade-offs

- We summarize changelog into milestone knowledge instead of copying every version detail.
  - Benefit: reduced noise, better long-term maintainability.
  - Cost: less exhaustive chronological detail in spec (still available in `change-log/*`).

## Compatibility and Risk

- Documentation-only changes: zero runtime behavior impact.
- Main risk is factual drift if spec over-interprets changelog.
- Mitigation: phrase uncertain items as historical notes and keep normative rules tied to AGENTS and currently visible structure.

## Rollback

- If spec text is judged inaccurate, rollback is file-level revert in `.trellis/spec/**` only.
- No schema/data/runtime rollback needed.
