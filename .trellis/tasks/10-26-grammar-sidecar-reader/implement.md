# 歌词语法 Sidecar：Reader 实施计划

## Ordered Work

1. Freeze Schema v1 and hash test vectors.
2. Add shared types and pure helpers to `@okashi/core`.
3. Fix stable ordering in `/api/song-lines` (`timestamp, id`).
4. Align `lineTokenLookup` with positional text/translation classification.
5. Build `grammarSidecar` service:
   - path derivation;
   - bounded read;
   - schema validation;
   - projection hash;
   - association checks.
6. Add HTTP handler and response types.
7. Add `apiClient.lyricGrammar()`.
8. Add offline tests for all five statuses and Unicode/duplicate edge cases.

## Tests First

- path derivation for nested directories;
- `.lrc` vs `.ass` / `.srt`;
- local audio vs video vs remote;
- missing file;
- malformed JSON;
- wrong schema version;
- wrong projection hash;
- translation-only LRC change;
- duplicate text at different times;
- duplicate text at same time;
- third and later same-timestamp rows;
- emoji and surrogate pairs;
- combining characters NFC/NFD;
- cross-line phrase spans;
- one line in multiple blocks;
- dangling relation / scope.

## Security Tests

- oversized file;
- invalid UTF-8;
- JSON with HTML-looking text;
- absolute-path-like `lrcFile`;
- symlink pointing outside the LRC directory;
- file replaced between stat and read.

## Validation Commands

```bash
pnpm check:architecture
pnpm typecheck
pnpm test
pnpm check:renderer
pnpm --filter @okashi/desktop build
```

## Out of Scope

- no generation;
- no repair;
- no file watcher;
- no DB content table;
- no UI components beyond response types.
