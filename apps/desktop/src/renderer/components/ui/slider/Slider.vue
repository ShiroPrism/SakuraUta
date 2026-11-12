<script setup lang="ts">
import type { SliderRootEmits, SliderRootProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { SliderRange, SliderRoot, SliderThumb, SliderTrack, useForwardPropsEmits } from 'reka-ui';
import { cn } from '@/renderer/lib/utils';

interface Props extends SliderRootProps {
  class?: HTMLAttributes['class'];
}

const props = defineProps<Props>();
const emits = defineEmits<SliderRootEmits>();
const forwarded = useForwardPropsEmits(props, emits);

defineOptions({ inheritAttrs: false });
</script>

<template>
  <SliderRoot
    v-bind="forwarded"
    :class="cn('relative flex w-full cursor-pointer touch-none select-none items-center', props.class)"
  >
    <SliderTrack class="relative h-1 w-full grow overflow-hidden rounded-full bg-[var(--ok-surface-3)]">
      <SliderRange class="absolute h-full bg-[var(--ok-brand)]" />
    </SliderTrack>
    <!-- a11y 属性（aria-label 等）落在 role=slider 的可聚焦 thumb 上，而不是 root -->
    <SliderThumb
      v-bind="$attrs"
      class="block size-3.5 shrink-0 rounded-full border-2 border-[var(--ok-surface-1)] bg-[var(--ok-brand)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-brand-hover)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--ok-surface-1)] focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50"
    />
  </SliderRoot>
</template>
