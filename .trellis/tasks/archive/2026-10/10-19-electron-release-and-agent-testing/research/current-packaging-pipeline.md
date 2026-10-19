# Research: Current Packaging Pipeline

- Query: What does the repository currently do to build/package the desktop app, and where are release blockers?
- Scope: internal
- Date: 2026-10-19

## Confirmed Facts

- Root `package.json` maps `package:desktop` to `pnpm build && pnpm --filter @okashi/desktop package:win`.
- `apps/desktop/package.json` maps `package:win` to `pnpm run build && node ./package-win.mjs`.
- `apps/desktop/package-win.mjs`:
  1. deletes `.deploy-app`;
  2. runs `pnpm --filter @okashi/desktop deploy --legacy --prod apps/desktop/.deploy-app`;
  3. removes `build` and `devDependencies` from the deployed package.json;
  4. runs `electron-builder --win nsis`.
- `apps/desktop/package.json` currently declares version `0.13.0`; root declares `0.9.3`.
- Existing `apps/desktop/release/okashi-0.1.0-setup-x64.exe` and `.deploy-app/package.json` are stale (`0.1.0`, entry `dist/main.js`). They are not evidence that the current source packages correctly.
- electron-builder currently targets only Windows x64 NSIS. No zip or portable target exists.
- Current NSIS configuration is per-user, allows choosing the install directory, and disables executable signing/editing (`signAndEditExecutable: false`).
- `asar: true`; packaged files are `out/**/*` plus `package.json`.
- `extraResources` copies the entire root `data/` directory into `resources/data`, excluding only SQLite shm/wal files.
- `.github/workflows/ci.yml` builds, typechecks, tests, and bundles, but does not build an installer or upload artifacts.
- Runtime workspace resolution is based on `process.cwd()`: desktop `findWorkspaceRoot()` searches upward for `pnpm-workspace.yaml`, overridable by `OKASHI_APP_ROOT`.
- `@okashi/core.resolveWorkspacePaths()` resolves DB and user paths against that workspace root.
- `@okashi/jp-nlp` also searches upward for `pnpm-workspace.yaml` to locate `data/dicts` and `assets/`.
- Therefore an installed app needs an explicit packaged-root strategy. "electron-builder can make an installer" is not enough.
- The local `data/` directory is about 3.9 GB, including index DB, dictionaries, caches, settings, and a Netease session file. Shipping it verbatim is a size and privacy problem.

## Release Blockers

1. No proven packaging run against current source.
2. Version sources are inconsistent.
3. Packaged workspace/dictionary/static-asset paths have not been proven end-to-end.
4. The distribution content boundary is undefined.
5. No zip target, signing, checksums, or release publishing job.
6. No packaged-app Agent smoke test.

## Caveats

- No packaging command was run during this research.
- Existing release artifacts are stale and must not be reused as acceptance evidence.

## Relevant Security Baseline Gap

- `docs/glossary.md` still records "安全基线四缺": CSP, navigation lock (`will-navigate` / `setWindowOpenHandler`), permission request handler, and autoUpdater are absent.
- A source search confirms no such handlers or CSP policy are currently implemented in `apps/desktop/src`.
- This does not block producing a local test build, but it blocks treating an unsigned and unhardened build as a trustworthy public release.

## Relevant Security Baseline Gap

-  still records “安全基线四缺”: CSP, navigation lock ( / ), permission request handler, and autoUpdater are absent. A search of  confirms no such handlers/CSP policy are currently implemented. This is not a reason to postpone a local test build, but it blocks treating an unsigned/unhardened build as a trustworthy public release. See  entry “安全基线四缺”.
