# Lyrics Grammar Sidecar Contract

## 1. Scope / Trigger

- Trigger: cross-layer contract between `@okashi/core`, Electron main, the
  process-local HTTP API, and the Vue renderer.
- The sidecar is a user-generated `.json` next to a local audio item's `.lrc`
  file with the same basename. Its semantic content is read-only; the only write
  exception is the timestamp-only retiming defined by ADR-0069.
- LRC remains the only source of per-line translation. The sidecar contains
  grammar-learning data only and is never used to rewrite LRC text or
  translations; the LRC editor writes timestamps only.
- Video items, non-LRC text, and `remote:` song IDs are unsupported. The feature
  never reads subtitle files for this workflow.
- `missing`, `invalid`, and `unmatched` are non-blocking product states: lyrics,
  translations, search, and playback must continue to work.

## 2. Signatures

Core contract:

```ts
buildLrcTextProjection({ songId, lines }): Promise<GrammarSourceProjection>
validateGrammarAnalysisV2(value: unknown): GrammarSchemaValidationResult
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
- The grammar projection keeps timed title/artist header rows
  (`[00:00.00]<title> - <artist>`) and excludes credit rows, empty rows, and
  non-timed tags. The scrolling-lyrics/index parser still excludes title and
  credit rows from the display. This keeps the App projection identical to the
  external generator.
- The hash is an exact fast path and generation provenance. It is not the sole
  availability gate: on mismatch the reader re-anchors by NFC source text
  (ADR-0073).

### Timeline-only retiming exception (ADR-0069)

- The app may write the production sidecar only from the source-file timeline
  editor. It never writes a sidecar while merely reading the grammar panel.
- Preconditions: the sidecar validates `ready` against the pre-edit LRC; the
  post-edit projection has the same `songId`, `lineCount`, `sourceOrder`, NFC
  text and fingerprint sequence, i.e. only `timeMs` / `endTimeMs` changed; the
  sidecar path is same-directory, non-symlink, Schema v2, valid UTF-8 and within
  the 2 MiB bound.
- Retiming updates `lines[].timeMs`, optional `lines[].endTimeMs`, every
  `lineId`, every line reference in `blocks[].lineIds` and
  `sourceSegments[].lineId`, `blocks[].startTimeMs` / `endTimeMs` (minimum and
  maximum member line time, matching the generator), and
  `source.lrcProjectionHash`.
- Retiming must not change any semantic field: `blockId`, `phraseId`,
  `meaningUnitId`, occurrence IDs, labels, notes, relations, grammar notes,
  uncertainties, meaning parts, learner text, or extensions.
- Block `lineIds` must remain source-order monotonic, but member line times may
  become non-monotonic after a line edit. Retiming is not refused; block
  `startTimeMs` / `endTimeMs` are the member minimum / maximum.
- Retiming writes only when the sidecar fully covers the current source lines.
  A `partial` sidecar or one with extra uncovered current lines is left
  untouched; the next read re-anchors in memory.
- Write order is: build and validate the new LRC and retimed JSON in memory;
  atomically write the LRC; atomically write the JSON. A JSON failure does not
  roll back the LRC and must be surfaced as partial success with a retry entry.
- Do not touch `<song>.grammar-work/source-projection.json`; it belongs to the
  external generation workflow and is rebuilt by that workflow.
- Never invoke the external Python generator or any CLI subprocess to retime or
  regenerate the sidecar.

### Schema v2 entity and occurrence contract

- Production accepts `schemaVersion: 2` only. A v1 document returns
  `invalid/unsupported-schema-version` before Schema v2 validation; there is no
  v1 adapter, alias, fallback, or dual-read path.
- A canonical phrase or meaning unit owns shared learner semantics. Each
  occurrence attaches that canonical entity to exactly one block and a
  contiguous source span. Occurrence IDs and all canonical entity IDs share one
  global uniqueness namespace.
- Repetition groups contain at least two block-local occurrences with identical
  NFC-concatenated text, at least 8 Unicode code points, one occurrence per
  block, and source-ordered contiguous segments. Overlapping groups are valid.
- A phrase or meaning-unit occurrence wholly contained in a repetition
  occurrence must have a corresponding occurrence in every member block at the
  same normalized offset. Missing mappings fail as
  `shared-occurrence-incomplete`; offset/text drift fails as
  `shared-occurrence-mismatch`.
- Generator/exact validation requires every source line to be covered by a
  block. Reader-side re-anchor validation may allow uncovered extra current
  lines; that option is never used for production writes.
- Block meaning has no text snapshot. Its ordered `parts` reference
  meaning-unit occurrences owned by the same block, do not overlap, and cover
  every block source line.
- Occurrence overrides are the only accepted semantic divergence from the
  canonical phrase/meaning unit. Phrase overrides may change role, labels,
  explanation, gloss, notes, or alternatives; meaning-unit overrides replace
  the occurrence text. Both require a non-empty reason.
- Note and uncertainty scopes require `blockIds`. A `phraseId` applies to all
  occurrences in the listed blocks; optional `occurrenceIds` narrows the scope
  and must cover each listed block without dangling IDs.
- `extensions.learnerLanguage` is required. Learner-facing strings must be
  non-blank, and CJK learner languages reject long English-only prose.
- HTML-looking text, absolute/file paths, path-bearing source basenames, and
  excessive nesting fail closed as `invalid` without affecting lyrics,
  translations, search, or playback.

### Result union

```ts
type GrammarSidecarResult =
  | {
      status: 'ready';
      projectionHash: string;
      alignment: 'exact' | 'retimed' | 'partial';
      analysis: GrammarAnalysisV2;
    }
  | { status: 'missing'; projectionHash: string }
  | { status: 'unsupported'; reason: 'video' | 'non-lrc' | 'remote' }
  | { status: 'invalid'; code: GrammarSidecarInvalidCode; message: string }
  | { status: 'unmatched'; expected: string; actual: string };
