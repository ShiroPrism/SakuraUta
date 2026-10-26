# 歌词语法 Sidecar：UI 实施计划

## Ordered Work

1. Inspect current lyrics host and decide the smallest non-duplicative mount point.
2. Add renderer types from the reader contract.
3. Add `useGrammarSidecar` with `songId` + corpus revision ownership.
4. Build status and block/phrase components.
5. Connect active playback line to block highlighting.
6. Add accessibility and non-blocking status states.
7. Add renderer tests for mapping, status, and safety.
8. Run desktop build and real-app smoke.

## Component Rules

- Reuse existing panel/chip/scroll primitives.
- Do not duplicate `LyricsDisplayPanel`.
- Do not add a global `user-select` rule.
- Do not share unrelated display preferences.
- Unknown labels render as text, not an error.

## Tests

- `ready` mapping;
- one line in two blocks;
- nested phrase spans;
- unknown labels;
- missing / invalid / stale / unsupported;
- HTML-looking explanation is escaped;
- switching songs clears or isolates prior analysis;
- corpus revision invalidates cache.

## Validation Commands

```bash
pnpm check:renderer
pnpm typecheck
pnpm --filter @okashi/desktop build
pnpm check:architecture
```

## Out of Scope

- generation button;
- editor;
- file picker;
- watcher;
- export;
- dictionary popup integration;
- video subtitles.
