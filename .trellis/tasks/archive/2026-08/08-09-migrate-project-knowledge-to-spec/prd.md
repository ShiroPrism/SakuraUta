# Migrate project knowledge from AGENTS and changelog into Trellis spec

## Goal

Migrate repository-level operating knowledge from `AGENTS.md`, `apps/desktop/AGENTS.md`, `packages/AGENTS.md`, existing `change-log/*.md`, and the current source tree layout into Trellis spec documents so future sessions can follow project conventions without relying on scattered docs.

## User Value

- Reduce ramp-up time for future AI and human contributors.
- Make project boundaries, validation standards, and historical architecture decisions discoverable from `.trellis/spec/*`.
- Keep migration documentation-only: do not modify application or package business logic.

## Confirmed Facts

- Current Trellis spec structure contains `guides/` and `frontend/` with largely template placeholders in `frontend/*.md`.
- The repository maintains three AGENTS entry points:
	- root `AGENTS.md` (global boundaries, commands, verification matrix)
	- `apps/desktop/AGENTS.md` (desktop shell boundaries and renderer/main constraints)
	- `packages/AGENTS.md` (core package boundaries and validation)
- `change-log` currently tracks versions `0.1.0` through `0.9.3`, including major architecture milestones (CLI baseline, desktop shell, NLP engine migrations, indexing/search improvements, quality and build hardening).
- Source structure is monorepo-based with major roots: `apps/desktop`, `packages/*`, `assets`, `data`, `doc`, `scripts`.

## Requirements

1. Produce Trellis spec content that captures stable operational knowledge from AGENTS and changelog, not transient debugging logs.
2. Keep all changes under Trellis/task documentation paths (for this task, target `.trellis/spec/**` and task artifacts only).
3. Preserve existing project architecture boundaries explicitly:
	 - `packages/*` are Node-runnable core capabilities.
	 - Electron app is shell/UI boundary with clear Main/Preload/Renderer separation.
4. Include an actionable verification matrix in spec docs aligned with current AGENTS expectations.
5. Summarize changelog history into durable guidance (milestones, constraints, recurring operational rules), avoiding release-note duplication.
6. Update frontend spec placeholders with repository-real conventions where evidence exists (Vue renderer, Tailwind usage, API/type sync boundaries).
7. Do not edit business code files in `apps/**`, `packages/**`, or runtime scripts.

## Out of Scope

- Any functional change to search, indexing, NLP, desktop runtime, build pipeline, or API behavior.
- Rewriting historical `change-log/*.md` content.
- Creating new product features or test cases.

## Acceptance Criteria

- [x] `.trellis/spec/frontend/*.md` no longer contains generic placeholder text and reflects real repository conventions.
- [x] At least one repository-level Trellis spec document exists (or is updated) to centralize architecture boundaries, source map, and validation commands derived from AGENTS/changelog.
- [x] Spec content includes explicit rebuild reminder guidance for search/index/schema/tokenization changes.
- [x] No business code file outside `.trellis/**` is modified.
- [x] Task artifacts (`prd.md`, `design.md`, `implement.md`) reflect finalized scope and execution plan.

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- For complex tasks, add `design.md` for technical design and `implement.md` for execution planning before `task.py start`.

## Open Questions

- None blocking. Scope and target are constrained to documentation migration inside Trellis spec.
