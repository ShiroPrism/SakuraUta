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

### Convention: resize / ResizeObserver 几何处理器 = rAF 合帧 + 读前置写后置

**What**：任何由 `window resize` / `ResizeObserver` 驱动、需要「读几何 → 写响应式或 DOM」的处理器，
回调本身只做**调度**；实际工作放进 `requestAnimationFrame`，且一轮内**先集中读、后集中写**。
现有实现：`useLyricsTimeline`（spacer 重算）、`SongListPanel` / `VideoPlaybackPanel` / `SearchInputHistoryPanel`（0.35.1）。

**Why**：拖拽缩放时每个尺寸步都派发事件/RO 回调。若每步各跑一轮「读→写→(Vue flush)→再读」，
读写交替 = 每帧多次强制同步布局（layout thrash），表现为缩放卡顿。合帧后每帧至多一轮批量读→批量写。

**Rules**：
- 后一次调度**覆盖**前一次（`cancelAnimationFrame` 后再排），不许排队堆积。
- 每个 rAF 都有**成对 cancel**：卸载 / 作用域销毁 / 容器重挂（RO `disconnect` 时一并 cancel）。
- ⚠️ 两级调度（`nextTick` → rAF）要在异步回调入口加 `unmounted` 守卫——否则卸载先于 nextTick 回调时，
  cancel 跑完之后 nextTick 仍会排一个**无人取消**的孤儿 rAF（0.35.1 trellis-check 实际抓到过）。
- 写之前比较现值，**值未变则不写**（避免冗余 Vue 更新触发下游重算）。
- **不抽公共 hook**：各链路语义不同（spacer / 虚拟列表窗口 / 居中 / 条数折叠），就地各写各的调度；
  三行相似的调度代码好过一个过早抽象。
- 只改**调度方式**，不改**行为结果**：改后用实测几何对拍（判据见 `quality-guidelines.md` 实机探针节）。

**Related**：外壳尺寸契约（禁 `transition-all`、同帧收敛、离散跳变缓动）在 `DESIGN.md §6` 与 ADR-0036，不在此重复。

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
