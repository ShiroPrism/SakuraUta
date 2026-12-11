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
    <Button class="shrink-0" size="sm" :disabled="isButtonBusy" @click="onApply">
      <RefreshCw v-if="isButtonBusy" class="size-3.5 animate-spin" aria-hidden="true" />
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
  isAutoApplyPending?: boolean;
  notice: string;
  lastIndexError: string;
  onApply: () => void;
}

const props = withDefaults(defineProps<Props>(), { isAutoApplyPending: false });
const { t } = useI18n();

const statusText = computed(() => resolveLibrarySaveStatus(props));

const isIndexingBusy = computed(
  () => props.isIndexing || (props.indexPending && props.indexDeferredReason !== 'dictionary-rebuild-required')
);

const isButtonBusy = computed(
  () => props.isRebuilding || props.isApplying || Boolean(props.isAutoApplyPending) || isIndexingBusy.value
);

const buttonLabel = computed(() => {
  if (props.isRebuilding) {
    return t('common.librarySave.buttonRebuilding');
  }
  if (props.isApplying || props.isAutoApplyPending) {
    return t('common.librarySave.buttonApplying');
  }
  if (isIndexingBusy.value) {
    return t('common.librarySave.buttonIndexing');
  }
  return t('common.librarySave.buttonSave');
});
</script>
