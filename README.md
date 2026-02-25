# okashi「お歌詞」

让单词在音乐中被再次听见。

## Monorepo structure

- `apps/desktop`: Electron shell (planned)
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

For large libraries, use incremental indexing after the first rebuild:

- `pnpm dev:cli -- index`

Default paths:

- Library root: `data/library`
- SQLite DB: `data/okashi.sqlite`

You can override paths with environment variables:

- `OKASHI_LIBRARY_DIR`
- `OKASHI_DB_PATH`
- `OKASHI_SCAN_CONCURRENCY` (default: `4`)
- `OKASHI_COMMIT_EVERY_SONGS` (default: `100`)

P2 index strategy:

- `rebuild`: full rebuild (clean and rebuild all)
- `index`: incremental update using file modification time
- concurrent scan/preprocess + batch commit threshold are configurable via env vars above
