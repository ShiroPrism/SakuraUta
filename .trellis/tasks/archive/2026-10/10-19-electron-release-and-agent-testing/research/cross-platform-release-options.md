# Research: Cross-Platform Release Options

- Query: Which Windows, macOS, and Linux artifacts and CI publishing setup fit this Electron app?
- Scope: external + internal
- Date: 2026-10-19

## Recommended First Release Shape

- Windows NSIS `.exe` for normal installation.
- Windows `.zip` of the unpacked app for portable/manual testing.
- Optional Windows `portable` single-file target only if users need it; it adds extraction/startup behavior that must be tested.
- Publish both artifacts through GitHub Releases.

## Platform Boundaries

- Build Windows artifacts on Windows. This repo has native dependencies and Windows-specific runner assumptions.
- Build macOS artifacts on macOS. DMG/zip creation, Developer ID signing, and notarization are not credible from a Windows-only runner.
- Build Linux artifacts on Linux. AppImage/deb support still needs a real runtime pass for native modules, media, paths, and TTS.
- Cross-building a file is not the same as supporting the platform. Platform support requires launch, search, playback, indexing, and packaging regression on that OS.

## Signing And Updates

- `signAndEditExecutable: false` is acceptable for local test artifacts only.
- Public Windows distribution should use Authenticode signing and timestamping. Unsigned installers still run but trigger trust warnings and are unsuitable for trusted auto-updates.
- Auto-update should wait until artifacts are signed and a stable update feed exists.
- First release can be manual download from GitHub Releases; do not add `electron-updater` prematurely.

## CI Shape

- Phase 1: local Windows release command plus artifact assertions and smoke test.
- Phase 2: GitHub Actions Windows release job on tag/manual dispatch, attaching NSIS and zip artifacts to a GitHub Release.
- Phase 3: macOS runner with signing/notarization.
- Phase 4: Linux runner after runtime compatibility is proven.

## External References

- electron-builder configuration: https://www.electron.build/configuration/configuration
- Windows targets: https://www.electron.build/win
- NSIS: https://www.electron.build/nsis
- Code signing: https://www.electron.build/code-signing
- Publishing: https://www.electron.build/configuration/publish
- Multi-platform builds: https://www.electron.build/multi-platform-build
- Electron distribution: https://www.electronjs.org/docs/latest/tutorial/distribution-overview
- Electron code signing: https://www.electronjs.org/docs/latest/tutorial/code-signing
- electron-updater: https://www.electron.build/auto-update

## Caveats

- Official docs should be rechecked during implementation because electron-builder tooling evolves.
- The repository has not yet validated the app on macOS or Linux.
