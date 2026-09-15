# Frontend Development Guidelines

This section defines the renderer-side conventions for `apps/desktop/src/renderer`.

## Scope

- Vue renderer only.
- Does not cover Electron main/preload internals.
- Must align with repository-wide boundaries in root `AGENTS.md` and `apps/desktop/AGENTS.md`.

## Pre-Development Checklist

- Read `apps/desktop/AGENTS.md` for desktop boundary rules.
- Confirm the change stays in renderer scope and does not add Node/Electron direct access.
- Check whether API contract changes require synchronized updates in:
	- `apps/desktop/src/main-dev.ts`
	- `apps/desktop/src/preload.ts`
	- `apps/desktop/src/renderer/env.d.ts`
- If search behavior, tokenization behavior, or payload shape changes, plan regression checks using the AGENTS query matrix.

## Guidelines Index

- [Directory Structure](./directory-structure.md)
- [Component Guidelines](./component-guidelines.md)
- [Hook Guidelines](./hook-guidelines.md)
- [State Management](./state-management.md)
- [Quality Guidelines](./quality-guidelines.md)
- [Type Safety](./type-safety.md)
- [Library List Contract](./library-list-contract.md)

## Key Frontend Invariants

- Renderer uses `window.okashi` bridge and HTTP API; it must not call Node APIs directly.
- Tailwind is the primary styling system; avoid introducing a second global styling framework.
- Search/index/NLP logic belongs to core packages and backend services, not renderer components.

## Domain Terms (Playback)

- 播放队列 (queue): flattened search hits, owned `ref<QueueEntry[]>` in `composables/usePlaybackQueue.ts` (队列游标同属该模块), replaced wholesale on each search; rendered by `QueuePanel.vue`. Removable entries, current item protected.
- 歌单 / 播放列表页 (playlist): user song collections (`usePlaylists`, currently mock data); the sidebar「播放列表」nav points here. Do not conflate with the playback queue when planning features.

## App Shell Boundaries

- `App.vue` 是组合根，只做四件事：装配 composable、模板绑定（含 ref 解包）、`provide`、挂载引导。业务规则一律落在 `composables/use*.ts`（ADR-0022）。
- View 的 props/事件由 `composables/useViewBindings.ts` 按路由 name 投影（ADR-0021 的数据流不变）；新增 View 必须在该表补一个 case，并在 `ViewBindingContext` 里补所需依赖。
