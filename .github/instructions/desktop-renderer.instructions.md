---
description: "Use when editing apps/desktop/src/renderer Vue components, composables, Tailwind UI, player controls, lyrics display, search UI, or renderer-side state management. Covers Vue script-setup patterns, Tailwind consistency, player and lyrics interaction rules, and renderer boundary constraints."
name: "Desktop Renderer Guidelines"
applyTo: "apps/desktop/src/renderer/**"
---

# Desktop Renderer Guidelines

- Keep renderer code focused on presentation and interaction orchestration. Do not move reusable search, indexing, or parsing logic into Vue components.
- Use the existing Vue 3 + TypeScript style: prefer `script setup`, typed props/emits, and composables for shared behavior.
- Keep state ownership explicit. Complex state, timers, persistence hooks, audio coordination, and lyric sync belong in composables; leaf components should stay mostly prop-driven.
- Preserve the current Main / preload / Renderer boundary. Renderer code must consume `window.okashi` or backend HTTP APIs, not direct Node APIs.

## UI And Styling

- Stay within the current Tailwind-based visual system. Extend existing utility patterns instead of introducing a new global stylesheet or a parallel component styling system.
- Prefer matching existing spacing, translucency, rounded corners, and shadow patterns from `App.vue` and current panels before inventing new tokens.
- When changing layout, keep desktop-first behavior intact but preserve the existing responsive fallback for narrower widths.
- For settings menus, popovers, and lyric context menus, preserve viewport-aware positioning and avoid regressions that cause accidental closing during scroll or autoplay updates.

## Components And Composables

- Add new reusable interaction logic to composables under `composables/` before adding more logic to `App.vue`.
- Keep components small and focused: rendering, local UI toggles, and event wiring are fine; cross-panel coordination should stay in composables or the top-level container.
- When changing renderer-facing contracts, update the matching renderer types in `env.d.ts` and keep names aligned with preload/backend APIs.
- Prefer extending existing panels and composables over creating duplicate state paths for search, lyrics, settings, song list, or playback.

## Player And Lyrics Rules

- Preserve current playback behavior: clicking a hit or song should still load audio, seek correctly, and keep lyrics synchronized.
- Treat lyric timing and offset behavior as sensitive. Keep cumulative `±0.5s` offset adjustments, reset-on-song-change behavior, and manual-scroll protection intact unless the task explicitly changes them.
- Translation and romaji toggles must remain mutually exclusive unless requirements change.
- Romaji display should remain sentence-level text with spaced segmentation, not per-token concatenation in the renderer.

## Validation

- After renderer changes, run `pnpm --filter @okashi/desktop build`.
- For interaction changes, also verify startup, search, click-to-play, lyric following, and the right-click lyric menu behavior.
- For search result UI changes, recheck `可愛い / かわいい`, `痛い`, `押し寄せる`, and `仕込む` through the desktop flow when the task touches how results are presented or consumed.

## References

- Root rules: `AGENTS.md`
- Desktop-specific rules: `apps/desktop/AGENTS.md`
- Architecture and API summary: `apps/desktop/README.md`
- Current desktop status: `doc/P3_STATUS.md`