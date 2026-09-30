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

### Convention: 多触发源共享的「暂停—恢复」机制 = owner 引用计数

**问题**：一个可恢复的暂停（`usePlaybackInterlude`：暂停正在响的那一路、事后恢复）如果有**多个触发源**
（释义弹窗、TTS 朗读……），用「单条记录」存被暂停的那一路必然出错 —— 后收尾的那个触发源会把别人的记录消费掉。

**实测故障**（0.36.x，TTS 朗读接入时）：弹窗打开 → 音乐暂停（记录 = audio）→ 点朗读 → 朗读结束调 `endInterlude`
→ 记录被消费、音乐恢复，**而弹窗还开着**（用户还在读释义）。ADR-0034 的「关窗才恢复」被破坏。

**契约**（`usePlaybackInterlude`，ADR-0037）：

```ts
beginInterlude(owner: string): void;   // 无记录 → 暂停正在响的一路并登记 owner；已有记录 → 只登记（幂等，Set）
endInterlude(owner: string): void;     // owners 不含该 owner → 完全无操作；删除后 owners 非空 → 不恢复；空了才恢复
abandonInterlude(owner: string): void; // 只注销该 owner，不恢复；owners 空了才清记录
```

不变式：**`owners ≠ ∅ ⟺ 记录 ≠ null`**。恢复只在「最后一个持有者松手」时发生，且仍要过 ADR-0034 那道
「别路已在响 → 放弃恢复」的闸。

**装配**：owner 字符串由组合根（`App.vue`）在注入时固定（`'popup'` / `'tts'`），composable 内部不认识具体触发源。
新增触发源 = 加一个 owner 名 + 三个回调，**不要**加 lane、也不要在别处写「先问另一个触发源是否在忙」的守卫
（那种守卫正是单记录机制的补丁，owner 化后必须删掉）。

**测试**：`tests/check-playback-interlude.mjs`（`pnpm check:playback-interlude`，环境无关）已钉住嵌套持有、
反序嵌套、非持有者 end 无操作、按 owner abandon、别路在响放弃恢复、无 sounding lane 不登记、同 owner 重复 begin 幂等。
改这个 composable 必须跑它。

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
