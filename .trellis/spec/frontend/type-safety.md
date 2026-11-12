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

Define shared types in `apps/desktop/src/types/*.ts` using `interface` for object shapes:

```ts
// src/types/search.ts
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
import type { GroupedSearchResult, SearchQueryMeta } from '../../types/search.js';
import type { Ref } from 'vue';
```

### Interface vs Type

- **`interface`** for object shapes: `interface Props`, `interface UseSearchOptions`, `interface SearchTokenHit`.
- **`type`** for unions and aliases: `type LyricPanelMode = 'timeline' | 'tokenization' | 'metadata'`, `type AnkiSubmitStatus = 'added' | 'appended' | 'error'`.

### API Response Casting

Cast JSON responses explicitly at the data ingress boundary (in the renderer this ingress is
`utils/apiClient.ts` — the single business transport; base URL `127.0.0.1:3001` lives only in `utils/apiBase.ts`):

```ts
const response = await fetch(`http://127.0.0.1:3001/api/search?q=${encodeURIComponent(query)}`);
const payload = (await response.json()) as { results: GroupedSearchResult[]; query?: SearchQueryMeta };
```

## Forbidden Patterns

- Silent `any` usage for bridge/API payloads.
- Repeated local type redefinitions for shared payloads.
- UI-only type forks that diverge from backend/package contract names.
