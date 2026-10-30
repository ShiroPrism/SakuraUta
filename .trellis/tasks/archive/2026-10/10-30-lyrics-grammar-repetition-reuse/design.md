# 歌词语法 Sidecar v2 技术设计

## 1. Architecture

```text
make-skills
  └─ lyrics-grammar-sidecar
       ├─ repetition discovery (deterministic)
       ├─ semantic-draft validation / candidate freeze
       ├─ independent semantic audit
       ├─ final isolation + audit verification
       └─ atomic <song>.json writer

SakuraUta
  ├─ @okashi/core
  │    ├─ v2 Schema / types / reference validation
  │    └─ occurrence / meaning / repetition projection checks
  ├─ main grammarSidecar
  │    ├─ bounded file read
  │    ├─ v1 -> unsupported-schema-version
  │    └─ v2 validation
  └─ renderer
       ├─ canonical occurrence expansion
       ├─ block meaning composition
       └─ block-level shared-span cue
```

The production sidecar remains an external, read-only JSON file. No database,
HTTP contract, or app-side generation path changes. The HTTP endpoint remains
`GET /api/lyric-grammar?songId=...` with the same five result states.

## 2. Domain Model

### Canonical entity vs occurrence

- A **canonical phrase** owns the grammar semantics that remain stable wherever
  the same source span appears.
- A **phrase occurrence** attaches that phrase to one block and one source span.
- A **meaning unit** owns a learner-facing semantic unit backed by source spans.
- A **meaning-unit occurrence** attaches one meaning unit to one block.
- A **repetition group** proves that two or more block-local spans contain the
  same normalized source text.
- An **occurrence override** is the only allowed way for the same source span
  to carry different semantics in another context. It must include a reason and
  is reviewed by the semantic audit.

This replaces v1's single `blockIds + sourceSegments` phrase shape, which
cannot represent one canonical phrase with multiple exact occurrences without
duplication or ambiguity.

## 3. Schema v2

The schema id remains `sakurauta.lyrics-grammar-analysis`; `schemaVersion`
becomes `2`. Production files only accept v2.

### Top level

```json
{
  "schema": "sakurauta.lyrics-grammar-analysis",
  "schemaVersion": 2,
  "source": {},
  "lines": [],
  "repetitionGroups": [],
  "meaningUnits": [],
  "blocks": [],
  "phrases": [],
  "relations": [],
  "grammarNotes": [],
  "uncertainties": [],
  "extensions": {
    "learnerLanguage": "zh-CN"
  }
}
```

`source`, `lines`, source identity, projection hash, learner language, HTML
rejection, Unicode code-point spans, and global ID uniqueness keep their v1
security and identity rules.

### Repetition group

```json
{
  "repetitionId": "rep_chorus_star",
  "occurrences": [
    {
      "occurrenceId": "repo_chorus1_shared",
      "blockId": "b_chorus1",
      "sourceSegments": [
        {"lineId": "l_line13", "start": 0, "end": 10, "text": "ときめきエモーション"}
      ]
    },
    {
      "occurrenceId": "repo_chorus3_shared",
      "blockId": "b_chorus3",
      "sourceSegments": [
        {"lineId": "l_line40", "start": 0, "end": 10, "text": "ときめきエモーション"}
      ]
    }
  ]
}
```

- At least two occurrences are required.
- One group has at most one occurrence per block.
- Each occurrence belongs to one learning block and covers a contiguous source
  span. Consecutive segments may move only to the immediately next source line;
  the previous segment must end at that line's end and the next segment must
  start at code point 0.
- Occurrence text is concatenated in source order and NFC-normalized. All
  occurrences in one group must produce the same string.
- Internal whitespace is significant. Source line boundaries themselves are
  not characters in the compared string.
- Groups shorter than 8 Unicode code points are not emitted by the generator.
  The app validator enforces the same minimum on declared groups.
- The anchor is the occurrence whose first source line has the lowest
  `sourceOrder`.
- Overlapping groups are valid.

### Meaning unit

```json
{
  "meaningUnitId": "mu_chorus_shared",
  "text": "怦然心动，总有一天要来到你身旁……",
  "labels": [],
  "confidence": 0.94,
  "occurrences": [
    {
      "occurrenceId": "muo_chorus1_shared",
      "blockId": "b_chorus1",
      "sourceSegments": []
    },
    {
      "occurrenceId": "muo_chorus3_shared",
      "blockId": "b_chorus3",
      "sourceSegments": []
    }
  ]
}
```

- `text` is a faithful learner-facing synthesis of the occurrence source spans.
- Canonical `text` is shared by every occurrence unless that occurrence has an
  explicit `semanticOverride`.
- A meaning unit may cover multiple lines, but not non-contiguous source text.
- Every meaning-unit occurrence used by a block must belong to that block.

### Block meaning composition

```json
{
  "blockId": "b_chorus3",
  "meaning": {
    "parts": [
      {
        "meaningUnitOccurrenceId": "muo_chorus3_shared"
      },
      {
        "meaningUnitOccurrenceId": "muo_chorus3_tail",
        "textBefore": "，最终"
      }
    ]
  }
}
```

