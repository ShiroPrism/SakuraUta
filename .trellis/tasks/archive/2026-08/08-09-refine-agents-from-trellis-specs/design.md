# Design — Refine AGENTS from Trellis Specs

## Problem

AGENTS files are the first-touch instruction surface, but some content now overlaps with Trellis specs and can drift over time. We need concise AGENTS with stable guardrails and reliable links to deeper references.

## Design Goals

1. Keep AGENTS short, high-signal, and scoped.
2. Preserve mandatory operational constraints and regression obligations.
3. Move verbose rationale to references rather than duplicate it.
4. Keep existing Trellis managed block intact.

## Inputs

- `AGENTS.md`
- `apps/desktop/AGENTS.md`
- `packages/AGENTS.md`
- `.trellis/spec/guides/repository-architecture-and-operations.md`
- `.trellis/spec/frontend/index.md`
- Current repository structure (`apps/desktop`, `packages/*`, `docs/adr`, `change-log`).

## Approach

- Root AGENTS:
  - keep global guardrails, boundary constraints, and high-level verification matrix
  - add explicit reference to Trellis specs as deeper source
  - remove or condense duplicated explanatory text
- Desktop AGENTS:
  - keep renderer/main/preload boundary and desktop-specific checks
  - align wording with Trellis frontend invariants
- Packages AGENTS:
  - keep package independence and build/test/search smoke obligations
  - align terminology around index/token/search/schema-sensitive changes

## Risk and Mitigation

- Risk: over-condensing AGENTS may hide important commands.
- Mitigation: retain command and validation sections, but convert detail-heavy context to links.

## Compatibility

- Documentation-only changes.
- No behavior or build impact.
