# Generator Implementation

## Order

1. Pure schema-directory rename commit.
2. Schema and deterministic discovery.
3. Draft/candidate/audit/finalize script split.
4. Skill and workflow contract rewrite.
5. Fixtures, golden vectors, self-test.
6. README and verification evidence.

## Checklist

- [ ] `git mv skills/lyrics-grammar-sidecar/schema/v1 skills/lyrics-grammar-sidecar/schema/v2` in a rename-only commit.
- [ ] Implement v2 schema and deterministic repetition candidates.
- [ ] Implement candidate freeze and semantic-audit validation.
- [ ] Implement v2 isolation proofs and distinct child IDs.
- [ ] Implement v2-only finalizer and validators.
- [ ] Update all fixtures and add repetition/audit negative cases.
- [ ] Update Skill, draft contract, parent workflow, and README.
- [ ] Run `python skills\lyrics-grammar-sidecar\scripts\selftest.py`.
- [ ] Confirm translator unchanged with `git diff --exit-code -- skills/lyrics-translator`.

## Review Gate

No App implementation may start until the v2 schema, fixture examples, golden
vectors, and invocation commands are reviewed and committed.
