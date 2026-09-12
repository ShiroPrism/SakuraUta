<script setup lang="ts">
import type { SelectContentEmits, SelectContentProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import { SelectContent, SelectPortal, SelectViewport, useForwardPropsEmits } from 'reka-ui';
import { cn } from '@/renderer/lib/utils';

/**
 * 选项面板：Portal 到 body，避免被滚动容器 / overflow 裁剪（Operate 浮层规则）。
 * 表面沿用菜单词汇（`bg-popover` = `--ok-surface-2`，见 globals.css 语义层），
 * 1px `--ok-border` + 中性功能投影（DESIGN.md §7 浮层；禁彩色阴影/玻璃拟态）。
 * 宽度至少与触发器对齐，长文案可自然撑开。
 */
defineOptions({
  inheritAttrs: false
});

const props = withDefaults(defineProps<SelectContentProps & { class?: HTMLAttributes['class'] }>(), {
  position: 'popper',
  sideOffset: 6
});

const emits = defineEmits<SelectContentEmits>();

const delegatedProps = reactiveOmit(props, 'class');

const forwarded = useForwardPropsEmits(delegatedProps, emits);
</script>

<template>
  <SelectPortal>
    <SelectContent
      data-slot="select-content"
      v-bind="{ ...$attrs, ...forwarded }"
      :class="
        cn(
          'relative z-50 max-h-(--reka-select-content-available-height) min-w-(--reka-select-trigger-width) overflow-hidden rounded-[10px] border border-[var(--ok-border)] bg-popover text-popover-foreground shadow-[0_16px_48px_rgba(0,0,0,0.42)]',
          'origin-(--reka-select-content-transform-origin)',
          'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2',
          props.class
        )
      "
    >
      <SelectViewport class="p-1">
        <slot />
      </SelectViewport>
    </SelectContent>
  </SelectPortal>
</template>
