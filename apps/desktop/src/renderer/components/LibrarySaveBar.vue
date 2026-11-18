<template>
  <section
    class="flex items-center justify-between gap-4 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] px-5 py-3.5"
  >
    <div class="min-w-0">
      <p class="text-[14px] font-medium text-[var(--ok-text-primary)]">库索引</p>
      <p class="mt-0.5 truncate text-xs text-[var(--ok-text-muted)]" :title="statusText">
        {{ statusText }}
      </p>
      <p
        v-if="lastIndexError"
        class="mt-0.5 truncate text-xs text-[var(--ok-danger)]"
        role="alert"
        :title="lastIndexError"
      >
        {{ lastIndexError }}
      </p>
    </div>
    <Button class="shrink-0" size="sm" :disabled="isRebuilding || isApplying" @click="onApply">
      <RefreshCw v-if="isRebuilding || isApplying" class="size-3.5 animate-spin" aria-hidden="true" />
      <Save v-else class="size-3.5" aria-hidden="true" />
      {{ buttonLabel }}
    </Button>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { RefreshCw, Save } from '@lucide/vue';

import { Button } from './ui/button';
import { resolveLibrarySaveStatus } from '../utils/librarySaveStatus.js';

interface Props {
  summary: string;
  isRebuilding: boolean;
  isIndexing: boolean;
  indexPending: boolean;
  indexDeferredReason: '' | 'dictionary-rebuild-required';
  isApplying: boolean;
  notice: string;
  lastIndexError: string;
  onApply: () => void;
}

const props = defineProps<Props>();

const statusText = computed(() => resolveLibrarySaveStatus(props));

const buttonLabel = computed(() => {
  if (props.isRebuilding) {
    return '重建中…';
  }
  if (props.isApplying) {
    return '保存中…';
  }
  return '保存并索引';
});
</script>