- Effective block meaning is the ordered concatenation of
  `textBefore + effectiveMeaningUnitText`.
- Parts must be source ordered, non-overlapping, and cover every `lineId` in the
  block at least once.
- `textBefore` is local connective text; it is learner-facing, length-limited,
  and semantically audited.
- There is no duplicated `block.meaning.text` snapshot. Renderer and validators
  both derive it from the same parts.

### Phrase and occurrence

```json
{
  "phraseId": "p_tokimeki_emotion",
  "kind": "phrase",
  "surface": "ときめきエモーション",
  "role": "exclamatory_theme",
  "labels": [],
  "explanation": "……",
  "gloss": "怦然心动的情绪",
  "confidence": 0.94,
  "occurrences": [
    {
      "occurrenceId": "po_tokimeki_chorus1",
      "blockId": "b_chorus1",
      "sourceSegments": []
    },
    {
      "occurrenceId": "po_tokimeki_chorus3",
      "blockId": "b_chorus3",
      "sourceSegments": []
    }
  ]
}
```

- `surface` must equal the concatenated text of every occurrence.
- A phrase can occur more than once in one block.
- Relations reference canonical phrase IDs and therefore apply to every
  occurrence.
- An occurrence override may replace `role`, `labels`, `explanation`, `gloss`,
  `notes`, or `alternatives`; it must include a non-empty `reason`.

### Note / uncertainty scope

```json
{
  "scope": {
    "blockIds": ["b_chorus1", "b_chorus3"],
    "phraseId": "p_tokimeki_emotion"
  }
}
```

- `blockIds` is required.
- Without `phraseId`, the note is block-scoped and `occurrenceIds` is absent.
- With `phraseId`, the note applies to all occurrences of that phrase in the
  listed blocks.
- `occurrenceIds` may narrow the note to explicit phrase occurrences.
- One canonical note can therefore cover both chorus blocks without duplication.

## 4. Repetition Discovery and Completion

Repetition discovery is owned only by `make-skills`; SakuraUta validates
declared groups but does not run discovery.

The generator:

1. excludes metadata blocks from repetition discovery;
2. concatenates each learning block's source lines without line-boundary
   characters while retaining a code-point-to-line map;
3. finds maximal common contiguous substrings between every block pair;
4. discards matches shorter than 8 code points;
5. merges identical strings spanning the same block set into one group;
6. drops a match fully contained by a longer match with the same source spans;
7. orders occurrences by anchor source order and occurrences by block order.

The deterministic candidate tool writes `repetition-candidates.json`. The
grammar child may not invent repetition groups: every candidate must appear in
the semantic draft. Overlapping candidates may produce overlapping groups.

The finalizer recomputes candidates from the semantic draft's block boundaries
and fails if a candidate is missing, altered, or no longer exact. The app
validator only checks declared group structure and canonical-occurrence
projection; this avoids a second discovery implementation in SakuraUta.

## 5. Shared-Occurrence Validation

For every repetition group:

1. all segment spans resolve to source text and lie inside their block;
2. the concatenated normalized text is identical across occurrences;
3. group and occurrence IDs are unique;
4. occurrence spans are contiguous and source ordered;
5. there is at most one occurrence per block.

For each phrase or meaning-unit occurrence wholly contained in a repetition
occurrence:

1. compute its canonical offset range inside the repeated text;
2. require a corresponding occurrence for every member of that repetition
   group;
3. require the corresponding source span to map to the same canonical offset
   range;
4. require canonical prose to remain shared; allow only an explicit occurrence
   override.

Missing mapped occurrences fail with `shared-occurrence-incomplete`.
Span mismatches fail with `shared-occurrence-mismatch`.

## 6. Semantic Audit

### Pipeline

```text
semantic-draft.json
  -> prepare.py
       validates projection, frozen translation, v2 structure,
       repetition completion, and source-field normalization
       writes analysis-candidate.json
       writes candidate SHA-256
  -> fresh semantic-audit child
       writes semantic-audit.json only
  -> record_isolation.py --stage semantic-audit
  -> finalize.py
       requires candidate hash, audit pass, and distinct child IDs
       atomically writes <song>.json
```

### Audit report

```json
{
  "schema": "sakurauta.lyrics-grammar-semantic-audit",
  "auditVersion": 1,
  "candidateSha256": "sha256:...",
  "learnerLanguage": "zh-CN",
  "status": "pass",
  "reviewedBlockIds": [],
  "reviewedMeaningUnitIds": [],
  "findings": []
}
```

- `reviewedBlockIds` and `reviewedMeaningUnitIds` must exactly match the
  candidate.
- A `pass` status requires no `error` finding.
- Findings use stable codes: `unsupported-addition`, `translation-mismatch`,
  `shared-drift`, `coverage-gap`, `missing-source-evidence`, `other`.
- The audit is independent: grammar-child and audit-child transcript IDs must
  differ, and both must differ from the parent when a parent ID is present.

### Isolation proof v2