```

- All five results are valid business responses and return HTTP 200.
- `alignment` is assigned by the main-side reader: `exact` (hash match),
  `retimed` (all analysis lines matched by NFC text; timestamps may differ),
  `partial` (only fully anchorable blocks remain).
- `unmatched` means no block can be anchored. `expected` / `actual` are
  diagnostics only and never rendered as hashes.
- Missing `songId` returns 400; unsupported method returns 405; an unexpected
  service failure returns 500.
- Main reads at most 2 MiB for the sidecar and 4 MiB for the LRC, rejects
  invalid UTF-8, and rejects symlinked or escaped sidecars.

### Renderer entry and paragraph-reading behavior

- Entry is visible only for `ready`, `invalid`, or `unmatched`. `missing` and
  `unsupported` add no learning-panel entry.
- A `retimed` panel shows 「已按当前歌词自动对齐时间轴」; a `partial` panel
  shows 「部分段落无法与当前歌词对齐，仅显示可用段落」; `unmatched` shows
  「语法分析无法匹配当前歌词」. None of these states blocks lyrics, playback,
  search, or translations.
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
  the selected 「段落解析」 tab must stay selected. Reset to 「滚动歌词」 only
  when the current song explicitly reports `missing` / `unsupported`, or when
  the panel is closed/idle. Empty `result` during loading is not a reset signal.
- A `ready` panel has two explicit views: a compact block **overview** and a
  block **detail page**. The validated `GrammarBlockV2` (projected as
  `GrammarBlockPresentation`) is the only learning list unit. Do not render a
  lyric-sentence index, a single-sentence focus view, a duplicate
  current-playback card, an internal panel title above the overview, or an
  inline grammar accordion.
- Learning blocks are ordered by `startTimeMs`, then analysis document order.
  Number them deterministically as 「第 N 段」 after excluding metadata blocks.
- Identify `discourse:metadata` blocks by label fact
  (`namespace === 'discourse' && key === 'metadata'`), not by block id or time.
  Render every metadata block as its own low-weight 「歌曲信息」 navigation row
  at the top; they receive no study ordinal and no block preview control.
  Metadata opens the same detail surface but never presents a time range or
  「听本段」.
- Each learning overview row is a single native `<button>` containing:
  block ordinal, time range, a one-line source-text preview, real source-line /
  grammar-point counts, state cues, and a chevron. It must not contain complete
  source lines, `meaning`, grammar detail, preview controls, or nested buttons.
- The overview has one vertical scroll surface. Every row must satisfy
  `width <= reader content width`; active styling is painted on the bounded row
  only. Never apply `--ok-brand-subtle` to a section containing the full block or
  to the detail reading surface.
- Activating a learning or metadata row opens that block's detail view. Keep the
  overview mounted with `v-show` so returning restores its `scrollTop` and focus
  the originating row. Entering detail scrolls the detail body to the top and
  moves focus to its stable heading.
- Detail uses a fixed header and one vertical scroll body. The reading area pairs
  the complete source-line group with the complete `meaning` under 「整段意思」
  in one side-by-side grid when the grammar container is at least 640px wide; it
  stacks source then meaning below that width. This is not per-line translation:
  never split or fabricate alignment for `meaning`.
- Detail header status is a fixed-slot control: reserve a `shrink-0` status rail
  and a fixed-width preview button in the action cluster. Swapping
  「当前段」/「准备试听」/「试听中」 must not alter title position, header height, or
  action geometry.
- Detail source and meaning never clamp, truncate, fixed-height, or use an inner
  scrollbar. Use `minmax(0, ...)` grid tracks, `min-w-0` flex/grid children, and
  break-anywhere behavior for user text so long unbroken tokens cannot overflow.
- Render labels/register, grammar structure, grammar notes, uncertainties, and
  relations directly below the reading area. Omit empty sections. Do not add
  `aria-expanded`, `v-show`, 「展开语法」/「收起语法」, popovers, or nested cards for
  grammar detail.
- Fixed hierarchy labels and content must not differ by weight alone. Reading and
  section headings use `--ok-brand-text`; learner-facing phrase kinds use a
  brand-subtle/brand-text chip; grammar explanations and notes use
  `--ok-text-secondary`; machine/auxiliary text stays muted.
- A block may share source lines with another block. Keep every block as an
  independent overview row, mark overlapping rows, and keep every active block
  active. Opening one block's detail does not change playback focus or other
  active blocks.
- While detail is open, playback follows the active block collection: keep the
  selected block when it is still active (overlap-safe); otherwise switch to the
  first active learning block in document order and scroll the detail body to
  top. Metadata is never a follow target. Auto-switch must not steal keyboard
  focus; use a polite live region on the header. Song change, analysis revision,
  or invalid/unmatched state resets to overview and clears selection. **Tab unmount
  does not reset**: switching the right-column tab or closing the playback panel
  preserves the current view and selected block for the same analysis identity
  (`songId + projectionHash`); remounting restores that detail. The snapshot is
  session-only (not localStorage) and a different identity falls back to
  overview.
- The current block follows without stealing reading position: only scroll when
  every active block is completely outside the viewport; use nearest/minimal
  scrolling, never force-center a large block. A user wheel/pointer/touch
  interaction opens a 1500ms suppression window; playback changes during that
  window wait instead of clearing it. The scroll surface must cancel any
  in-flight smooth-scroll animation when the user takes control.
- A current lyric line inside the active block gets an `aria-current` plus a
  textual/icon cue in a fixed-width trailing state column that exists on every
  source row. Source lines and the meaning column use the reading-body baseline
  (`16px` / `26px`), and their first-line baselines must match. Active styling
  must not change font-weight. The cue cell keeps a fixed 16px line box and is
  baseline-aligned: the cue text baseline, not the icon, supplies the flex
  baseline, so showing or moving the cue cannot change any row's text start,
  available width, height, or top. Colour alone is insufficient. If the line
  identity is ambiguous, keep the paragraph readable and show no current-line
  marker.
- A source line that wraps inside one lyric line uses a 1em hanging indent:
  the first line starts at the column edge and continuation lines start 1em
  in. Adjacent lyric entries use an 8px group gap, so an intra-line wrap is not
  mistaken for a separate lyric line. Do not simulate the distinction by
  changing the 16px / 26px reading baseline.
- Label projections keep `raw` data but expose a stable presentation reason and
  `visibleInUi`. Only known translations or explicit `display` values render;
  bare canonical `namespace:key` fallbacks are data-only. Common register and
  role identifiers map to Chinese learner-facing terms; unknown English,
  snake_case, and namespaced technical identifiers stay hidden.
- Paragraph preview reuses `useShadowReading` with key
  `grammar-block:${blockId}`. Play the complete block without seeking the main
  player; only the detail header exposes 「听本段」 and the same control stops an
  active/pending preview. The audible end is
  `max(block.endTimeMs, display end of the block's last source line)`: sidecar
  `endTimeMs` conventionally equals that line's **start** (max `line.timeMs`),
  so using it directly cuts the last line. Resolve the line end with the shared
  `getDisplayLineEndTime` three-tier rule (own end > next line − 0.2 s > 5 s
  fallback). A single-line block whose `startTimeMs === endTimeMs` is
  previewable once the line end is derivable. Invalid or non-positive ranges
  disable preview. While previewing, show 「试听中」 in detail and temporarily
  suppress the main-playback current-block/current-line cues so the UI never
  claims two audible sources.
- Detail source lines are line-level preview targets, not a second preview
  kind. Clicking a learning block's source-line text starts a preview from that
  line to the same block audible end (`getGrammarLinePreviewRange` reuses
  `getGrammarBlockPreviewRange`; there is no second end-time rule) under the same
  `grammar-block:${blockId}` key, so the header status/stop control, left-surface
  following, and detail current-line marker need no second ownership. Clicking
  the line whose preview is active or pending stops it; clicking another line of
  the same block stops the same-key preview first, then restarts from the new
  line. Line text gets `role="button"`, Enter/Space activation, and a pointer
  cursor only for a learning block with a valid range; metadata blocks and
  invalid blocks stay inert, and a line outside the block's audible range is a
  no-op. A non-collapsed text selection suppresses click-to-play so copying text
  does not start playback, and the pending 「起句」 marker uses the clicked line
  rather than the block's first line. The fixed trailing cue column and row
  geometry must not change, and the surrounding text stays selectable.
- Activating a block preview must immediately pin the left tokenization surface
  to the block's first source line, before audio metadata is ready. Publish a
  requested segment start synchronously from `useShadowReading`; tokenization
  must then follow the playing line via `shadowPlaybackTime`. Quantize shadow
  time to the last lyric line with `line.time <= playbackTime`; tokenization
  priority is playing line → actual segment start → requested segment start →
  last pinned line. The same resolved line id drives the detail source marker
  and phrase active state. A failed/stopped preview clears playback/requested
  state but preserves the last line pinned by the user's preview until
  whole-song playback, song change, or context close. `shadowPlaybackTime`
  itself must be published strictly inside `[segment.start, segment.end)`;
  the element's real `currentTime` may already equal the next line when the
  end event fires, but that value must not reach lyric consumers. After
  preview cleanup, the detail marker may reuse the same pinned tokenization
  line for the block it just previewed, but must not invent a second
  tail-line resolver.
- Preview ownership includes the request still in `useShadowReading`'s
  metadata-probe window before `shadowActiveKey` commits; changing song,
  invalidating the sidecar, closing the panel, or unmounting must cancel only
  this panel's request through `stopShadowReading`, never through composable
  internals.
- A metadata probe that fails, is superseded, or exceeds a bounded deadline
  must release the paragraph's pending ownership. A timeout cancels the probe
  through `stopShadowReading` before commit; the UI must never remain on
  「准备试听」/「停止试听」 while no preview is playing, and main playback must
  remain untouched on the failure path.
- A `ready` result with no learning blocks shows a quiet paragraph-empty state;
  metadata blocks remain available when present. `invalid` / `unmatched` keep their
  non-blocking diagnostics and never enter the paragraph list.

## 4. Validation & Error Matrix

| Condition | Result / behavior |
| --- | --- |
| Video ID, non-LRC text path, or `remote:` ID | `unsupported`, no file read |
| LRC exists, same-name JSON absent | `missing` plus current projection hash |
| JSON cannot be read, is non-UTF-8, or exceeds limit | `invalid` |
| JSON has a symlink or resolves outside the LRC directory | `invalid` |
| JSON parse fails, declares Schema v1, or violates Schema v2 | `invalid` (v1 uses `unsupported-schema-version`) |
| Source song ID or basename differs but NFC text sequence matches | re-anchor; `ready` / `retimed` |
| Source text changed but some blocks still fully match | `ready` / `partial` |
| No block can be fully anchored | `unmatched` |
| Projection hash differs only because timestamps changed | `ready` / `retimed` |
| Only LRC translation text changes | projection unchanged; stays `ready` |
| Ambiguous `(timeMs, rawText)` match | no active line highlight; panel remains readable |
| Block has invalid/non-positive preview range | reader remains available; preview disabled |
| One line belongs to multiple blocks | all overview rows remain independent and active |
| User opens a block detail | overview stays mounted; only selected block detail renders |
| Panel unmounted and reopened for the same analysis | previous detail / block restored (session snapshot) |
| Long unbroken Sidecar text | wraps inside its grid/flex track; no horizontal overflow |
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
- Bad: render every block's full lyrics + meaning in the overview and put
  grammar behind a per-block accordion; the active wash expands to document
  height and the reader loses a compact block index.
- Bad: simulate per-line translation by splitting block-level `meaning`; that
  invents alignment the Sidecar does not provide.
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
  timestamp source/translation rows; timed title-line parity; timestamp-only
  change => `retimed`; fully changed text => `unmatched`; partial block match =>
  `partial`; translation-only change => `ready`; HTML-looking content rejected.
- Core tests: path derivation, line identity, projection hash, schema, spans,
  references, HTML guard, ordered LCS re-anchor with duplicates, extra current
  lines, partial pruning, and non-monotonic block times.
- Retiming tests (ADR-0069): global offset shifts every line and block time;
  same-timestamp group preserves primary/translation pairing; multiple timestamps
  on one physical line move independently; line-ID remap rewrites every
  reference; block time is recomputed from member lines; semantic fields are
  byte-for-byte unchanged; text/order change refuses retiming; block
  non-monotonicity is accepted; a `partial` sidecar is never written.
- Renderer tests: entry visibility; unique active-line matching; overlapping
  blocks; cross-line phrase segments; metadata partition; stable paragraph
  ordinals; overlap markers; valid/invalid preview ranges; cache clear on close;
  generation guard on song/corpus changes; overview has no full meaning/grammar
  bodies; each overview row is one button; detail contains full source + meaning
  and no grammar disclosure; container-query/minmax/min-w-0 wrapping guards;
  requested-segment tokenization priority and post-cancel pinning; fixed heading /
  phrase-kind / explanation colour tokens; no sentence-list/focus components or
  `v-html`.
- Real Electron check: at 1920×1030 and 900×700 in both themes, verify bounded
  overview rows with contained active wash, no horizontal overflow, row → detail
  → back navigation and focus/scroll restoration; detail survives a tab switch
  and a panel close/reopen for the same analysis, and resets on song change; check wide two-column and
  narrow stacked reading; inspect 500-character unbroken fixture text; preview
  one block while metadata is still pending and verify the left tokenization
  panel has already switched to its first source line; confirm heading/chip/body
  contrast in both themes; advance playback to test nearest-follow and
  manual-scroll suppression; then remove/corrupt/restore the JSON and confirm
  lyrics and playback stay available.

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
