<template>
  <section
    class="flex items-center justify-between gap-4 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] px-5 py-3.5"
  >
    <div class="min-w-0">
      <p class="text-[14px] font-medium text-[var(--ok-text-primary)]">库索引</p>
      <p class="mt-0.5 truncate text-xs text-[var(--ok-text-muted)]" :title="summary">
        {{ isRebuilding ? '正在后台重建索引，完成后列表会自动刷新…' : summary }}
      </p>
    </div>
    <Button class="shrink-0" size="sm" :disabled="isRebuilding" @click="onApply">
      <RefreshCw v-if="isRebuilding" class="size-3.5 animate-spin" aria-hidden="true" />
      <Save v-else class="size-3.5" aria-hidden="true" />
      {{ isRebuilding ? '重建中…' : '保存并重建' }}
    </Button>
  </section>
</template>

<script setup lang="ts">
import { RefreshCw, Save } from '@lucide/vue';

import { Button } from './ui/button';

interface Props {
  summary: string;
  isRebuilding: boolean;
  onApply: () => void;
}

defineProps<Props>();
</script>
