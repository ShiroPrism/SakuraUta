# App Contract Design

The normative technical design is the parent artifact:
`../10-30-lyrics-grammar-repetition-reuse/design.md`.

## Owned Implementation

- `packages/core/src/lyrics-grammar.ts`
- `packages/core/src/index.ts`
- `packages/core/tests/lyrics-grammar-contract.test.ts`
- `apps/desktop/src/main/services/grammarSidecar.ts`
- `apps/desktop/src/renderer/utils/grammarPanel.ts` only for mechanical v2
  presentation compatibility; no layout/cue changes.
- `tests/check-lyrics-grammar.mjs`
- `tests/fixtures/lyrics-grammar/**`

## Boundaries

- Core is the single v2 structural validator. Main only reads/vets files and
  maps versions/errors.
- Main must not implement repetition discovery.
- HTTP remains transport-only and unchanged.
- No v1 alias, adapter, or fallback.
- Renderer receives a fully validated `GrammarAnalysisV2`.
- The renderer child owns shared cues and component-level presentation; this
  child only keeps the existing UI behavior compiling against v2.
