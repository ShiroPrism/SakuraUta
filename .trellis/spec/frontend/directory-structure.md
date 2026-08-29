# Directory Structure

## Renderer Layout

Primary frontend code lives in `apps/desktop/src/renderer`:

```text
apps/desktop/src/renderer/
	App.vue
	main.ts
	index.html
	env.d.ts
	components/
		SearchInputHistoryPanel.vue
		SearchResultsPanel.vue
		PlayerControls.vue
		LyricsDisplayPanel.vue
		LyricsMetadataPanel.vue
		SongListPanel.vue
		SettingsPanel.vue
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
		useSettings.ts
		useTokenization.ts
		useShadowReading.ts
		useAnki.ts
```

## Ownership Rules

- `App.vue`: composition root, page-level wiring, panel orchestration.
- `components/*`: view panels and focused UI interactions.
- `composables/*`: reusable stateful behavior (search, playback, lyrics, settings, tokenization).
- `env.d.ts`: renderer-facing type contract for bridge/API surface.

## Placement Rules for New Code

- If logic is reusable across multiple panels, put it in a composable.
- If logic is a one-panel rendering concern, keep it in that panel component.
- If logic belongs to search/index/NLP behavior, implement it in backend/package layer, not renderer.

## Naming Conventions

- Components: `PascalCase` with `Panel`/`Modal`/`Popup` suffix when appropriate.
- Composables: `useXxx.ts`.
- Avoid introducing parallel naming schemes for the same feature domain.
