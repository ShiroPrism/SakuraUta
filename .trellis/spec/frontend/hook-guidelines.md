# Hook Guidelines

## Scope

In this Vue renderer, stateful reusable logic lives in composables under `composables/use*.ts`.

## Existing Composable Domains

- Search: `useSearch`
- Playback: `useAudioPlayer`
- Lyrics pipeline: `useLyricsTimeline`, `useLyricsDisplay`, `useLyricsMetadata`
- Library/settings: `useSongList`, `useSettings`
- NLP UI helpers: `useTokenization`, `useShadowReading`, `useAnki`

## Composable Conventions

- Keep orchestration logic in composables, and consume it from panel components.
- Expose explicit inputs/outputs from composables; avoid hidden global state mutation.
- Keep composables renderer-safe (no Node runtime assumptions).

## Code Examples

### Options Interface and Return Shape

Every composable accepts a typed options object and returns a flat object of refs + functions:

```ts
import { ref, computed, type Ref } from 'vue';
import type { GroupedSearchResult, SearchQueryMeta } from '../../types/search.js';

interface UseSearchOptions {
  isSearchLocked: Ref<boolean>;
  setError: (message: string) => void;
  clearError: () => void;
}

export function useSearch(options: UseSearchOptions) {
  // Mutable state — always ref(), never reactive()
  const searchQuery = ref('');
  const results = ref<GroupedSearchResult[]>([]);
  const isSearching = ref(false);

  // Derived state — computed()
  const shouldShowEnglishGloss = computed(() => { /* ... */ });

  // Actions
  const handleSearch = async () => { /* ... */ };

  return {
    searchQuery,        // ref
    results,            // ref
    isSearching,        // ref
    shouldShowEnglishGloss, // computed
    handleSearch,       // function
  };
}
```

### Key Rules from Examples

- **`ref()`** for all mutable state. **`reactive()` is never used** in this codebase.
- **`computed()`** for derived values.
- **`watch()`** with explicit source refs for side effects.
- Internal non-reactive state (timers, abort controllers, caches) uses plain `let`:
  ```ts
  let fetchAbortController: AbortController | null = null;
  const tokensCache = new Map<string, LineTokensResponse>();
  ```
- Lifecycle hooks (`onMounted`, `onBeforeUnmount`) may be used directly inside composables.

## Data Fetching Rules

- Network and bridge calls should be centralized in composables rather than duplicated across components.
- If backend payload shape changes, update consumer composables and `env.d.ts` in the same change.
- For expensive flows (search/playback-linked fetch), preserve non-blocking UX behavior introduced by prior performance refactors.

## Naming and File Rules

- File names must use `useXxx.ts`.
- Keep one primary domain per composable file; split when responsibilities become mixed.

## Common Mistakes to Avoid

- Duplicating the same fetch/transform logic in multiple components.
- Re-implementing language normalization or token shaping in UI when backend already provides it.
