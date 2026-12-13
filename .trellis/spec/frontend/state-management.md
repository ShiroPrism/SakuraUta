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

> `App.vue` 的职责是三项：**装配 / 模板绑定 / 挂载引导**。音频状态的 `provide/inject` 面已在 0.52.1
> 删除；View 数据只经 `useViewBindings` 显式投影成 props 与 emits。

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
   options.showSubtitleTranslation.value = parsed.showSubtitleTranslation !== false;
   ```

   ⚠️ **新增一个偏好要同步改 5 处**：`StoredUiSettings` 类型、`UseUiPreferencesOptions`、
   `persistUiSettings` 的写入对象、`restoreUiPreferences` 的恢复、`watch([...])` 的订阅数组。
   漏第 5 处 = 值改了但从不落盘；漏第 4 处 = 刷新后悄悄回默认。

   其余 `localStorage` 键各自归它的 composable 所有、不在本模块范围内：侧栏折叠
   (`useAppNavigation`)、搜索历史 (`useSearch`)、导航位置 (`router.ts`)。
   ⚠️ 0.34.0 起 `okashi:playlists` 与 `okashi:recently-played` 成为**死键**（歌单/首页已移除，
   不再读写）—— 别拿它们当"仍在使用的键"的样板，也别为它们写清理代码（见 change-log/0.34.0.md）。

2. **需要主进程消费的设置 → 后端**：`POST /api/settings` 等配置端点 → `workspaceConfig` 写 `data/settings.json`（承载 `audioDirs` / `lyricsDirs` / `videoDirs` / `subtitleDirs`、词典选择、TTS 引擎/音色、Anki 映射、WebDAV 连接、`volumeTrim` 等持久配置）。目录配置同时会在 `localStorage` 里留一份供首屏恢复，但**真源是 `data/settings.json`**（主进程扫描要用）。

   ⚠️ **`window.okashi` 存在，但它是原生面 IPC 桥，不是业务通道**（ADR-0038 决策 3）。
   `preload.ts` 暴露的只有 13 个成员，**全属原生面三类**：文件对话框 `pick*`（2 个：
   `pickLibraryDirectory` / `pickYomitanZipFile`）、窗口控制 `window*`（8 个）、
   事件订阅 `on*`（3 个：`onWindowMaximizedChange` / `onWindowFullscreenChange` / `onLibraryUpdated`）。
   **没有任何业务方法**，也**没有** `saveSettings`、`pickVvmModelFile` 或 `getAppInfo`。
   renderer 的业务通信一律经 `renderer/utils/apiClient.ts`（基址只有 `renderer/utils/apiBase.ts`
   一份，`127.0.0.1:3001`）；媒体字节走 `utils/audioUrl.ts` / `mediaUrl.ts` / `coverUrl.ts`。

   ⚠️ **本节已多次与代码不符**：**散文清单必然再漂移**，所以这份清单现在由 `pnpm check:architecture` 的
   `ipc-native-surface-only` 门禁断言（白名单 = `pick*` / `window*` / `on*`）。
   改 `preload.ts` 时**以门禁为准**，别只改本文；门禁变红说明你正在往原生面里塞业务能力。

## 界面语言与内容转换设置

### 1. 适用范围

通用设置、原生菜单与对话框、外置 LRC 译文及 SUTA V4 学习文本共用这一份界面偏好。

### 2. 接口

- `GET /api/settings` 同时返回 `locale` 和 `convertSimplifiedContentToTraditional`。
- `POST /api/settings/ui` 接收 `UiSettingsPatch`，成功返回 `{ success: true, locale, convertSimplifiedContentToTraditional }`。

### 3. 读写契约

- `locale` 可为 `zh-CN`、`zh-TW`、`en`、`ja`。缺失或非法的语言字段由系统语言经 `normalizeOsLocaleToUiLocale` 归一（繁体映射 `zh-TW`，其余中文映射 `zh-CN`，日语映射 `ja`，其余回退 `en`），renderer 首帧同样以 `navigator.language` 走该映射，设置接口返回后以持久化值优先。转换偏好为布尔值，缺失时归一为 `false`。两字段可独立更新，`data/settings.json` 按 patch 合并并串行落盘。
- renderer 立即呈现用户选择，按操作顺序发送 patch。每个字段用服务端最后确认的值回滚，迟到的读取或写入响应不能覆盖较新的用户操作。
- 主进程把 `settings.json` 的完整临时文件原子替换为正式文件；Windows 文件监控或并发读取短暂占用目标时，允许在串行写队列内对 `EPERM` / `EBUSY` 做有界退避重试。
- `i18n/index.ts` 的 `shouldConvertSimplifiedContent` 是展示端生效条件。非 `zh-TW` 隐藏开关并暂停转换，持久化值保留。

### 4. 校验与错误

| 输入 | 结果 |
| --- | --- |
| 空 patch、未知字段、非法语言或非布尔开关 | `400`，`invalid_ui_settings` |
| 无效 JSON 或超出请求大小限制 | 分别返回 `400` 或 `413` |
| 落盘失败 | `500`，renderer 回滚该字段的最新失败操作 |

### 5. 常见输入

- 旧配置 `{ "locale": "en" }` 读取为英文界面、转换关闭。
- 仅提交 `{ "convertSimplifiedContentToTraditional": true }` 保留当前语言，返回繁中后生效。
- `"false"` 是字符串，必须拒绝，无配置写入。

### 6. 回归断言

`settings-ui-locale.test.mjs` 覆盖系统语言首帧、持久化语言优先、旧配置、非法 patch、并发保存、失败回滚及保留其他配置。`i18n-locales-parity.test.mjs` 校验四语 key 和插值占位符。Electron 实机连续切换还需核对落盘、控件语言、`html.lang`、原生壳及已加载内容热更新。

### 7. 调用示例

展示 computed 读取 `shouldConvertSimplifiedContent.value`，保存只发送 `{ locale: 'zh-TW' }` 或独立布尔 patch。保存整份乐观状态可能覆盖另一字段已确认的值。把转换结果写入歌词、语法缓存或业务 API 会污染原始数据。

## Sync and Drift Controls

- API contract changes must co-evolve with renderer typings.
- Playback and lyrics state updates must preserve ordering assumptions validated in prior changelog milestones.

### Nested refs and root-component HMR

- Vue templates only auto-unwrap **top-level** setup refs. A ref returned inside a composable object
  (`tokenizationSync.metadataPinnedTokenLineTime`) is still a `Ref` when bound directly as a prop;
  hoist it to a top-level const before binding:
  `const tokenizationPinnedLineTime = tokenizationSync.metadataPinnedTokenLineTime;`.
- `App.vue` is the root component. Its HMR uses a controlled full reload
  (`import.meta.hot.accept(() => window.location.reload())`) because replacing the root setup while
  keeping the old DOM/side effects can produce two live App instances and split event handlers from
  visible state. `main.ts` also unmounts an existing `#app.__vue_app__` and registers
  `import.meta.hot.dispose`.
