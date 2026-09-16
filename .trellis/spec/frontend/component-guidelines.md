# Component Guidelines

## Component Model

- Renderer uses Vue SFC components organized by panel responsibilities.
- Keep components presentation-focused; place stateful or cross-panel behavior in composables.
- Prefer explicit props/events over hidden shared mutable state.
- All components use `<script setup lang="ts">` exclusively. No Options API.

## Code Examples

### Props and Emits

Components define a local `Props` interface and use typed `defineProps` / `defineEmits`:

```vue
<script setup lang="ts">
interface Props {
  currentPlayTime: number;
  isPlaying: boolean;
  playbackRate: number;
  volume: number;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  seek: [event: Event];
  'toggle-play': [];
  'playback-rate-change': [value: number];
  'volume-change': [value: number];
}>();
</script>
```

- Event names use **kebab-case** (`'toggle-play'`, `'playback-rate-input'`).
- Payload types use tuple syntax: `[value: number]` or `[]` for no payload.
- Component file names are **PascalCase** with `Panel` / `Modal` / `Popup` suffix.

## Contract Boundaries

- Components must not import Node-only modules.
- Any bridge/API payload assumptions should be typed and kept consistent with `env.d.ts`.
- If UI needs new data fields from backend, update backend handler and renderer type contract together.

## Styling

- Tailwind utility classes are the default styling approach.
- Reuse existing visual patterns before adding new one-off utility combinations.
- Avoid introducing a second global style layer or ad-hoc CSS architecture.
- `DESIGN.md` (repo root) is the visual source of truth. Colors, spacing, and motion must come from the `--ok-*` token set defined in `App.vue`; do not introduce parallel token names or hard-code hex values outside `App.vue`.
- No decorative gradients or background blobs. The only sanctioned non-flat visual element is the album-cover photo mode. CTA surfaces are solid.
- Motion uses the three-step palette (`--ok-motion-quick/base/slow`) and `--ok-ease`; avoid ad-hoc durations/easings.

## Interaction Patterns to Preserve

- **Search result click = 单句播放（试听选中句）**，不改全局播放状态、不写「最近播放」、不打开全屏面板；「全局播放」按钮才是进全局播放器的入口（ADR-0023）。不要让点击命中重新变成"直接切歌 + 全屏学习面板"的隐式联动。
- Lyrics interaction behavior should preserve current usability constraints:
	- context menu interaction
	- cumulative time offset behavior
	- reset on song switch
	- translation/romaji mutual exclusivity

## Component Contract Convention

- 面板组件的 props/事件用类型化 `defineProps` + `defineEmits`；事件名 kebab-case（如 `play-line` / `play-global`）。
- 回调函数 prop（`playHit` / `formatTime` 之类由 View 直接下传的）与本仓既有面板并存，选择时不制造同一个组件内的两套风格。
- **同一个词在两个上下文里出现时不要合并**：`LyricsMetadataPanel` 的定位高亮（搜索上下文的「命中」句）、`LyricsDisplayPanel` 的播放行高亮（播放上下文的 `activeLyricIndex`）、影子播放的活动键（哪一句正在被试听）是三个独立概念，来源、驱动与样式都要分开。
- **靠 prop 的"可选性"复用面板，而不是复制一份**：`LyricsMetadataPanel` 在搜索页与全屏面板是同一个组件，差异只有"是否传 `selectedEntryTime`"（是否定位高亮）。新增需求优先考虑加可选 prop 而不是分叉组件。

## Common Mistakes to Avoid

- Moving package/backend logic into renderer components.
- Adding API fields in UI without updating bridge/backend declarations.
- Re-implementing normalization/tokenization logic in component code.
