# Lyrics Grammar Sidecar Fixtures

Environment-independent fixtures for the Schema v4 lyrics grammar reader,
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
| `invalid/*` | malformed JSON, explicit v1–v3 rejection, HTML-looking text, dangling references, and invalid source ranges |
| `golden-vectors.json` | external generator line identity, content hash, Unicode slices, and bundle serialization vectors |
| `schema-v4.json` | exact generator Schema v4 pinned against the embedded `@okashi/core` validator |

The LRC supplies original lines and line translations. Schema v4 stores
canonical entities once with block-local code-point ranges and ordered
meaning-unit composition. The reader reconstructs source text and playback
times from the LRC after checking its content hash and line count.

## What Must Not Change

- Original LRC text, metadata tags, timestamps, and line order.
- Accepted bilingual LRC rows and their baseline SHA-256.
- `romaji` / `furigana` display paths and the original playback/search behavior.
- `missing`, `invalid`, `unmatched`, and `unsupported` results leave lyrics
  and playback usable.

## Evidence

The automated gate validates all committed ready/invalid/unmatched cases, reads
the five reader states through a temporary SQLite fixture, and compares the
generator golden vectors with `@okashi/core`. See `MANUAL-QUALITY.md` for the
advisory language-quality review and `ACCEPTANCE.md` for the packaged-app
checklist.
