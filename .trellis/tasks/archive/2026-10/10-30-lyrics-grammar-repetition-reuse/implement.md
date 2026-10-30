# Implementation Plan

## Delivery Order

1. Parent planning review and child-task activation.
2. `grammar-sidecar-v2-generator`.
3. `grammar-sidecar-v2-app-contract`.
4. `grammar-sidecar-v2-renderer-ui`.
5. Parent docs and cross-repository integration review.

Child 2 and child 3 must not start implementation until the preceding child's
schema contract and golden vectors are committed. The parent task must not be
started for implementation unless it owns a direct docs/integration change.
At implementation start, create `codex/lyrics-grammar-sidecar-v2` in both
repositories unless the user specifies another branch name.

## 1. Generator / Schema Child

### Rename gate

- [ ] Commit the pure `git mv skills/lyrics-grammar-sidecar/schema/v1
      skills/lyrics-grammar-sidecar/schema/v2` separately, without content edits.
- [ ] Fix path references in the following commit.

### Schema and scripts

- [ ] Replace the v2 schema with repetition groups, meaning units, phrase
      occurrences, multi-block scopes, and semantic overrides.
- [ ] Add deterministic repetition discovery and
      `repetition-candidates.json`.
- [ ] Split finalization into prepare/candidate freeze, semantic-audit
      verification, and atomic final write.
- [ ] Extend isolation proof to v2 with `stage` and `artifactSha256`.
- [ ] Require grammar-child and audit-child transcript IDs to differ.
- [ ] Add semantic-audit schema and report validation.
- [ ] Reject v1 proofs, schemas, and production files.

### Skill contracts

- [ ] Rewrite the grammar Skill for v2-only generation.
- [ ] Rewrite the draft contract with occurrence and meaning-part examples.
- [ ] Add the semantic audit prompt/contract and exact finalization gate.
- [ ] Update the parent workflow to dispatch translation, grammar, and audit
      children independently; accepted translation stays frozen.
- [ ] Update README discovery paths and invocation commands.

### Fixtures and self-test

- [ ] Convert all language fixtures to v2.
- [ ] Add `ときめきエモーション`-shaped exact-prefix/changed-tail fixture.
- [ ] Add three-occurrence repetition, line-break variation, overlap,
      occurrence override, missing inherited phrase/unit, and v1 rejection.
- [ ] Add semantic-audit pass/fail and hash-tamper fixtures.
- [ ] Add cross-repository v2 golden vectors.
- [ ] Run generator selftest and unchanged-translator check.

## 2. App Contract Child

- [ ] Replace core v1 types/schema/validators with v2 equivalents.
- [ ] Add meaning-part composition and coverage validation.
- [ ] Add repetition-group and shared-occurrence projection validation.
- [ ] Add phrase/unit occurrence and override checks.
- [ ] Add multi-block note/uncertainty scope checks.
- [ ] Update main reader to reject v1 with
      `invalid/unsupported-schema-version`.
- [ ] Update committed app fixtures and generator golden copy.
- [ ] Update `tests/check-lyrics-grammar.mjs` and core tests.
- [ ] Verify valid v2, v1 rejection, malformed groups, missing inherited
      occurrences, stale projection, and non-blocking states.

## 3. Renderer Child

- [ ] Update presentation types to `GrammarAnalysisV2`.
- [ ] Expand canonical phrase and meaning-unit occurrences per block.
- [ ] Apply explicit occurrence overrides without mutating canonical data.
- [ ] Derive block meaning text from ordered parts.
- [ ] Preserve active-line matching and phrase highlighting by occurrence spans.
- [ ] Add block-level shared-line summary and anchor ordinal after metadata
      partition.
- [ ] Add muted overview/detail cue without per-item reuse badges.
- [ ] Update `apps/desktop/tests/grammar-panel.test.mjs`.
- [ ] Verify no regression to preview ownership, current-line marker, focus,
      scroll, overlap, or responsive layout.

## 4. Parent Documentation and Integration

- [x] Add ADR-0051 for v2 occurrence reuse and independent semantic audit.
- [x] Update `CONTEXT.md` terms:
      faithful block meaning, repetition group, canonical phrase, occurrence,
      semantic audit; remove the old “不承诺逐行直译” ambiguity without
      creating a second per-line translation authority.
- [x] Update `.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md`.
- [x] Add `change-log/0.59.0.md`.
- [x] Bump root and `apps/desktop/package.json` to `0.59.0` only.
- [x] Confirm no internal `private` package versions were added.
- [x] Run the final cross-repository integration acceptance.
- [x] Replace the real `ときめきエモーション` v1 sidecar with a v2 file generated
      through grammar analysis, deterministic prepare, independent semantic
      audit, proof recording, and finalization.

## Validation Commands

### make-skills

```powershell
python skills\lyrics-grammar-sidecar\scripts\selftest.py
git diff --exit-code -- skills/lyrics-translator
```

### SakuraUta

```powershell
pnpm check:lyrics-grammar
pnpm --filter @okashi/core test
pnpm check:renderer
pnpm typecheck
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

### Cross-repository contract

```powershell
pnpm check:lyrics-grammar --generator-dir F:\make-skills\skills
```

The external-generator comparison must pass generator v2 fixtures and golden
vectors against the SakuraUta schema and projection validator.

## Real Electron Acceptance

- Use a v2 `ときめきエモーション` fixture/song, not a v1 sidecar.
- At 1920x1030 and 900x700, in light and dark themes:
  - the three chorus core blocks show the same shared phrase/note/relation content;
  - the overview/detail block-level cue reports the correct shared line count;
  - each chorus tail shows only its own changed-tail analysis;
  - no per-phrase reuse badges appear;
  - current line, preview, focus, scroll restoration, overlap, and layout are
    unchanged;
  - a v1 file yields the explicit regeneration message while lyrics and
    playback remain usable.

## Review Gates

1. Schema review: no ambiguous occurrence semantics, no duplicated meaning
   snapshot, no v1 compatibility path.
2. Generator review: candidate discovery is deterministic; finalizer fails on
   missing shared occurrences, audit failure, or hash mismatch.
3. App contract review: v1 is rejected once at main ingress; core owns all
   structural projection rules.
4. Renderer review: shared data is canonical, overrides are explicit, and the
   cue stays block-level.
5. Final review: cross-repo golden check and real Electron acceptance pass.

## Rollback Points

- After the schema rename commit: revert only path changes before schema work.
- After generator v2: do not update app consumers until all generator selftests
  pass.
- After app core/main v2: revert contract commit before touching renderer.
- After renderer v2: v1 fallback is intentionally unavailable; a rollback must
  regenerate v2 sidecars after restoring v1-only code.
