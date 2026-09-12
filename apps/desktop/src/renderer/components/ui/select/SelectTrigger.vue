<script setup lang="ts">
import type { SelectTriggerProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import { ChevronDown } from 'lucide-vue-next';
import { SelectIcon, SelectTrigger, useForwardProps } from 'reka-ui';
import { cn } from '@/renderer/lib/utils';

/**
 * 统一的 Select 触发器（DESIGN.md §7 输入 / §5 圆角「控件 8px」）：
 * 默认底 `--ok-surface-2` + `--ok-border-strong`，hover 抬到 `--ok-surface-3`，
 * 聚焦保持边框 + 2px 品牌焦点环；展开时 chevron 翻转 180°（仅 transform，符合 §6 动效约定）。
 *
 * 宽度由内容决定（w-fit），调用方可用 class 覆盖；选项面板最小宽度与触发器对齐
 * （见 SelectContent 的 `min-w-(--reka-select-trigger-width)`）。
 */
const props = withDefaults(
  defineProps<SelectTriggerProps & { class?: HTMLAttributes['class']; size?: 'sm' | 'default' }>(),
  {
    size: 'default'
  }
);

const delegatedProps = reactiveOmit(props, 'class', 'size');

const forwardedProps = useForwardProps(delegatedProps);
</script>

<template>
  <SelectTrigger
    data-slot="select-trigger"
    :data-size="size"
    v-bind="forwardedProps"
    :class="
      cn(
        'group inline-flex w-fit shrink-0 cursor-pointer items-center gap-2 rounded-md border border-[var(--ok-border-strong)] bg-surface-2 px-3 text-sm text-[var(--ok-text-primary)] transition-[color,background-color,border-color,box-shadow] duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] outline-hidden select-none',
        'hover:bg-surface-3',
        'focus-visible:ring-ring focus-visible:ring-2',
        'data-[state=open]:bg-surface-3',
        'data-[placeholder]:text-[var(--ok-text-muted)]',
        'disabled:pointer-events-none disabled:border-[var(--ok-border-emphasis)] disabled:text-[var(--ok-text-disabled)]',
        size === 'sm' ? 'h-8 text-[13px]' : 'h-9',
        props.class
      )
    "
  >
    <slot />
    <SelectIcon as-child>
      <ChevronDown
        class="size-3.5 shrink-0 text-[var(--ok-text-muted)] transition-transform duration-[var(--ok-motion-base)] ease-[var(--ok-ease)] group-data-[state=open]:rotate-180"
      />
    </SelectIcon>
  </SelectTrigger>
</template>
