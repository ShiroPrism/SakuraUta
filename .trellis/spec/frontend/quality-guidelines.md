# Quality Guidelines

## Forbidden Patterns

- Direct Node API usage in renderer.
- Introducing alternative NLP/search logic in UI layer.
- Interface drift between backend/bridge and renderer type declarations.
- Replacing Lucide icon usage with emoji-based icons.

## Required Patterns

- Keep desktop layering explicit: renderer UI, preload bridge, backend/services, packages.
- Use Tailwind as primary styling system.
- Preserve AGENTS verification expectations when touching frontend behavior.

## Code Examples

### Tailwind + CSS Custom Properties

Styling uses Tailwind utilities with `--ok-*` design tokens for theming:

```html
<button
  class="flex h-[46px] w-[46px] cursor-pointer items-center justify-center rounded-full
         border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)]
         text-[var(--ok-control-text)] transition duration-150
         hover:bg-[var(--ok-control-hover)]"
>
  <PlayIcon :size="20" />
</button>
```

### Theme Toggle

Light/dark theme is driven by CSS variables overridden via `[data-theme='light']`:

```ts
// Toggle theme — no class swap, just dataset attribute
document.documentElement.dataset.theme = isLight ? 'light' : 'dark';
```

```css
/* CSS variables in App.vue <style> */
:root {
  --ok-shell: #0a0514;
  --ok-text-primary: #e8e2f0;
  --ok-control-bg: rgba(255, 255, 255, 0.06);
}
[data-theme='light'] {
  --ok-shell: #f5f3f7;
  --ok-text-primary: #1a1028;
  --ok-control-bg: rgba(0, 0, 0, 0.04);
}
```

### Icons: Lucide Only

```ts
// 唯一图标依赖：@lucide/vue（lucide-vue-next 已被官方改名成它并标记 deprecated，不得再引入）
import { Play, Pause, Search } from '@lucide/vue';
```

Never use emoji as UI icons.

导入具名一律用 canonical 名，不用上游 alias（`House` 而非 `Home`、`LoaderCircle` 而非 `Loader2`、`Funnel` 而非 `Filter`、`ChartColumn` 而非 `BarChart3`）：alias 是兼容层，上游可在大版本移除。类型同理走 `import type { LucideIcon } from '@lucide/vue'`。

### Renderer Environment Limitations (Electron)

Verified failures in this app's Electron renderer — do not rely on these platform features:

- `scrollTo({ behavior: 'smooth' })` is silently ignored (position never moves).
- `requestAnimationFrame` callbacks never fire (verified in isolation); timers (`setTimeout`) still work. Do not drive any animation or polling loop with rAF.
- For animated scrolling use the timer-driven helper `renderer/utils/smoothScroll.ts` (`smoothScrollTo` / `cancelSmoothScroll`). Keep its animation state on the DOM element, not in module-level variables: Vite dev can load the same module twice under different URL forms.
- Vue `<Transition>` enter/leave class completion detection (`transitionend`) is unreliable; overlay enter/leave animations should use CSS `@keyframes` plus a manual state machine with `setTimeout` (see `NowPlayingOverlay.vue`).
- Inline arrow function refs inside `v-for` are not supported by Vue and never receive elements; either pass a shared per-index setter down as a prop (see `useLyricsTimeline.setLyricLineRef` → `LyricsDisplayPanel.vue`) or cache per-index function refs and reset the ref array in `onBeforeUpdate`.
- Tailwind v4 `translate-*` utilities set the native `translate` property, not `transform`; probe `getComputedStyle(el).translate` when debugging.

### Formatting Config

Prettier (`.prettierrc.json`): single quotes, semicolons, 120 char width, no trailing commas.
ESLint (`eslint.config.mjs`): flat config, `@typescript-eslint/recommended` + `eslint-plugin-vue/flat/essential` + `eslint-config-prettier`.

## Validation Requirements for Frontend Changes

- Run: `pnpm --filter @okashi/desktop build`.
- ⚠️ **Neither `typecheck` nor `build` type-checks `.vue` files.** `tsc -p tsconfig.json` does not include `.vue`, and `electron-vite`'s esbuild/vite pass only strips types. Verified twice: a wrong relative import inside `<script setup>` (0.19.0) and a call to an **unexported** composable function from `App.vue` (0.23.0) both passed every command-line gate and only failed at runtime. **After touching `App.vue`, a View, or a component, the only trustworthy acceptance is exercising that path in the running app.**
- Manually verify: app startup, search, click-to-play, lyrics synchronization.
- ⚠️ **改了 `main/**`、`preload/**` 或任何 `packages/*`（desktop 走 dist 解析）之后，必须手动重启 dev 应用**：
  `pnpm dev:desktop` 的 electron-vite **只对 renderer 做 HMR**，main 进程不会自动重启（实测 dev 日志里
  只有 `[vite] hmr update …​.vue` 一类条目，main 侧改动一条不出现）。
  **陈旧 main 的症状**：新端点 404、`window.okashi.xxx` 是 `undefined`、行为与刚改的代码不符 ——
  而这些症状长得像"我的改动没生效/写错了"，很容易误判去改代码。
  **实机验收前的固定动作**：确认要验的 main 侧改动已加载（例如 `curl` 一次新端点看是否 404），再开始走 UI。
  顺带一条同源陷阱：**renderer 的 HMR 会让模块级单例 composable 留下陈旧装配**
  （`useTtsPlayer` 的「装配一次、不覆盖」会把旧 `App.vue` 注入的回调一直留着）——
  验 composable 之间的接线时，**整页 reload 或重启应用**再测，别拿 HMR 后的状态当结论
  （实测：HMR 状态下整句朗读不暂停音乐，reload 后同一段代码完全正常）。
