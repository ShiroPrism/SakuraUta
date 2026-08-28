<template>
  <button
    class="flex aspect-square cursor-pointer items-center justify-center rounded-xl border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-2xl font-semibold text-[var(--ok-text-primary)] transition-colors duration-150 hover:border-[var(--ok-border-strong)] hover:bg-[var(--ok-surface-3)] active:bg-[var(--ok-surface-active)]"
  >
    {{ kana }}
  </button>
</template>

<script setup lang="ts">
interface Props {
  kana: string;
}

defineProps<Props>();
</script>
