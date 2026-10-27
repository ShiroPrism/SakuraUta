# Lyrics Grammar Sidecar Contract

## 1. Scope / Trigger

- Trigger: cross-layer contract between `@okashi/core`, Electron main, the
  process-local HTTP API, and the Vue renderer.
- The sidecar is a user-generated, read-only `.json` next to a local audio
  item's `.lrc` file with the same basename.
- LRC remains the only source of per-line translation. The sidecar contains
  grammar-learning data only and must never rewrite the LRC.
- Video items, non-LRC text, and `remote:` song IDs are unsupported. The feature
  never reads subtitle files for this workflow.
- `missing`, `invalid`, and `stale` are non-blocking product states: lyrics,
  translations, search, and playback must continue to work.

## 2. Signatures

Core contract:

```ts
buildLrcTextProjection({ songId, lines }): Promise<GrammarSourceProjection>
validateGrammarAnalysisV1(value: unknown): GrammarSchemaValidationResult
validateGrammarAnalysisAgainstProjection({
  analysis,
  projection,
  lrcFile
}): Promise<GrammarProjectionValidationResult>
```

Main service and transport:

```ts
deriveGrammarSidecarPath(textPath: string): string
readGrammarSidecar({ dbPath, songId }): Promise<GrammarSidecarResult>

GET /api/lyric-grammar?songId=<encoded songId>
```

The HTTP handler is transport only. File discovery, parsing, schema validation,
projection checks, and reference checks stay in the main-side service and core.

## 3. Contracts

### Path and source identity

- Derive the sidecar path from the resolved LRC `text_path`: same directory,
  same basename, `.json` extension. Do not construct it from `songId`.
- A sidecar line ID is derived from:
  `songId + timeMs + sameTimestampOrdinal + role + NFC(text)`.
- Do not use `song_lyrics.id`, a bare timestamp, array position, or display-line
  index as identity. The database ID can change after rebuild, and a timestamp
  can contain source and translation rows.
- `sourceOrder` is the physical LRC order after empty timed rows are removed.
  Do not sort projection input by timestamp.
- The projection hash covers source order, millisecond time, same-timestamp
  source ordinal, and NFC source text. It excludes translations, metadata,
  credits, and absolute paths, so editing only a translation keeps `ready`.

### Result union

```ts
type GrammarSidecarResult =
  | { status: 'ready'; projectionHash: string; analysis: GrammarAnalysisV1 }
  | { status: 'missing'; projectionHash: string }
  | { status: 'unsupported'; reason: 'video' | 'non-lrc' | 'remote' }
  | { status: 'invalid'; code: GrammarSidecarInvalidCode; message: string }
  | { status: 'stale'; expected: string; actual: string };
```

- All five results are valid business responses and return HTTP 200.
- Missing `songId` returns 400; unsupported method returns 405; an unexpected
  service failure returns 500.
- Main reads at most 2 MiB for the sidecar and 4 MiB for the LRC, rejects
  invalid UTF-8, and rejects symlinked or escaped sidecars.

### Renderer entry and active-line behavior

- Entry is visible only for `ready`, `invalid`, or `stale`. `missing` and
  `unsupported` add no learning-panel entry.
- Map an active display line to a sidecar line only when exactly one analysis
  line matches both rounded `timeMs` and exact display `rawText`.
- Zero or multiple matches produce no active grammar line; never fall back to
  source order, array index, or "first at this timestamp".
- One active line may activate multiple overlapping blocks, phrases, and
  relations. Do not choose a single "best" block.
- Keep sidecar strings as text bindings. Do not pass them to `v-html`.
- Cache is keyed by `songId` and corpus revision. The cache is cleared when the
  grammar panel closes because the app does not watch external sidecar files;
  reopening must reread the file. Switching songs clears old analysis before
  the next asynchronous response can render.
- Only a `catalog` library event invalidates the grammar cache. `tokens`
  (`enrich`) and `view` (`metadata` / duration) events must leave the visible
  grammar result and the selected tab untouched.
- While the grammar result is loading, being refetched, or in an error state,
  the selected 「语法学习」 tab must stay selected. Reset to 「滚动歌词」 only
  when the current song explicitly reports `missing` / `unsupported`, or when
  the panel is closed/idle. Empty `result` during loading is not a reset signal.

## 4. Validation & Error Matrix

| Condition | Result / behavior |
| --- | --- |
| Video ID, non-LRC text path, or `remote:` ID | `unsupported`, no file read |
| LRC exists, same-name JSON absent | `missing` plus current projection hash |
| JSON cannot be read, is non-UTF-8, or exceeds limit | `invalid` |
| JSON has a symlink or resolves outside the LRC directory | `invalid` |
| JSON parse fails or violates Schema v1 | `invalid` |
| Source song ID, basename, line set, text, role, or fingerprint disagrees | `invalid` / `source-mismatch` or `reference-invalid` |
| Projection hash differs because source text, timing, or physical order changed | `stale` |
| Only LRC translation text changes | projection unchanged; stays `ready` |
| Ambiguous `(timeMs, rawText)` match | no active line highlight; panel remains readable |
| Panel closes and JSON changes outside the app | next open rereads and returns the new state |

## 5. Good / Base / Bad Cases

- Good: one source line belongs to two blocks, and a phrase spans that line and
  the next; playback highlights both blocks and the one cross-line phrase.
- Base: the JSON is missing or invalid; the normal lyrics, line translations,
  search, and playback remain unchanged.
- Bad: generate path `join(dirname(textPath), `${songId}.json`)`; this breaks when
  `songId` is a relative library path rather than a basename.
- Bad: use `analysis.lines[activeLyricIndex]` or "first line with this time";
  same-timestamp source/translation rows make both mappings unsafe.
- Bad: keep a `missing` result after closing and reopening the panel; an
  externally generated file would remain invisible for the session.

## 6. Tests Required

Run these assertions after changing this contract:

```bash
pnpm check:lyrics-grammar
pnpm --filter @okashi/core test
pnpm check:renderer
pnpm typecheck
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

- Root gate: all five states; local/video/non-LRC/remote handling; schema and
  reference failures; Unicode code-point ranges; duplicate lyrics; same
  timestamp source/translation rows; physical source-order change => `stale`;
  translation-only change => `ready`; HTML-looking content rejected.
- Core tests: path derivation, line identity, projection hash, schema, spans,
  references, and HTML guard.
- Renderer tests: entry visibility; unique active-line matching; overlapping
  blocks; cross-line phrase segments; cache clear on close; generation guard on
  song/corpus changes; no `v-html`.
- Real Electron check: open the grammar tab, advance playback, confirm
  overlapping/cross-line highlighting, then remove/corrupt/restore the JSON and
  confirm lyrics and playback stay available.

## 7. Wrong vs Correct

#### Wrong

```ts
const sidecarPath = path.join(path.dirname(textPath), `${songId}.json`);
const activeLine = analysis.lines[activeLyricIndex];
```

#### Correct

```ts
const sidecarPath = deriveGrammarSidecarPath(textPath);
const activeLineId = resolveActiveGrammarLineId(analysis, displayLines, activeLyricIndex);
```

The correct form derives the file from the resolved LRC and accepts only a
unique `(timeMs, rawText)` match; ambiguity degrades to no highlight rather than
showing grammar for the wrong lyric.