- When a composable's return shape changes, grep `App.vue` for `useXxx.<member>` call sites and confirm each member is actually exported — `.vue` gives no compile-time protection for this.
- For search-related UI changes, include regression checks:
	- `可愛い / かわいい`
	- `痛い`
	- `押し寄せる`
	- `仕込む`
	- `騙す / だます`
- For cross-language/kanji behavior changes, include:
	- `梦 -> 夢`
	- `铁 / 鐵 -> 鉄`
	- `愛 / 風`

### Renderer Regression Tests and Real-Machine Probes

Renderer logic (composables / `utils`) is unit-testable **without Electron**, but the entry point must live
in `apps/desktop`: the root `node_modules` has **no** `vue`, so `import 'vue'` from a root `tests/*.mjs` fails
with `ERR_MODULE_NOT_FOUND` (verified 2026-09-22).

```bash
pnpm check:renderer        # = pnpm --filter @okashi/desktop test:renderer
```

- New scripts go in `apps/desktop/tests/<topic>.test.mjs`, using `node:test` + `node:assert/strict`.
- Keep them environment-agnostic: no real disk, no network, no running app — build synthetic fixtures.
- Only pure derivation belongs here. Assertions must be **discriminating**: prove it by applying a
  degradation (e.g. drop the recursive accumulation in `useLibraryFolders`), confirm the intended
  assertions — and only those — go red, then revert.
- Anything needing **element truth or real data** is real-machine territory: drive the running dev instance
  with `scripts/cdp-eval.mjs` (`--list` / `--expr "..."` / `--file <path>`; attaches to `127.0.0.1:9222`).
  Such probes are not environment-agnostic, so they must not go into `tests/` — **可复现的回归探针**放
  `scripts/probe-NN-<topic>.mjs` 并在根 `package.json` 有入口（参考 `probe:window-resize` =
  probe-35、`probe:min-window-size` = probe-36）；一次性取证脚本用完即删。
- ⚠️ **窗口被遮挡时 Chromium 不产帧**（`document.hidden=true`）：rAF / ResizeObserver / CSS 过渡与动画
  **全部不推进**，此时任何「合帧后行为」「缓动观感」类断言都测不到（几何与 computed style 的**同步**读取仍有效）。
  Windows 前台锁拿不下（`AppActivate` / `AttachThreadInput` / `bringToFront` 都试过，无效）——
  **请用户把窗口点到前台**再继续；先跑一个 rAF 采样确认 `hidden=false` 再开始。
- ⚠️ **Playwright 的 `page.setViewportSize` 会把页面视口钉死**（按 CDP 会话隔离的 Emulation 覆写）：
  之后真实窗口变化（最大化/还原）**不会**传导到页面（outer 变了、inner 不动），且 Electron 下
  `setViewportSize(null)` 不支持、从另一个 `newCDPSession` 发 `clearDeviceMetricsOverride` 也清不掉
  （覆写状态属于 Playwright 自己的会话）。出路：探针自行 clear（probe-35 `--window-toggle` 的做法），
  或断开重连 MCP。做「真窗口尺寸变化」的断言前必须先确认没有残留覆写（对比 `innerWidth` 与 `outerWidth`）。
- ⚠️ **Probing a theme switch: set BOTH places.** The theme lives twice — `App.vue` binds `data-theme` on
  the app root div (`:data-theme="themeMode"`) **and** `useAppearance` writes it to `<html>`; the light
  overrides match `.okashi-theme[data-theme='light'], html[data-theme='light']`. Setting only
  `document.documentElement.dataset.theme = 'dark'` leaves the root div saying `light`, so the light tokens
  keep applying and your "dark" measurements are silently identical to the light ones (hit 2026-09-22).
  Set both, measure, then restore both.
- When a composable's **return shape** changes (not just its internals), Vite HMR will not pick it up —
  call `location.reload()` on the dev instance before probing, or you will measure the old build.
- Root `tests/` remains for **package-layer** checks (no `vue`), with an entry in the root `package.json`
  (`check:library-roots` is the reference example).

## Review Checklist

- Is renderer free of Node/Electron direct dependency leakage?
- Are bridge/backend/type declarations synchronized for new payloads?
- Did the change preserve timeline/playback/lyrics interaction invariants?
- If indexing/tokenization/recall behavior was affected, was rebuild reminder documented?
