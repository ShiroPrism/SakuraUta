# 歌词语法 Sidecar：生成器实施计划

## Ordered Work

1. Freeze canonical LRC projection v1 and test vectors.
2. Add the external Skill under `F:\make-skills\skills\lyrics-grammar-sidecar`.
3. Add the v1 JSON Schema and a standard-library validator.
4. Add deterministic scripts for:
   - source projection;
   - translation handoff verification;
   - sidecar validation;
   - atomic finalization.
5. Add ja / ko / zh / en fixtures and cross-line examples.
6. Add self-tests for duplicate lines, same timestamps, overlapping blocks, Unicode spans, stale projection, invalid references, and HTML-looking text.
7. Update the make-skills README with discovery and invocation instructions.
8. Run all script self-tests and verify `lyrics-translator` is unchanged.

## Review Gates

- LRC is the sole per-line translation source.
- Sidecar contains no per-line translation.
- Formal generation requires isolated execution.
- Final sidecar is created only by the deterministic finalizer.
- The existing `lyrics-translator` files are byte-for-byte unchanged.

## Validation Commands

```bash
python skills/lyrics-grammar-sidecar/scripts/selftest.py
git diff --exit-code -- skills/lyrics-translator
```

If a JSON Schema validator is unavailable, the bundled validator must cover the
supported Schema subset and fail closed on unknown keywords used by the contract.
