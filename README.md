# okashi「お歌詞」

让单词在音乐中被再次听见。

## Monorepo structure

- `apps/desktop`: Electron shell (implemented in P3)
- `packages/core`: shared domain model and common types
- `packages/jp-nlp`: Japanese NLP abstraction
- `packages/lyric-parser`: LRC parser
- `packages/indexer`: SQLite/FTS indexing pipeline
- `packages/search`: search orchestration
- `packages/cli`: CLI entrypoint

## Quick start

1. Install pnpm and Node.js 20+
2. Run `pnpm install`
3. Put matched `.lrc` + audio files under `data/library`
4. Run `pnpm dev:cli -- rebuild`
5. Run `pnpm dev:cli -- search 食べる`

Desktop (P3):

- `pnpm dev:desktop`
- `pnpm dev:desktop:browser`
- `pnpm package:desktop`

Desktop auto-index behavior:

- backend watches library paths for `.lrc` and audio file changes
- add/modify/delete events trigger debounced incremental `index` (about 2s)
- full `rebuild` is still required only for path switching or schema-level changes

Current desktop search behavior:

- `/api/search` returns grouped contract: one song per item
- each song item contains `hits[]` lines for that song
- search result count is no longer hard-capped at 20 by default

For large libraries, use incremental indexing after the first rebuild:

- `pnpm dev:cli -- index`

JSON → SQLite (JMdict):

- `pnpm convert:jmdict:db`
- default output: `data/jmdict-eng-3.6.2.db`
- optional args: `pnpm convert:jmdict:db -- --input resource/jmdict-eng-3.6.2.json --output data/jmdict-eng-3.6.2.db --table jmdict`

Search/index migration note:

- Search schema has been destructively upgraded to `song_lyrics` + `lyric_tokens`
- After upgrading code, run `pnpm dev:cli -- rebuild` once before searching

Default paths:

- Library root: `data/library`
- SQLite DB: `data/okashi.sqlite`

You can override paths with environment variables:

- `OKASHI_AUDIO_DIR`
- `OKASHI_LYRICS_DIR` (defaults to `OKASHI_AUDIO_DIR`)
- `OKASHI_LIBRARY_DIR` (legacy alias of `OKASHI_AUDIO_DIR`)
- `OKASHI_DB_PATH`
- `OKASHI_SCAN_CONCURRENCY` (default: `4`)
- `OKASHI_COMMIT_EVERY_SONGS` (default: `100`)

P2 index strategy:

- `rebuild`: full rebuild (clean and rebuild all)
- `index`: incremental update using file modification time
- concurrent scan/preprocess + batch commit threshold are configurable via env vars above
