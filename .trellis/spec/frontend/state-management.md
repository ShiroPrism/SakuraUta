# State Management

## State Categories in Renderer

- Component-local UI state: temporary panel interactions and view-only toggles.
- Composable-managed shared state: search results, current playback context, lyrics/timeline state, settings state.
- Backend-owned state: indexing status, tokenization/search payloads, song metadata.

## Boundary Rules

- Treat backend responses as source of truth for domain data.
- Do not mirror package-level business logic in renderer state transformations.
- Keep cross-panel coordination inside composables rather than ad-hoc event chains.

## Practical Decisions

- If state is consumed by one component only, keep it local.
- If state is consumed by multiple panels or requires shared async flow, move to a composable.
- If state requires persistence, reflect via existing settings/backend contract instead of local-only hacks.

## Code Examples

### Data Flow: Composables → App.vue → Props → Children → Emits

```
┌─────────────────────────────────────────────┐
│  App.vue (composition root)                 │
│                                             │
│  const { searchQuery, results, ... }        │
│    = useSearch(options);                    │
│  const { isPlaying, play, ... }             │
│    = useAudioPlayer(options);               │
│                                             │
│  <SearchResultsPanel                        │
│    :results="results"                       │
│    @select="onResultSelect"                 │
│  />                                         │
│  <PlayerControls                            │
│    :is-playing="isPlaying"                  │
│    @toggle-play="togglePlay"                │
│  />                                         │
└─────────────────────────────────────────────┘
```

### Component-Local UI State

State that only one panel cares about stays inside that component:

```ts
// Inside SongListPanel.vue — sort/filter are not shared
const sortKey = ref<'title' | 'artist'>('title');
const filterQuery = ref('');
const isPopoverOpen = ref(false);
```

### Composable-Managed Shared State

State consumed by multiple panels lives in a composable, destructured in App.vue:

```ts
// useSearch.ts — results consumed by SearchResultsPanel, lyrics, playback
const results = ref<GroupedSearchResult[]>([]);
const isSearching = ref(false);
```

### Persistence via Settings Contract

UI settings that survive restarts go through the existing backend/settings bridge, not ad-hoc `localStorage`:

```ts
// useSettings.ts — persisted via window.okashi bridge
const persistUiSettings = () => {
  window.okashi.saveSettings({
    playbackRate: playbackRate.value,
    volume: volume.value,
    themeMode: themeMode.value,
  });
};
```

## Sync and Drift Controls

- API contract changes must co-evolve with renderer typings.
- Playback and lyrics state updates must preserve ordering assumptions validated in prior changelog milestones.

## Common Mistakes to Avoid

- Creating competing sources of truth between local state and backend payload.
- Encoding search relevance rules in renderer sorting when backend already defines ranking semantics.
