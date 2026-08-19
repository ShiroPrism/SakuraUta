<template>
  <header class="flex flex-col gap-1">
    <div class="flex items-center gap-3">
      <button
        v-if="showBack"
        class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)]"
        @click="$emit('back')"
      >
        <ArrowLeft :size="16" />
      </button>
      <h2 class="text-2xl font-bold text-[var(--ok-text-primary)]">{{ title }}</h2>
    </div>
    <p v-if="subtitle" class="text-sm text-[var(--ok-text-secondary)]">{{ subtitle }}</p>
  </header>
</template>

<script setup lang="ts">
import { ArrowLeft } from 'lucide-vue-next';

interface Props {
  title: string;
  subtitle?: string;
  showBack?: boolean;
}

withDefaults(defineProps<Props>(), {
  showBack: false
});

defineEmits<{
  back: [];
}>();
</script>
