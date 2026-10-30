# Validation Evidence

- Repository: `F:/make-skills`
- Branch: `codex/lyrics-grammar-sidecar-v2`
- Rename-only commit: `883df79`
- Implementation commit: `21e8bca`

## Checks

- `python skills\lyrics-grammar-sidecar\scripts\selftest.py`: 39/39 passed.
- `git diff --exit-code -- skills/lyrics-translator`: passed.
- `git diff --check`: passed.
- Python compile/import checks: passed.
- Strict JSON parse over 26 schema/fixture files: passed.
- Check sub-agent also ran Ruff and Mypy successfully.

## Contract Results

- v1 analysis documents, v1 isolation proofs, and existing v1 production files fail closed.
- Cross-line NFC normalization is applied after line-boundary removal.
- Deterministic candidates cover three-occurrence reuse and changed tails.
- Missing or mismatched shared phrase/meaning occurrences fail.
- Candidate, audit, proof, and final output hash chains are rechecked before writing.
- Grammar and semantic-audit child transcript IDs must differ.
