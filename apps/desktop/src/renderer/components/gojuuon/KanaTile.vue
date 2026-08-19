<template>
  <button
    class="flex aspect-square cursor-pointer items-center justify-center rounded-xl border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-2xl font-semibold text-[var(--ok-text-primary)] transition duration-150 hover:border-[var(--ok-chip-active-border)] hover:bg-[var(--ok-chip-active-bg)] hover:shadow-[0_8px_18px_rgba(167,78,255,0.14)]"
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