```json
{
  "schema": "sakurauta.lyrics-grammar-isolation-proof",
  "isolationVersion": 2,
  "stage": "grammar-analysis",
  "method": "native-subagent",
  "context": "non-forked-transcript",
  "transcriptIsolated": true,
  "childTranscriptId": "...",
  "parentTranscriptId": "...",
  "sourceProjectionHash": "sha256:...",
  "artifactSha256": "sha256:..."
}
```

The grammar proof binds `semantic-draft.json`; the audit proof binds
`semantic-audit.json`. The audit report binds `analysis-candidate.json`.
Finalization rechecks the full hash chain.

## 7. SakuraUta Contract Changes

### Core

- Replace v1 public types/functions with v2 equivalents; do not keep aliases
  that imply v1 support.
- Add v2 types for repetition groups, meaning units, phrase occurrences, and
  multi-block note scopes.
- Keep the projection hash, line identity, fingerprint, Unicode span, HTML,
  and source basename contracts unchanged.
- Add deterministic validators for repetition equality, meaning coverage,
  shared-occurrence projection, and scope references.

The public functions should be:

```ts
validateGrammarAnalysisV2(value: unknown): GrammarSchemaValidationResult
validateGrammarAnalysisAgainstProjection({
  analysis,
  projection,
  lrcFile
}): Promise<GrammarProjectionValidationResult>
```

`GrammarSidecarResult.ready.analysis` becomes `GrammarAnalysisV2`.

### Main

- Parse JSON once, inspect `schemaVersion`, and return
  `invalid/unsupported-schema-version` for v1 before v2 schema validation.
- Keep bounded reads, symlink/escape checks, projection hash, and non-blocking
  states unchanged.
- Add the user-facing message: “语法分析文件是旧版 v1，请重新生成 Schema v2 文件。”

### Renderer projection

- Resolve a phrase occurrence per block; canonical semantics remain shared but
  effective fields honor explicit occurrence overrides.
- Build effective block meaning text from ordered parts.
- Keep active-line matching based on unique `(rounded timeMs, rawText)` and
  occurrence source segments.
- Compute a block-level repetition summary from `repetitionGroups`; derive
  anchor ordinals after metadata exclusion.

## 8. UI

- Overview metadata line appends muted text `共用 N 行` when the block has any
  repetition occurrence.
- Detail header adds one muted block-level cue:
  - two occurrences: `与第 N 段共用 M 行`;
  - three or more: `与其他 K 段共用 M 行`.
- M is the count of unique source lines covered by all repetition spans of that
  block.
- Do not badge individual phrases, notes, relations, or meaning units.
- Do not change block order, overlap marker, current-block marker, preview
  behavior, focus, scroll, or reading layout.

## 9. Compatibility and Rollout

- No dual-read, migration, or v1 fallback.
- Existing v1 sidecars become `invalid/unsupported-schema-version` and remain
  non-blocking.
- No database migration.
- `F:/make-skills` and `F:/SakuraUta` are committed separately, with the
  generator/schema commit first and the app contract/UI commits after it.
- Rollback is a normal code revert. Any v2 JSON produced under this contract
  must be regenerated if reverting to a v1-only app.

## 10. Verification Strategy

- Cross-repository golden vectors pin line identity, projection hash, v2 shape,
  repetition matching, and semantic-audit hash chaining.
- Generator selftests cover exact repetition, line-break variation, changed
  tails, missing inherited occurrences, overrides, v1 rejection, injection
  guards, audit failure, and atomic writes.
- Core/main tests cover v2 acceptance, v1 rejection, malformed groups, span
  mapping, meaning coverage, scope references, stale projection, and
  non-blocking state behavior.
- Renderer tests cover occurrence expansion, shared meaning composition,
  override precedence, current-line highlighting, block-level cue, and
  duplicate-free grammar items.
- Real Electron verification uses a v2 sidecar for the `ときめきエモーション`
  fixture/song and exercises overview, detail, current line, preview, and both
  themes at wide and minimum window sizes.

## 11. Trade-offs

- Schema v2 is more complex than prompt-only reuse, but it removes duplicate
  semantic truth and makes inheritance verifiable.
- Exact matching intentionally misses near-repeats. Those spans must be
  analyzed again; the product accepts this to avoid false reuse.
- Generator-owned discovery avoids duplicating the matching algorithm in the
  app. The app still fails closed on malformed or incomplete declared groups.
- The semantic audit is non-deterministic, but its candidate hash, reviewed-ID
  coverage, isolation proof, and pass/fail gate make it a bounded finalization
  requirement rather than a self-review checkbox.
- v2-only is acceptable only because the app currently has no external user
  data, as confirmed by the product owner.

## 12. Child Task Map

1. `grammar-sidecar-v2-generator` — make-skills schema, discovery, finalizer,
   audit workflow, fixtures, selftests.
2. `grammar-sidecar-v2-app-contract` — core v2 types/validation, main v1
   rejection, app fixtures and contract tests; depends on child 1's schema.
3. `grammar-sidecar-v2-renderer-ui` — occurrence-aware presentation, block
   meaning composition, shared-span cue, renderer tests; depends on child 2.
4. Parent — glossary, ADR, Trellis sidecar contract, version/change-log,
   cross-repository integration and final acceptance.
