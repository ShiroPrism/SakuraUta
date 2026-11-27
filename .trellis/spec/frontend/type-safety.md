# Type Safety

## Type Boundaries

- Renderer-facing platform contract is declared in `apps/desktop/src/renderer/env.d.ts`.
- Domain and shared types should remain centered in package/core/backend boundaries, not duplicated ad-hoc in UI.

## Synchronization Rules

- When API/IPC payload shape changes, update all affected declarations in the same change set:
	- backend handler contract
	- preload bridge exposure (if applicable)
	- renderer declaration usage
- Do not rely on implicit shape assumptions from runtime objects.

## Safe Usage Patterns

- Prefer narrow explicit interfaces for component/composable inputs.
- Keep conversion logic close to data ingress points (bridge/API boundaries).
- Reuse existing domain terminology (`token`, `base`, `reading`, `lang`) consistently with package contracts.

## Code Examples

### Shared Domain Types

Define cross-layer shared types in `apps/desktop/src/shared/types/*.ts` (imported via `@shared/types/*`) and renderer-local UI types in `apps/desktop/src/renderer/types/*.ts`, using `interface` for object shapes:

```ts
// apps/desktop/src/shared/types/search.ts
export interface SearchTokenHit {
  surface: string;
  base: string;
  reading?: string;
  pos?: string;
  matched: boolean;
  glosses?: string[];
}

export interface SearchHitItem {
  songId: string;
  time: number;
  rawText?: string;
  tokens: SearchTokenHit[];
}

export interface GroupedSearchResult {
  songId: string;
  hits: SearchHitItem[];
}
```

### Type-Only Imports

Always use `import type` for type-only imports to keep runtime bundles clean:

```ts
import type { GroupedSearchResult, SearchQueryMeta } from '@shared/types/search.js';
import type { Ref } from 'vue';
```

### Interface vs Type

- **`interface`** for object shapes: `interface Props`, `interface UseSearchOptions`, `interface SearchTokenHit`.
- **`type`** for unions and aliases: `type LyricPanelMode = 'timeline' | 'tokenization' | 'metadata'`, `type AnkiSubmitStatus = 'added' | 'appended' | 'error'`.

### API Response Casting

Use `apiClient` in `utils/apiClient.ts` (the single renderer business transport; base URL `127.0.0.1:3001` lives only in `utils/apiBase.ts`) so error mapping and JSON typing are enforced at the single ingress boundary:

```ts
import { apiGet } from '../utils/apiClient.js';

const payload = await apiGet<{ results: GroupedSearchResult[]; query?: SearchQueryMeta }>(
  `/api/search?q=${encodeURIComponent(query)}`
);
```

## Forbidden Patterns

- Silent `any` usage for bridge/API payloads.
- Repeated local type redefinitions for shared payloads.
- UI-only type forks that diverge from backend/package contract names.
