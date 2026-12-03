<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { X } from '@lucide/vue';

const props = withDefaults(
  defineProps<{
    label?: string;
    disabled?: boolean;
  }>(),
  {
    label: undefined,
    disabled: false
  }
);

const emit = defineEmits<{
  (e: 'clear'): void;
}>();

const { t } = useI18n();
const resolvedLabel = computed(() => props.label ?? t('common.clearInput'));

const onClear = (event: MouseEvent) => {
  const button = event.currentTarget as HTMLButtonElement | null;
  button?.parentElement?.querySelector('input')?.focus();
  emit('clear');
};
</script>

<template>
  <button
    type="button"
    data-slot="clear-input"
    class="absolute top-1/2 right-2 flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-transparent text-[var(--ok-text-secondary)] opacity-75 transition-[color,background-color,opacity] duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] hover:opacity-100 active:bg-[var(--ok-surface-active)] focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
    :aria-label="resolvedLabel"
    :title="resolvedLabel"
    :disabled="disabled"
    @mousedown.prevent
    @click="onClear"
  >
    <X class="size-4" aria-hidden="true" />
  </button>
</template>
