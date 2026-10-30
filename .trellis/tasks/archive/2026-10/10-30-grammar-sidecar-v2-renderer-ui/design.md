# Renderer Design

The normative technical design is the parent artifact:
`../10-30-lyrics-grammar-repetition-reuse/design.md`.

## Owned Implementation

- `apps/desktop/src/renderer/utils/grammarPanel.ts`
- `apps/desktop/src/renderer/components/GrammarBlockListPanel.vue`
- `apps/desktop/src/renderer/components/GrammarBlockDetailPanel.vue`
- `apps/desktop/src/renderer/components/GrammarSidecarPanel.vue` only if wiring changes
- `apps/desktop/tests/grammar-panel.test.mjs`

## Presentation Boundary

Core returns one validated v2 analysis. The renderer:

- groups occurrences by block;
- resolves effective override fields;
- composes meaning text;
- computes block-level repetition summaries and ordinals.

It must not recompute source identity, schema, spans, repetition matching, or
active-line candidate sets independently of existing shared helpers.

The summary calculation lives once in `grammarPanel.ts`: aggregate unique
source line IDs across all repetition occurrences for a block, collect unique
other block IDs, then let the view resolve those IDs to learning ordinals after
metadata exclusion. Overview shows the count; detail shows the ordinal or
multi-block wording.
