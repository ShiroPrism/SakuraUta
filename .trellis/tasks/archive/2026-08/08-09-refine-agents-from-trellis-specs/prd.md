# Refine all AGENTS.md from Trellis specs and repo structure

## Goal

Update and optimize all repository AGENTS files (`AGENTS.md`, `apps/desktop/AGENTS.md`, `packages/AGENTS.md`) by distilling stable rules from `.trellis/spec/*` and current codebase structure, so AGENTS remain concise, non-duplicative, and immediately actionable.

## User Value

- Reduce instruction drift between AGENTS and Trellis specs.
- Make each AGENTS file a clear, scoped entrypoint with minimal noise.
- Keep behavior constraints and verification obligations discoverable where contributors actually start.

## Confirmed Facts

- There are exactly three AGENTS files in scope.
- Existing AGENTS already contain strong boundaries and validation rules, but repeat details now captured in `.trellis/spec/guides/repository-architecture-and-operations.md` and `.trellis/spec/frontend/*`.
- Root AGENTS carries both global policy and some details better suited to Trellis spec references.
- Desktop and packages AGENTS are scoped correctly but can be tightened for consistency in wording and links.

## Requirements

1. Keep all three AGENTS files, preserving their scope boundaries (root/global, desktop-local, packages-local).
2. Align AGENTS language with Trellis-distilled rules while avoiding large duplicate paragraphs already codified in `.trellis/spec/*`.
3. Preserve non-negotiable operational constraints:
	- package layer must stay Node-runnable and UI-independent
	- Electron shell boundary must remain explicit
	- rebuild reminder for index/token/search/schema-sensitive changes
4. Keep verification requirements concise but explicit, including query regression baseline and desktop interaction checks.
5. Improve cross-linking so AGENTS acts as index to deeper specs/docs (`.trellis/spec`, ADRs, changelog).
6. Do not modify business code; only documentation files in AGENTS scope.

## Out of Scope

- Changing runtime behavior, architecture implementation, or test code.
- Editing changelog history or ADR content.
- Reorganizing `.trellis/spec` structure in this task.

## Acceptance Criteria

- [ ] Root `AGENTS.md` is streamlined to global guardrails and pointers, without losing critical constraints.
- [ ] `apps/desktop/AGENTS.md` and `packages/AGENTS.md` remain scoped and are wording-aligned with root policy + Trellis spec.
- [ ] All three AGENTS files explicitly retain rebuild reminder and validation matrix expectations where relevant.
- [ ] Cross-references to `.trellis/spec` and key docs are present and non-conflicting.
- [ ] No non-documentation file is modified.

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- For complex tasks, add `design.md` for technical design and `implement.md` for execution planning before `task.py start`.

## Open Questions

- None blocking. Scope and source-of-truth documents are clear.
