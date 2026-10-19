# Research: Agent Testing For Packaged App

- Query: How can an Agent test dev and packaged Electron builds, and what blocks packaged testing?
- Scope: mixed
- Date: 2026-10-19

## Confirmed Facts

- Dev Electron enables Chromium remote debugging only when `!app.isPackaged`; default port is 9222 and `OKASHI_DEBUG_PORT` overrides it.
- Packaged builds have no CDP endpoint by default.
- Existing CDP tools (`scripts/electron-cdp-smoke.mjs`, `scripts/cdp-eval.mjs`, `scripts/cdp-shot.mjs`) target the dev endpoint.
- `tests/check-app-shell.mjs --cdp` performs eight-page navigation and console-error checks, but explicitly requires a dev instance.
- The app has a single-instance lock and always binds the in-process API to `127.0.0.1:3001`.
- Packaged mode loads a local renderer entry instead of the Vite dev server.
- `/api/info` exposes version and `mode: packaged | dev`, making it useful as a launch-readiness probe.
- The unpacked directory (`release/win-unpacked`) can be launched without installing; this is the best initial Agent automation target.
- Installer tests should be separate: silent install to a temporary location, launch, verify packaged mode, then uninstall.
- Tests must use isolated temporary userData, DB paths, dictionary paths, and library roots; otherwise they may touch the real index DB or be rejected by the single-instance lock.

## Recommended Test Levels

1. Build/artifact assertions: verify main, preload, workers, renderer, and required resources; reject personal data.
2. Unpacked smoke: launch `okashi.exe`, wait for `/api/info`, check UI and console, run a short search/playback path, exit cleanly.
3. Installer smoke: silent install, launch, verify packaged mode and data location, uninstall.
4. Zip smoke: extract to a temp directory and repeat unpacked smoke.

## Design Constraint

- Do not permanently expose CDP in production just to make tests easier.
- Prefer a packaged-launch harness that can attach to an unpacked Electron app, or a test-only opt-in debugging mode guarded by an environment variable.
- Reusing dev CDP as the only packaged verifier would hide exactly the packaging failures we need to catch.

## Caveats

- Playwright is not currently a repository dependency.
- No test-only packaged debugging switch exists.
- No installer or zip target exists yet.