- A clean dev session must have zero app-origin Vue warnings. The Electron dev CSP warning
  (`Insecure Content-Security-Policy`) is expected environment noise, not an app-origin warning.

### Library revision is dual-domain

`library-index-updated` carries `revision` (catalog) and `tokenRevision` (tokens), plus a single
main-process-decided `impact`:

- `catalog`: song set, lyric text, timing, or projection changed. Invalidate lyric lines, lyric
  metadata, grammar sidecars, tokenization, and word stats.
- `tokens`: only tokenization output changed (`enrich`). Invalidate tokenization and word stats;
  keep the visible lyric and grammar surfaces mounted and unchanged.
- `view`: only list display fields changed (tags, duration). Refresh the song list, but do not
  invalidate or reload learning-panel caches.

Rules:

- The classification lives only in `main/services/libraryEvents.ts`. Do not re-infer it from
  `reason` in renderer consumers.
- A catalog event must advance both revisions; otherwise tokenized lines can leak from the old
  library.
- Zero-change work must not emit an event: index with `indexedSongs=0 && removedSongs=0`,
  `filled=0`, `enriched=0`, or metadata backfill with zero successful writes.
- `GET /api/library-revision` returns both versions so event loss can converge each domain
  independently.

## Common Mistakes to Avoid

- Creating competing sources of truth between local state and backend payload.
- Encoding search relevance rules in renderer sorting when backend already defines ranking semantics.
- **新增 UI 偏好时只改 `useUiPreferences.ts` 的一半**：`persistUiSettings` / `restoreUiPreferences` / `watch` 三处任一漏掉，症状都是"看起来生效、重启后回默认"（见上节 5 处清单）。
- **把同名的显示偏好做成共享 ref 当"一致性"**：交互语义不同就该独立（音频侧「翻译 ↔ 罗马音」互斥会改写 `showLyricTranslation`；视频字幕的译文开关共享它就会被连带关掉）。独立偏好的理由必须写在 ref 的注释里（ADR-0033 决策 2）。
- **把所有曲库事件都当成整批缓存失效**：一次只改时长或 metadata 的 `view` 事件、一次只换
  token 的 `enrich` 事件都不应清空歌词与语法面板。按 `impact` 失效；catalog 才硬失效。
