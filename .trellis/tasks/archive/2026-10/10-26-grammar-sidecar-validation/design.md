# 歌词语法 Sidecar：验证设计

## Test Layers

| Layer | Purpose |
| --- | --- |
| contract fixtures | schema and line identity |
| reader unit tests | discovery, parsing, hashes, references |
| API tests | status mapping and response shape |
| renderer tests | rendering, active-line mapping, safety |
| translation regression | prove LRC translation unchanged |
| manual quality set | grammar usefulness and correctness |
| packaged smoke | desktop runtime still works |

## Required Fixtures

```text
fixtures/
  ja-cross-line/
  ko-politeness/
  zh-conversational/
  en-enjambment/
  duplicate-lines/
  same-timestamp-bilingual/
  multiline-ass-unsupported/
  unicode-emoji-combining/
  invalid-json/
  invalid-schema/
  stale-projection/
  missing-sidecar/
  html-looking-text/
  overlapping-blocks/
  cross-block-phrase/
```

Each fixture should state:

- input LRC;
- expected projection summary;
- sidecar;
- expected status;
- expected blocks/phrases;
- what must not change.

## Translation Regression

Baseline:

1. run existing `lyrics-translator` directly on the fixture LRC;
2. save the accepted bilingual LRC;
3. run the generator workflow on a copy;
4. compare the accepted translation output line-for-line;
5. assert metadata, timestamps, line order, and source text unchanged.

Any difference outside the designed insertion of translations is a failure.

## Manual Quality Set

For each language:

- two short lyric blocks;
- at least one cross-line dependency;
- at least one ambiguous subject/reference;
- one intentionally uncertain note.

Reviewers score:

- block boundary;
- phrase boundary;
- explanation correctness;
- usefulness for a learner;
- escape from over-explanation.

Scores are advisory for generation quality, but structural validity is mandatory.

## End-to-End Script

1. Start desktop app.
2. Select a local song with LRC + sidecar.
3. Confirm original lyrics and translations.
4. Advance playback.
5. Confirm grammar block follows active line.
6. Rename sidecar → `missing`, lyrics still work.
7. Corrupt sidecar → `invalid`, lyrics still work.
8. Change source line → `stale`, lyrics still work.
9. Restore valid sidecar → `ready`.
10. Confirm search, single-line playback, and metadata panel unchanged.

## Commands

```bash
pnpm check:architecture
pnpm typecheck
pnpm test
pnpm check:renderer
pnpm --filter @okashi/desktop build
```

Optional when actually touched:

```bash
pnpm check:subtitle-pairing
pnpm check:search-recall
```
