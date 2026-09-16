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

- 播放队列 (queue): flattened search hits, owned `ref<QueueEntry[]>` in `composables/usePlaybackQueue.ts` (队列游标同属该模块); rendered by `QueuePanel.vue`. Removable entries, current item protected. **装载时机 = 点「全局播放」**（不再由搜索完成触发，ADR-0023）。
- 歌单 / 播放列表页 (playlist): user song collections (`usePlaylists`, currently mock data); the sidebar「播放列表」nav points here. Do not conflate with the playback queue when planning features.

## Context Boundaries (Search vs Playback, ADR-0023)

搜索视图与播放器是**两套互不驱动的上下文**，改任何一侧前先确认自己在哪一侧：

| | 搜索上下文 | 播放上下文 |
| --- | --- | --- |
| 驱动源 | 选中的搜索命中、结果集 | 播放器时钟 |
| 归属 | `useSearchHitContext` | `useSongLyrics`(投影) + `useLyricsMetadata`(投影) + `useLyricsTimeline` + `useTokenization` |
| 界面 | `SearchView` → `LyricsMetadataPanel`（定位 + 高亮命中句） | `NowPlayingOverlay` → `LyricsDisplayPanel` / `TokenizationPanel` |

- **搜索页不得出现任何由 `currentPlayTime` / `playingSongId` / `activeLyricIndex` 派生的内容**，也不得有播放控制器。绑定表 `useViewBindings` 的 `search` case 只投影搜索上下文与界面偏好（显示开关属界面偏好，可投影）。
- 两条受控交叉边：**单句播放**（点结果条目本体 / 点面板「播放此句」→ 影子播放，不改全局播放状态、不打开面板）与**全局播放**（结果条目上的按钮 → 装载队列 + 定位 + 播放 + 记最近播放 + **打开全屏学习面板**）。新增"从搜索进播放"的能力必须先判断它属于哪一条。
- **「全局播放」的入口在搜索结果条目上，不在右栏面板上**；右栏没有标题条（命中身份由结果条目承载）。
- **`LyricsMetadataPanel` 在两种上下文里复用**：搜索页传 `selectedEntryTime`（定位 + 高亮），全屏播放面板不传。不要为搜索页另建歌词列表组件。命中高亮遵守 `DESIGN.md` 的选中态形制（brand-subtle 底 + brand-text + 可选 brand-muted 边，**不用彩色侧边竖条**）并带非颜色线索（文字标记 + `aria-current`）。
- 歌词行与歌词元信息**各只有一份缓存**，均按 songId 归属（`useSongLyrics.ensureSongLines` / `useLyricsMetadata.ensureLyricsMetadata`）。不要为某个界面新开第二份。
- 展示行构造（同时间戳合并）、罗马音查表与音频 URL 拼接各只有一处实现：`utils/lyricLines.ts`、`utils/audioUrl.ts`。
- `LyricsDisplayPanel` 是**全应用唯一**的实时歌词展示组件；非实时数据不得复用它。


## App Shell Boundaries

- `App.vue` 是组合根，只做四件事：装配 composable、模板绑定（含 ref 解包）、`provide`、挂载引导。业务规则一律落在 `composables/use*.ts`（ADR-0022）。
- View 的 props/事件由 `composables/useViewBindings.ts` 按路由 name 投影（ADR-0021 的数据流不变）；新增 View 必须在该表补一个 case，并在 `ViewBindingContext` 里补所需依赖。
