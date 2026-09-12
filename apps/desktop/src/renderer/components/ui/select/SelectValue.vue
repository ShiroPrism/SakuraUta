<script setup lang="ts">
import type { SelectValueProps } from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import { SelectValue, useForwardProps } from 'reka-ui';
import { cn } from '@/renderer/lib/utils';

/**
 * 当前值显示：文案由 reka 从「已注册选项」的 textContent 解析（SelectItemText 注册，
 * 未展开时选项被 Teleport 进 DocumentFragment，因此首屏即可拿到标签），
 * 因此选项文案必须放在 SelectItem 内、且值非空字符串。
 */
const props = defineProps<SelectValueProps & { class?: HTMLAttributes['class'] }>();

const delegatedProps = reactiveOmit(props, 'class');

const forwardedProps = useForwardProps(delegatedProps);
</script>

<template>
  <SelectValue
    data-slot="select-value"
    v-bind="forwardedProps"
    :class="cn('truncate whitespace-nowrap', props.class)"
  >
    <slot />
  </SelectValue>
</template>
