# Lyrics Grammar Sidecar Fixtures

Environment-independent fixtures for the Schema v2 lyrics grammar reader,
renderer projection, and external generator contract. `catalog.json` is the
machine-readable index; the human acceptance script is in `ACCEPTANCE.md`.

## Run

```bash
pnpm check:lyrics-grammar
```

Optional cross-repository comparison against a generator checkout:

```bash
pnpm check:lyrics-grammar --generator-dir <external-skill-dir>
```

The committed `golden-vectors.json` is always used first, so the default test
works without a second repository. The optional path may also be supplied via
`LYRICS_GRAMMAR_GENERATOR_DIR`; no machine path is committed.

## Cases

| Fixture | Proves |
| --- | --- |
| `ja-cross-line` | cross-line phrase, overlapping blocks, repeated line, grammar relation |
| `ko-politeness` | `해요` register and a polite request |
| `zh-conversational` | reported speech and contrastive `却` |
| `en-enjambment` | object complement split across a lyric line break |
| `same-timestamp-third-row` | first source row wins; third row stays a translation |
| `unicode-duplicate` | emoji, combining sequence, code-point spans, repeated identity |
| `repetition` | compact synthetic case with three exact shared occurrences, changed tails, shared phrase/meaning occurrences, an explicit override, and multi-block notes/relations |
| `ja-cross-line/stale-source.lrc` | source edit produces a changed projection |
| `invalid/*` | malformed JSON, explicit Schema v1 rejection, HTML-looking text, dangling references, third-row duplicate |
| `golden-vectors.json` | external generator identity/hash vectors |
| `schema-v2.json` | exact generator Schema v2 pinned against the embedded `@okashi/core` validator |

Every ready fixture follows the same ownership rule: the LRC is the only
per-line translation source; the sidecar contains blocks, phrases, relations,
notes, and uncertainty, never a second translation column. Schema v2 stores
canonical entities once and attaches block-local occurrences plus ordered
meaning-unit composition.

## What Must Not Change

- Original LRC text, metadata tags, timestamps, and line order.
- Accepted bilingual LRC rows and their baseline SHA-256.
- `romaji` / `furigana` display paths and the original playback/search behavior.
- A sidecar read failure must stay a value (`missing` / `invalid` / `unmatched` /
  `unsupported`), never a thrown error that blocks lyrics or playback. `partial`
  is a usable `ready` alignment, not a failure.

## Evidence

The automated gate validates all committed ready/invalid/partial/unmatched cases, reads
the five reader states through a temporary SQLite fixture, and compares the
generator golden vectors with `@okashi/core`. See `MANUAL-QUALITY.md` for the
advisory language-quality review and `ACCEPTANCE.md` for the packaged-app
checklist.
