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

**There are two persistence channels — pick by who needs to read the value.**

1. **纯界面偏好 → `localStorage`**，唯一键 `okashi:desktop-settings`。
   `useUiPreferences.ts` 是**唯一**的读写点（`persistUiSettings` / `restoreUiPreferences`），
   状态本身仍归各自的 composable（如 `useLyricsDisplay`）。启动恢复由 `App.vue` 在挂载时调用
   `restoreUiPreferences()`，必须在 `useSearch.loadSearchHistoryFromStorage()` **之前**。

   ```ts
   // useUiPreferences.ts
   export const UI_SETTINGS_STORAGE_KEY = 'okashi:desktop-settings';
   // 默认「开」的布尔偏好用 `!== false` 恢复（缺字段时保持开启）
   options.showTokenSentenceBox.value = parsed.showTokenSentenceBox !== false;
   ```

   ⚠️ **新增一个偏好要同步改 5 处**：`StoredUiSettings` 类型、`UseUiPreferencesOptions`、
   `persistUiSettings` 的写入对象、`restoreUiPreferences` 的恢复、`watch([...])` 的订阅数组。
   漏第 5 处 = 值改了但从不落盘；漏第 4 处 = 刷新后悄悄回默认。

   其余 `localStorage` 键各自归它的 composable 所有、不在本模块范围内：侧栏折叠
   (`useAppNavigation`)、搜索历史 (`useSearch`)、导航位置 (`router.ts`)。
   ⚠️ 0.34.0 起 `okashi:playlists` 与 `okashi:recently-played` 成为**死键**（歌单/首页已移除，
   不再读写）—— 别拿它们当"仍在使用的键"的样板，也别为它们写清理代码（见 change-log/0.34.0.md）。

2. **需要主进程消费的设置 → 后端**：`POST /api/settings` → `saveSettingsJson()` →
   `workspaceConfig` 写 `data/settings.json`。**只有曲库目录**（`audioDirs` / `lyricsDirs` /
   `videoDirs`）走这条。这类值同时会在 `localStorage` 里留一份供首屏恢复，但**真源是
   `data/settings.json`**（主进程扫描要用）。

   ⚠️ **`window.okashi` 存在，但它是窄面 IPC 桥，不是通用设置通道**。`preload.ts` 暴露的
   只有：`search` / `wordStats` / `resolveAudioPath` / `getAppInfo` / 目录选择 / 窗口控制 /
   `onLibraryUpdated` / `getLibraryRevision` / Anki 三个方法。**没有** `saveSettings`。
   renderer 的其余通信一律走 `http://localhost:3001/api/*`。
   本节曾写成"UI 设置走 `window.okashi.saveSettings` 桥"，与代码不符，已按实际通道更正。

## Sync and Drift Controls

- API contract changes must co-evolve with renderer typings.
- Playback and lyrics state updates must preserve ordering assumptions validated in prior changelog milestones.

## Common Mistakes to Avoid

- Creating competing sources of truth between local state and backend payload.
- Encoding search relevance rules in renderer sorting when backend already defines ranking semantics.
- **新增 UI 偏好时只改 `useUiPreferences.ts` 的一半**：`persistUiSettings` / `restoreUiPreferences` / `watch` 三处任一漏掉，症状都是"看起来生效、重启后回默认"（见上节 5 处清单）。
- **把同名的显示偏好做成共享 ref 当"一致性"**：交互语义不同就该独立（音频侧「翻译 ↔ 罗马音」互斥会改写 `showLyricTranslation`；视频字幕的译文开关共享它就会被连带关掉）。独立偏好的理由必须写在 ref 的注释里（ADR-0033 决策 2）。
