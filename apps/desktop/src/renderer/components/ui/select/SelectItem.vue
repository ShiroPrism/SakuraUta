<script setup lang="ts">
import type { SelectItemProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import { Check } from 'lucide-vue-next';
import { SelectItem, SelectItemIndicator, SelectItemText, useForwardProps } from 'reka-ui';
import { cn } from '@/renderer/lib/utils';

/**
 * 选项：`SelectItemText` 必须保留——它负责把文案注册给 root，
 * 触发器的当前值显示（SelectValue）依赖这份注册；选中态用品牌色勾号表达，
 * 不改变行底色（DESIGN.md §2.4：选中 = 品牌点缀 + 文本，不用整行染色）。
 */
const props = defineProps<SelectItemProps & { class?: HTMLAttributes['class'] }>();

const delegatedProps = reactiveOmit(props, 'class');

const forwardedProps = useForwardProps(delegatedProps);
</script>

<template>
  <SelectItem
    data-slot="select-item"
    v-bind="forwardedProps"
    :class="
      cn(
        'relative flex w-full cursor-default items-center rounded-md py-1.5 pr-8 pl-2.5 text-sm text-[var(--ok-text-secondary)] outline-hidden select-none',
        'focus:bg-accent focus:text-accent-foreground',
        'data-[state=checked]:font-medium data-[state=checked]:text-[var(--ok-text-primary)]',
        'data-[disabled]:pointer-events-none data-[disabled]:text-[var(--ok-text-disabled)]',
        props.class
      )
    "
  >
    <SelectItemText>
      <slot />
    </SelectItemText>
    <SelectItemIndicator
      class="absolute right-2 inline-flex items-center justify-center text-[var(--ok-brand-text)]"
    >
      <Check class="size-3.5" />
    </SelectItemIndicator>
  </SelectItem>
</template>
