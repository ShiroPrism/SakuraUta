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

## Review Checklist

- Is renderer free of Node/Electron direct dependency leakage?
- Are bridge/backend/type declarations synchronized for new payloads?
- Did the change preserve timeline/playback/lyrics interaction invariants?
- If indexing/tokenization/recall behavior was affected, was rebuild reminder documented?
