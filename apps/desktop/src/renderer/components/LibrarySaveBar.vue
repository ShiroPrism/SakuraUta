<template>
  <section
    class="flex items-center justify-between gap-4 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] px-5 py-3.5"
  >
    <div class="min-w-0">
      <p class="text-[14px] font-medium text-[var(--ok-text-primary)]">{{ t('common.librarySave.title') }}</p>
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
import { useI18n } from 'vue-i18n';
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
const { t } = useI18n();

const statusText = computed(() => resolveLibrarySaveStatus(props));

const buttonLabel = computed(() => {
  if (props.isRebuilding) {
    return t('common.librarySave.buttonRebuilding');
  }
  if (props.isApplying) {
    return t('common.librarySave.buttonApplying');
  }
  return t('common.librarySave.buttonSave');
});
</script>
