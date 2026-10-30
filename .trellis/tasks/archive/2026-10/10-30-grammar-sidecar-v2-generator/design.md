# Generator Design

The normative technical design is the parent artifact:
`../10-30-lyrics-grammar-repetition-reuse/design.md`.

## Owned Implementation

- `skills/lyrics-grammar-sidecar/schema/v2/`
- `skills/lyrics-grammar-sidecar/references/`
- `skills/lyrics-grammar-sidecar/scripts/`
- `skills/lyrics-grammar-sidecar/fixtures/`
- `skills/sakurauta-lyrics-workflow/SKILL.md`
- `README.md`
- `skills/lyrics-grammar-sidecar/SKILL.md`

## Key Boundaries

- Repetition discovery exists only here. SakuraUta validates declared groups but
  does not duplicate the finder.
- The grammar child writes only `semantic-draft.json` and cannot write the
  production sidecar.
- The semantic-audit child writes only `semantic-audit.json` and cannot edit the
  candidate.
- Only the finalizer writes `<song>.json`.
- v2-only: no v1 fallback, dual proof, or compatibility adapter.

## Hash Chain

```text
source projection
  -> semantic-draft.json
  -> analysis-candidate.json
  -> semantic-audit.json
  -> isolation proofs(stage, artifactSha256)
  -> final <song>.json
```

Any mismatch fails before the atomic write.
