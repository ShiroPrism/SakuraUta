---
description: "Use when editing packages/search, packages/jp-nlp, or packages/indexer. Covers retrieval strategy, base_form and token handling, package boundaries, test expectations, and rebuild reminders after schema or indexing changes."
name: "Search Core Guidelines"
applyTo: "packages/search/src/**, packages/jp-nlp/src/**, packages/jp-nlp/test/**, packages/indexer/src/**"
---

# Search Core Guidelines

- Keep these packages Node-first and independently runnable. Do not introduce Electron, preload, renderer, or UI dependencies.
- Prefer root-cause fixes in tokenization, indexing, recall, ranking, or schema design over desktop-side filtering patches.
- Preserve package boundaries: `jp-nlp` analyzes and expands language forms, `indexer` builds and updates SQLite data, and `search` reads/query-ranks results.
- Keep SQLite access on `better-sqlite3`; do not introduce `node:sqlite` here.

## Retrieval And Matching

- Treat `base_form` matching as the primary recall path. Any change that broadens `surface` or `reading` matching must be justified against noise regressions.
- Preserve the current expectation that query expansion and token matching remain explicit and testable rather than hidden in loose substring logic.
- When changing ranking, deduplication, or gloss enrichment, keep the behavior coherent with the grouped search consumer in desktop and CLI callers.
- Avoid mixing dictionary display enrichment with recall expansion unless the task explicitly requires it and the regression risk is addressed.

## Token And Schema Changes

- Be careful with `surface`, `reading`, `base_form`, and `pos` semantics. Changes to token shape must propagate through indexer writes, search reads, exported types, and consumers.
- Schema changes in `song_lyrics`, `lyric_tokens`, or `song_state` must be treated as rebuild-requiring changes.
- Incremental indexing behavior must remain safe for add, modify, and delete flows; do not optimize away correctness checks tied to file state.

## Tests And Verification

- Search-quality changes should add or update targeted tests whenever practical. `jp-nlp/test/expandJapaneseVerbForms.test.ts` is the first place to extend verb-form regressions.
- At minimum, run `pnpm typecheck`, `pnpm test`, and one CLI smoke search after changes in these packages.
- For recall or precision changes, recheck `可愛い / かわいい`, `痛い`, `押し寄せる`, `仕込む`, and `騙す / だます`.
- If indexing, token schema, or recall inputs change, remind the user to run `pnpm dev:cli -- rebuild`.

## Implementation Bias

- Prefer deterministic, inspectable transformations over heuristic sprawl.
- Keep large-library behavior in mind: `index` is the normal maintenance path, while `rebuild` is the reset path after strategy or schema changes.
- Avoid coupling `search` to `jp-nlp` internals unless there is a clear interface-level reason.

## References

- Root rules: `AGENTS.md`
- Package rules: `packages/AGENTS.md`
- P2 status and search behavior notes: `doc/P2_STATUS.md`
- Verb-form reference: `doc/日语动词变形规律一览表.md`
- Search package notes: `packages/search/README.md`