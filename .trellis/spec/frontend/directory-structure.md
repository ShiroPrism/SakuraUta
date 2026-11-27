# Directory Structure

## Renderer Layout

Primary frontend code lives in `apps/desktop/src/renderer`:

```text
apps/desktop/src/renderer/
	App.vue
	main.ts
	router.ts
	index.html
	env.d.ts
	views/
		SearchView.vue
		LibraryView.vue
		FoldersView.vue
		PlaylistView.vue
		WordStatsView.vue
		TokenizerView.vue
		SettingsView.vue
	components/
		navigation/
		SearchInputHistoryPanel.vue
		SearchResultsPanel.vue
		PlayerControls.vue
		LyricsDisplayPanel.vue
		LyricsMetadataPanel.vue
		SongListPanel.vue
		FolderTreePanel.vue
		settings/
			settingsSections.ts
			SettingsSectionFrame.vue
			SettingsSectionNav.vue
			SettingsLibrarySection.vue
			SettingsDictionarySection.vue
			SettingsVoiceSection.vue
			SettingsAnkiSection.vue
			SettingsGeneralSection.vue
		TokenizationPanel.vue
		AnkiCardModal.vue
		WordDetailPopup.vue
	composables/
		useSearch.ts
		useAudioPlayer.ts
		useLyricsDisplay.ts
		useLyricsMetadata.ts
		useLyricsTimeline.ts
		useSongList.ts
		useLibraryFolders.ts
		useSettings.ts
		useSettingsSectionScroll.ts
		useTokenization.ts
		useShadowReading.ts
		useAnki.ts
		# App shell（ADR-0022，组合根的组成部分）
		useViewBindings.ts
		useAppNavigation.ts
		useAppearance.ts
		useUiPreferences.ts
		usePlaybackQueue.ts
		usePlaybackPanels.ts
		useNowPlaying.ts
		useSongLyrics.ts
		useTokenizationSync.ts
		useDerivedDataRefresh.ts
		useViewEntryEffects.ts
```

## Routing

- `router.ts` is the single source of top-level navigation (ADR-0021): route table (`RouteRecordRaw`), `SIDEBAR_ITEMS`, and the pre-`createRouter` startup-route seeding all live here. `SIDEBAR_ITEMS` **is** the whitelist used by startup-route restore (`readStoredRoutePath`) — do not introduce a second view list. Startup-route restore must be seeded **before** `createRouter` runs (via `history.replaceState`) — seeding any later lets the initial hash fall back to the default route.
- Route names reuse the `ViewId` union from `types/ui.ts`; views are eager-imported (no route-level code splitting in Electron).
- **No parametrized sub-route exists any more** (0.34.0 removed `/playlists/:playlistId`; the folder view's selected directory is a `?dir=` **query on the same view**, not a nested route). Overlays, modals, the bottom player bar, and in-page sections (dictionary manager inside Settings) stay regular components.
- `/` is a pure `redirect` to `/search` — **「搜词」is the landing page**, and it is the first `SIDEBAR_ITEMS` entry. There is no `home` route name: route `name` ↔ sidebar `id` is one-to-one, which is what the sidebar highlight and `pageTitle` derive from.
- History mode is `createWebHashHistory` — required because production loads `index.html` over `file://` with no history fallback.

## Ownership Rules

- `App.vue`: composition root only — module assembly, template binding, mount bootstrap. No business rules (ADR-0022). Design tokens (`--ok-*`) and global fallback styles live in its `<style>` — do not add a second global stylesheet.
- `components/*`: view panels and focused UI interactions.
- `composables/*`: reusable stateful behavior (search, playback, lyrics, settings, tokenization) **and** the app-shell modules that own shell state/rules (navigation, appearance, preferences, queue, panels, derived-data refresh).
- `utils/*`: pure helpers with no Vue state (`formatTime`, `parseSongIdFallback`, `tokenDisplay`, `smoothScroll`, `lyricLines`, `audioUrl`).
- `types/*`: renderer-local types (`ui.ts` for view/UI state, `media.ts` for media API payload shapes, `lyrics.ts` for derived display shapes such as `DisplayLyricLine`).
- `env.d.ts`: renderer-facing type contract for bridge/API surface.

## Placement Rules for New Code

- If a piece of state or a rule has a name, it belongs in a composable — not in `App.vue` (ADR-0022). The composition root may only wire modules together.
- If logic is reusable across multiple panels, put it in a composable.
- If logic is a one-panel rendering concern, keep it in that panel component.
- If logic belongs to search/index/NLP behavior, implement it in backend/package layer, not renderer.
- Cross-module circular needs (queue cursor ↔ player, shadow playback ↔ panel visibility) are wired with runtime callbacks in the composition root, not by relaxing module boundaries.
- 搜索与播放之间**不存在**可被"接线"解决的循环依赖：它们是两套互不驱动的上下文，唯一的通路是 `App.vue` 里的三条显式动作（单句播放 / `playSearchHitGlobally`「入队播放」 / 歌级播放 ▶）。新增需求先判断属不属于这三条（ADR-0023 / ADR-0025）。

## Naming Conventions

- Components: `PascalCase` with `Panel`/`Modal`/`Popup` suffix when appropriate.
- Composables: `useXxx.ts`.
- Avoid introducing parallel naming schemes for the same feature domain.
