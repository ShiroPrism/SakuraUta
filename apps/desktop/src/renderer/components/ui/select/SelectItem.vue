<script setup lang="ts">
import type { SelectItemProps } from 'reka-ui';
import type { ComponentPublicInstance, HTMLAttributes } from 'vue';
import { nextTick, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import { Check } from '@lucide/vue';
import { injectSelectRootContext, SelectItem, SelectItemIndicator, SelectItemText, useForwardProps } from 'reka-ui';
import { cn } from '@/renderer/lib/utils';

/**
 * 选项：`SelectItemText` 必须保留——它负责把文案注册给 root，
 * 触发器的当前值显示（SelectValue）依赖这份注册；选中态用品牌色勾号表达，
 * 不改变行底色（DESIGN.md §2.4：选中 = 品牌点缀 + 文本，不用整行染色）。
 *
 * reka-ui 的 `SelectItemText` 只在 `onMounted` 时向 root 注册一次 `textContent`：
 * 菜单关闭时选项挂在隐藏的 DocumentFragment 内，切换界面语言后 DOM 文本已更新但
 * root 里的 `optionsSet` 仍保留旧文案，导致 `<SelectValue />` 在点开前一直停在旧语言。
 * 这里监听 `SelectItemText` DOM 文本变更与 `<KeepAlive>` 重激活，同步刷新 root 注册。
 */
const props = defineProps<SelectItemProps & { class?: HTMLAttributes['class'] }>();

const delegatedProps = reactiveOmit(props, 'class');

const forwardedProps = useForwardProps(delegatedProps);

const rootContext = injectSelectRootContext();
const itemTextRef = ref<ComponentPublicInstance | null>(null);
let textObserver: MutationObserver | null = null;
let lastRegistered: { value: SelectItemProps['value']; disabled: boolean; textContent: string } | null = null;

function readOptionSnapshot() {
  const el = itemTextRef.value?.$el;
  if (!(el instanceof Element)) {
    return null;
  }
  return {
    el,
    option: {
      value: props.value,
      disabled: Boolean(props.disabled),
      textContent: el.textContent ?? props.value?.toString() ?? ''
    }
  };
}

function syncOptionText(): void {
  const snapshot = readOptionSnapshot();
  if (!snapshot) {
    return;
  }
  const { option } = snapshot;
  if (
    lastRegistered &&
    Object.is(lastRegistered.value, option.value) &&
    lastRegistered.disabled === option.disabled &&
    lastRegistered.textContent === option.textContent
  ) {
    return;
  }
  lastRegistered = option;
  rootContext.onOptionAdd(option);
}

onMounted(() => {
  const snapshot = readOptionSnapshot();
  if (!snapshot) {
    return;
  }
  lastRegistered = snapshot.option;
  if (typeof MutationObserver !== 'undefined') {
    textObserver = new MutationObserver(() => {
      syncOptionText();
    });
    textObserver.observe(snapshot.el, {
      characterData: true,
      childList: true,
      subtree: true
    });
  }
});

watch(
  () => [props.value, props.disabled],
  () => {
    syncOptionText();
  },
  { flush: 'post' }
);

onActivated(() => {
  void nextTick(syncOptionText);
});

onBeforeUnmount(() => {
  textObserver?.disconnect();
  textObserver = null;
  lastRegistered = null;
});
</script>

<template>
  <SelectItem
    data-slot="select-item"
    v-bind="forwardedProps"
    :class="
      cn(
        'relative flex w-full cursor-pointer items-center rounded-md py-1.5 pr-8 pl-2.5 text-sm text-[var(--ok-text-secondary)] outline-hidden select-none',
        'focus:bg-accent focus:text-accent-foreground',
        'data-[state=checked]:font-medium data-[state=checked]:text-[var(--ok-text-primary)]',
        'data-[disabled]:pointer-events-none data-[disabled]:text-[var(--ok-text-disabled)]',
        props.class
      )
    "
  >
    <SelectItemText ref="itemTextRef">
      <slot />
    </SelectItemText>
    <SelectItemIndicator class="absolute right-2 inline-flex items-center justify-center text-[var(--ok-brand-text)]">
      <Check class="size-3.5" />
    </SelectItemIndicator>
  </SelectItem>
</template>
