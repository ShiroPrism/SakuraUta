# 歌词语法 Sidecar：Reader 设计

## Read Path

```text
songId
  → resolveSongMediaKind(dbPath, songId)
  → unsupported if video
  → resolveTextPath(dbPath, songId)
  → unsupported if not .lrc
  → derive sibling .json
  → read bounded UTF-8
  → JSON.parse
  → schema validate
  → build source projection
  → compare lrcProjectionHash
  → validate references/spans
  → result
```

## Result Model

```ts
type GrammarSidecarResult =
  | { status: 'ready'; projectionHash: string; analysis: GrammarAnalysisV1 }
  | { status: 'missing'; projectionHash: string }
  | { status: 'unsupported'; reason: 'video' | 'non-lrc' | 'remote' }
  | { status: 'invalid'; code: string; message: string }
  | { status: 'stale'; expected: string; actual: string };
```

`invalid` and `stale` messages are fixed product strings selected by code;
they never echo untrusted file content.

## Deterministic Checks

### Schema

- required top-level fields;
- `schema` and `schemaVersion`;
- `additionalProperties`;
- enum and numeric bounds;
- hash format.

### Source

- `source.lrcFile` equals actual sibling basename;
- `source.lineCount` equals projection text-line count;
- `lrcProjectionHash` equals recomputed hash.

### Lines

- every analysis line has a unique `lineId`;
- every `lineId` exists in the current projection;
- `sourceOrder`, `timeMs`, `text`, `fingerprint` all match;
- analysis contains only `role: text`;
- every current text line is covered exactly once;
- translation lines are absent.
- every block has at least one valid text `lineId`;
- every phrase has at least one valid `blockId`;
- a block may contain a line multiple times? **No** — within one block, each `lineId` is unique.

### Segments

- `start >= 0`;
- `end > start`;
- `end <=` projected code-point length;
- `text` equals the source slice;
- segment line belongs to the containing phrase/block scope.

### References

- every block `lineIds[]` exists;
- every block `lineIds[]` has no duplicate entry;
- every phrase `blockIds[]` exists;
- every phrase `blockIds[]` has no duplicate entry;
- every relation phrase exists;
- every grammar-note scope exists;
- every uncertainty scope exists;
- IDs are unique within their category.

## Projection Hash Input

Use an explicit, versioned canonical payload:

```text
sakurauta-lrc-text-projection-v1
\n
<songId>
\n
<lineCount>
\n
<timeMs>\0<ordinal>\0<NFC(text)>
\n
...
```

Rules:

- `timeMs` is an integer;
- `ordinal` counts only **text** rows at the same rounded millisecond;
- source order is ascending;
- NFC is applied only to the hash payload;
- display text remains byte-for-byte as parsed;
- hash is SHA-256 over UTF-8.

## HTTP

`GET /api/lyric-grammar?songId=...`

Status handling:

| Business status | HTTP |
| --- | --- |
| `ready` | 200 |
| `missing` | 200 |
| `unsupported` | 200 |
| `invalid` | 200 |
| `stale` | 200 |

Only malformed request / missing `songId` → 400.
Only unexpected service failure → 500.

This keeps expected product states out of the transport error channel,
consistent with the app's Anki result-shape convention.

## Module Placement

- `packages/core/src/lyrics-grammar.ts` — types, schema version, ID/hash helpers.
- `apps/desktop/src/main/services/grammarSidecar.ts` — file + validation service.
- `apps/desktop/src/main/handlers/grammarHandlers.ts` — transport only.
- `apps/desktop/src/renderer/utils/apiClient.ts` — request method.

No `new Database` outside `indexDb.ts`.
