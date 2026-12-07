# Technical Design

## 1. Portable Windows Workspace & Packaging
- `apps/desktop/src/main/index.ts`:
  - `OKASHI_TEST_USER_DATA_DIR` remains highest priority for isolated smoke tests.
  - Under `app.isPackaged && process.platform === 'win32'`, resolve `installDir = path.dirname(process.execPath)`. Probe writability of `<installDir>/data` and `<installDir>/user-data` via `mkdirSync` + `writeFileSync`/`unlinkSync`. On error, show `dialog.showErrorBox` and `app.exit(1)` without falling back to `AppData`.
  - Set `app.setPath('userData', path.join(installDir, 'user-data'))` and default `OKASHI_APP_ROOT` to `installDir`.
- `apps/desktop/src/main/services/workspaceConfig.ts`:
  - `findWorkspaceRoot` returns `path.dirname(process.execPath)` on packaged Win32.
  - `ensurePackagedWorkspace` stops creating `data/library`.
- `apps/desktop/build/installer.nsh` + `apps/desktop/package.json` + `apps/desktop/package-win.mjs`:
  - `preInit` macro selects `D:\SakuraUta` (or `E:\`, `F:\`) if present and not an existing upgrade install.
  - `customUnInstall` macro asks before removing `$INSTDIR\data` and `$INSTDIR\user-data` (default keep).
  - Build both `nsis` (`SakuraUta-${version}-setup-${arch}.${ext}`) and `zip` (`SakuraUta-${version}-portable-${arch}.${ext}`).

## 2. Empty Roots Contract
- `packages/core/src/workspace-settings.ts`:
  - `resolveWorkspacePaths` defaults `audioDirs` to `[]` instead of `[DEFAULT_AUDIO_DIR]`.
  - `runtime.audioDirs` and `runtime.lyricsDirs` respect explicit empty arrays `[]` just like `videoDirs`.
  - When `lyricsDirs` resolves empty and `audioDirs` is non-empty, `lyricsDirs` falls back to `[...audioDirs]`.
- `apps/desktop/src/main/services/workspaceConfig.ts` & `apps/desktop/src/renderer/composables/useSettings.ts`:
  - Remove required non-empty checks on `audioDirs`/`lyricsDirs` and remove `containsAudioLyricFile` recursive check. Keep absolute path + `access(dir)` validation for all configured paths.

## 3. Root-Scoped Audio `songId` & Cross-Root Borrowing
- `packages/core/src/song-id.ts` & `packages/core/src/index.ts` (browser-safe):
  - Prefix format: `root:<8hex>/<relativeStem>` (`LOCAL_AUDIO_ROOT_SONG_ID_PREFIX = 'root:'`).
  - `buildScopedAudioSongId(rootHash, relativePath)`, `isScopedAudioSongId(songId)`, `stripAudioRootPrefix(songId)`.
  - `parseSongIdFallback` and `stripMediaPrefix` strip `root:<8hex>/` while keeping `remote:` untouched.
- `packages/indexer/src/scanner.ts` & `packages/indexer/src/index.ts`:
  - `hashLibraryRoot(rootDir)` computes SHA-1 first 8 hex chars of canonicalized `path.resolve(rootDir)` (slashes `/`, no trailing `/`, NFC, lowercased on `win32`).
  - `normalizeScanArgs` and `SqliteIndexer` allow empty `audioDirs`/`lyricsDirs`.
  - `walkAndPairCandidates` assigns each file to `mostSpecificRoot`, indexes local audio in both `audioByRootAndKey` and `globalAudioByBaseKey`, and groups audio text candidates by `(lyricRoot, baseKey)`.
  - Pairing order per group: same-root local audio → cross-root `globalAudioByBaseKey` → `.suta` external `audioSources`.
- `apps/desktop/src/main/services/songLibraryService.ts`:
  - `handleAllSongs(roots, lyricsRoots)` attributes audio entries using `text_path` against `effectiveLyricsRoots` first, falling back to `media_path` against `audioRoots`.

## 4. WebVTT Parser & Audio Subtitles
- `packages/lyric-parser/src/subtitle/types.ts`, `vtt.ts`, `index.ts`:
  - Add `'vtt'` to `SubtitleFormat`, implement `parseVtt` / `parseVttTime`, update `detectSubtitleFormat` and `parseSubtitle`.
- `packages/indexer/src/scanner.ts` & `batchWriter.ts`:
  - Add `'.vtt'` to `SUBTITLE_EXTENSIONS`, rank `.ass > .srt > .vtt` in `pickPrimarySubtitle`.
  - Strip trailing language suffix then optional trailing audio extension (e.g. `.wav`) on audio subtitle stems.
  - Per `(lyricRoot, baseKey)` priority: `.suta > .lrc > .ass > .srt > .vtt`.
  - `parseSongForIndex` dispatches on `song.mediaKind === 'video' || detectSubtitleFormat(song.textPath) !== null`.
- `apps/desktop/src/main/services/{fileResolver,songLibraryService,libraryIndexer}.ts`:
  - `readLyricsMetadataFile` and `handleLineTokens` dispatch subtitle behavior by `mediaKind === 'video' || detectSubtitleFormat(textPath) !== null` (`editable: false` for subtitles, translation lookup from parsed subtitle entries).
  - Add `'.vtt'` to `WATCHED_FILE_EXTENSIONS`.
