<template>
  <section
    class="rounded-[10px] border border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] p-4"
    role="status"
    aria-live="polite"
    data-online-playlist-dialog-progress
  >
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <p class="text-sm font-medium text-[var(--ok-text-primary)]">
          {{ t('playlists.progress.dialogRunningTitle') }}
        </p>
        <p class="mt-1 truncate text-xs text-[var(--ok-text-muted)]">
          {{ t('playlists.progress.completedOfTotal', { completed: progress.completed, total: progress.total }) }}
          <template v-if="progress.currentTitle"> · {{ progress.currentTitle }}</template>
        </p>
      </div>
      <Button variant="secondary" size="sm" @click="$emit('cancel')">
        <X />
        {{ t('common.cancel') }}
      </Button>
    </div>
    <div class="mt-3 h-[3px] overflow-hidden rounded-full bg-[var(--ok-border)]">
      <div class="h-full rounded-full bg-[var(--ok-brand)]" :style="{ width: `${percent}%` }" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { X } from '@lucide/vue';

const { t } = useI18n();
import { Button } from '../ui/button';
import type { OnlineImportProgress } from '../../composables/useImport.js';

interface Props {
  progress: OnlineImportProgress;
}

const props = defineProps<Props>();

defineEmits<{
  cancel: [];
}>();

const percent = computed(() => {
  if (props.progress.total <= 0) {
    return 0;
  }
  return Math.min(100, Math.round((props.progress.completed / props.progress.total) * 100));
});
</script>
