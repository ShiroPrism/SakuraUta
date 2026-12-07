# Portable workspace, empty roots, multi-root audio & VTT subtitles

## Goal

Deliver four converged product improvements from `/grill-with-docs`:

1. **Portable Windows Workspace & Dual Packaging**: Keep all packaged Windows runtime data (`data/` and `user-data/`) inside the installation or extraction directory rather than C-drive `AppData`. Fail visibly on unwritable install paths without silently falling back to C-drive. Produce both an NSIS installer (defaulting to a non-system drive like `D:\SakuraUta` when available, preserving `data/` on upgrade, asking before deleting user data on uninstall) and a portable `.zip` package.
2. **Empty Library Roots & Default Cleanliness**: Remove default `data/library` creation and pre-fill. All four root lists (`audioDirs`, `lyricsDirs`, `videoDirs`, `subtitleDirs`) default to `[]`, allow saving empty lists, and allow adding empty folders. Keep `lyricsDirs` fallback to `audioDirs` when `lyricsDirs` is empty and `audioDirs` is non-empty.
3. **Multi-Root Audio Identity & Cross-Root Borrowing**: Different scan roots with the same relative filenames (e.g., `F:\Music\ja\Song.suta` and `F:\Music\suta-lrc\ja2en\Song.suta`) are indexed as independent tracks using stable root-scoped audio `songId`s (`root:<8hex>/<rel>`). Audio pairing checks same-root local audio first, then cross-root local audio borrowing, then `.suta` `audioSources` external links (maintaining ADR-0080). Folder tree attribution for audio tracks uses `text_path` against lyrics roots first, falling back to `media_path` against audio roots.
4. **WebVTT Support & Audio Subtitles**: Add `.vtt` parsing (`@okashi/lyric-parser`) for both video and audio libraries. Support `.ass`, `.srt`, and `.vtt` inside audio/lyrics folders for ASMR/audio subtitle pairing, including same-stem (`Track01.vtt`), language-suffixed (`Track01.ja.vtt`), and double-extension (`Track01.wav.vtt`, `Track01.wav.ja.vtt`) filenames. Priority per `(root, baseKey)`: `.suta > .lrc > .ass > .srt > .vtt`. Audio subtitles store `end_sec`, remain read-only in timeline editing, and resolve translations via the subtitle pipeline.

## Constraints

- `packages/core/src/song-id.ts` must stay browser-safe (no Node built-ins).
- Preserve `OKASHI_TEST_USER_DATA_DIR` test isolation in desktop main process.
- Keep `isAudioLyricSourcePath` restricted to `.lrc`/`.suta` so timeline editing stays disabled for subtitles.
- Preserve existing video pairing rules (only adding `.vtt` format support).
- Zero legacy migration for old `AppData\Roaming\SakuraUta` data or unprefixed audio `songId`s (requires `rebuild` after upgrade).

## Acceptance Criteria

- Packaged Windows build writes `data/` and `user-data/` under `installDir` (never `AppData`), refuses unwritable directories with an error dialog, and ships both `*-setup-x64.exe` and `*-portable-x64.zip`.
- Saving empty `audioDirs`/`lyricsDirs` or empty directories succeeds in both backend validation and Settings UI.
- Two roots containing identically named `.suta` files both appear in the index, borrow local audio from `audioDirs` when missing locally, and group under their respective lyrics roots in the folder view.
- `.vtt` files parse cleanly (`WEBVTT`, `NOTE`/`STYLE`/`REGION`, cue settings, inline tags, `MM:SS.mmm` and `HH:MM:SS.mmm`) and pair with both audio and video tracks.
- `pnpm build`, `pnpm test`, `pnpm check`, `pnpm check:subtitle-pairing`, `pnpm check:library-roots`, and `pnpm package:desktop` pass.
