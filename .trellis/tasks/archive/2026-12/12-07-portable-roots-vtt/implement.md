# Implementation Checklist

1. [x] Create & activate Trellis task (`12-07-portable-roots-vtt`)
2. [x] Update `CONTEXT.md`, `docs/glossary.md`, and add `ADR-0085` & `ADR-0086`
3. [x] Update `@okashi/core` (`workspace-settings.ts`, `song-id.ts`, `index.ts`) + tests
4. [x] Implement WebVTT parser in `@okashi/lyric-parser` (`types.ts`, `vtt.ts`, `subtitle/index.ts`) + tests
5. [x] Update `@okashi/indexer` (`scanner.ts`, `batchWriter.ts`, `index.ts`) + tests
6. [x] Update `@okashi/desktop` runtime, services, Settings UI/i18n, and Windows NSIS+zip packaging + tests
7. [x] Run `pnpm build`, `pnpm test`, `pnpm check`, `pnpm check:subtitle-pairing`, `pnpm check:library-roots`, `pnpm --filter @okashi/desktop build`, and `pnpm package:desktop`
