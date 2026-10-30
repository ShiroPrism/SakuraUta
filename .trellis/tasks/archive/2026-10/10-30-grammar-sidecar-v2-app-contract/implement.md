# App Contract Implementation

## Order

1. Import the generator's finalized schema/golden contract.
2. Replace core v1 types and validators.
3. Update main v1 rejection and v2 acceptance.
4. Update fixtures, golden copy, and contract tests.
5. Mechanically adapt `renderer/utils/grammarPanel.ts` so existing UI behavior
   compiles against v2; do not add the shared cue.
6. Run App contract gates.

## Checklist

- [ ] Update core constants, types, JSON schema, and exported functions to v2-only.
- [ ] Implement repetition/occurrence/meaning/scope validation.
- [ ] Add `unsupported-schema-version` and UI-facing message.
- [ ] Update main reader to invoke v2.
- [ ] Replace/upgrade all fixture sidecars to v2; keep a v1 rejection fixture.
- [ ] Update `tests/check-lyrics-grammar.mjs` and core tests.
- [ ] Adapt renderer projection types/occurrence expansion only as needed to
      keep current UI behavior compiling; no component or layout edits.
- [ ] Run `pnpm check:lyrics-grammar`, core tests, typecheck, and architecture.

## Review Gate

No renderer work starts until core/main v2 acceptance and v1 rejection are green.
