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

- Search result click should continue to align playback and lyrics timeline.
- Lyrics interaction behavior should preserve current usability constraints:
	- context menu interaction
	- cumulative time offset behavior
	- reset on song switch
	- translation/romaji mutual exclusivity

## Common Mistakes to Avoid

- Moving package/backend logic into renderer components.
- Adding API fields in UI without updating bridge/backend declarations.
- Re-implementing normalization/tokenization logic in component code.
