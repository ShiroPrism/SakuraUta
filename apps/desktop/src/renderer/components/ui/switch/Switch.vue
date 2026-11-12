<script setup lang="ts">
import type { SwitchRootEmits, SwitchRootProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { SwitchRoot, SwitchThumb, useForwardPropsEmits } from 'reka-ui';
import { cn } from '@/renderer/lib/utils';

interface Props extends SwitchRootProps {
  class?: HTMLAttributes['class'];
}

const props = defineProps<Props>();
const emits = defineEmits<SwitchRootEmits>();
const forwarded = useForwardPropsEmits(props, emits);
</script>

<template>
  <SwitchRoot
    v-bind="forwarded"
    :class="
      cn(
        'peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--ok-surface-1)] focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-transparent data-[state=checked]:bg-[var(--ok-brand)] data-[state=unchecked]:border-[var(--ok-border-strong)] data-[state=unchecked]:bg-[var(--ok-surface-3)]',
        props.class
      )
    "
  >
    <SwitchThumb
      class="pointer-events-none block size-3.5 rounded-full bg-[var(--ok-surface-1)] shadow-sm transition-transform duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] data-[state=checked]:translate-x-[18px] data-[state=checked]:bg-[var(--ok-brand-foreground)] data-[state=unchecked]:translate-x-[2px]"
    />
  </SwitchRoot>
</template>
