# Validation Evidence

Date: 2026-10-26
Branch: `codex/lyrics-grammar-sidecar-validation`

## Scope

This validation batch adds fixtures and acceptance documentation only. Product
runtime code in `packages/core`, the sidecar reader, HTTP handler, and renderer
panel was left unchanged.

## Requested Deliverables

| Deliverable | Location |
| --- | --- |
| Durable environment-independent gate | `tests/check-lyrics-grammar.mjs` + root `pnpm check:lyrics-grammar` |
| Cross-repository golden comparison | committed `tests/fixtures/lyrics-grammar/golden-vectors.json`; optional `--generator-dir` |
| Language / structure / status fixtures | `tests/fixtures/lyrics-grammar/**` |
| End-to-end acceptance checklist | `tests/fixtures/lyrics-grammar/ACCEPTANCE.md` |
| Manual quality records | `tests/fixtures/lyrics-grammar/MANUAL-QUALITY.md` |
| Change log | `change-log/0.56.0.md` |
| Product source changes | None |

## Automated Evidence

| Check | Command | Result |
| --- | --- | --- |
| Lyrics grammar gate | `pnpm check:lyrics-grammar` | 13/13 pass |
| Lyrics grammar gate (external golden) | `pnpm check:lyrics-grammar --generator-dir <external path>` | 13/13 pass |
| Generator self-test | `python skills/lyrics-grammar-sidecar/scripts/selftest.py` in the external generator checkout | 29/29 pass |
| Core tests | `pnpm --filter @okashi/core test` | 46/46 pass |
| Renderer tests | `pnpm check:renderer` | 230 pass, 1 environment-dependent symlink test skipped |
| Typecheck | `pnpm typecheck` | pass (10 projects) |
| Architecture | `pnpm check:architecture` | 11/11, all seven gates clean |
| Desktop build | `pnpm --filter @okashi/desktop build` | pass |
| Cross-repository golden | committed copy by default; optional `--generator-dir` | pass against both |

The renderer suite's existing symlink test skips on Windows when the platform
returns `EPERM`; this is not a new skip and has no bearing on sidecar fixture
coverage.

## Cross-Repository Golden Evidence

The committed copy is:

```text
tests/fixtures/lyrics-grammar/golden-vectors.json
```

Default run compares its three vectors (repeated Japanese text, same-timestamp
bilingual lines, and Unicode code-point segments) directly through
`buildLrcTextProjection` in `@okashi/core`.

Optional external comparison used the local generator checkout:

```text
LYRICS_GRAMMAR_GENERATOR_DIR=<external lyrics-grammar-sidecar skill directory>
pnpm check:lyrics-grammar --generator-dir <external path>
```

Result: committed and external golden vectors match exactly. No external path
is embedded in committed tests or fixtures.

## Fixture Coverage

- ja cross-line phrase and overlapping blocks;
- ko politeness/register;
- zh conversational reported speech and contrast;
- en enjambment/object complement;
- duplicate lyrics across timestamps;
- same-timestamp source/translation plus a third translation row;
- emoji, surrogate pair, combining characters, NFC/NFD fingerprint behavior;
- invalid JSON, invalid schema version, HTML-like text, dangling references;
- stale source projection;
- missing sidecar and unsupported video/non-LRC paths;
- HTML-looking sidecar content rejected before renderer.

The translation baseline SHA-256 for every bilingual fixture is in
`tests/fixtures/lyrics-grammar/catalog.json`. The Japanese baseline is also
checked row-by-row for metadata, timestamps, source text, and accepted
translation text.

## Manual Quality Evidence

`tests/fixtures/lyrics-grammar/MANUAL-QUALITY.md` records judgement criteria and
advisory scores for ja/ko/zh/en. Each language records a cross-line dependency,
an ambiguous subject/reference, and at least one intentionally uncertain note.

## Acceptance Evidence

`tests/fixtures/lyrics-grammar/ACCEPTANCE.md` is the executable desktop and
packaged-app checklist. It covers active-line highlighting, overlapping blocks,
cross-line phrases, ready/missing/invalid/stale non-blocking behavior,
translation/romaji/furigana invariance, search, single-line preview, scrolling
lyrics, HTML safety, and packaged smoke.

## Residual Risks

- Packaged smoke was not executed in this environment; it requires a generated
  Windows artifact and a temporary userData/workspace.
- The manual desktop walkthrough is documented but was not performed against a
  running Electron instance in this validation batch.
- Generator prose quality remains advisory; only structural validity is
  automated. Human review records are intentionally terse but auditable.

No product defect was exposed by the new gate, so no product source file was
changed.
