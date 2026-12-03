<template>
  <Teleport to="body">
    <section
      v-if="hasTask"
      class="fixed right-4 bottom-[100px] z-20 w-[min(420px,calc(100vw-2rem))] overflow-hidden rounded-[10px] border bg-[var(--ok-surface-1)] shadow-[0_16px_42px_rgba(0,0,0,0.42)]"
      :class="statusShellClass"
      role="status"
      aria-live="polite"
      aria-atomic="false"
      data-online-playlist-task-toast
    >
      <div class="flex items-start gap-3 px-4 py-3">
        <component :is="statusIcon" class="mt-0.5 h-4 w-4 shrink-0" :class="statusIconClass" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium text-[var(--ok-text-primary)]">{{ statusTitle }}</p>
          <p class="mt-0.5 truncate text-xs text-[var(--ok-text-muted)]" :title="statusDetail">
            {{ statusDetail }}
          </p>
          <p v-if="running" class="mt-1 text-xs tabular-nums text-[var(--ok-text-secondary)]">
            {{ t('playlists.progress.completedOfTotal', { completed, total }) }}
          </p>

          <div v-if="running" class="mt-2.5 h-[3px] overflow-hidden rounded-full bg-[var(--ok-border)]">
            <div class="h-full rounded-full bg-[var(--ok-brand)]" :style="{ width: `${percent}%` }" />
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-1">
          <Button v-if="running" variant="secondary" size="sm" @click="$emit('cancel')">
            <X />
            {{ t('common.cancel') }}
          </Button>
          <button
            v-else-if="showClose"
            type="button"
            class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
            :aria-label="t('playlists.progress.closeStatusAria')"
            :title="t('common.close')"
            @click="$emit('dismiss')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
      </div>
    </section>
  </Teleport>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { CircleAlert, CircleCheck, CircleMinus, LoaderCircle, X } from '@lucide/vue';

const { t } = useI18n();
import { Button } from '../ui/button';
import type { OnlineImportProgress } from '../../composables/useImport.js';

interface Props {
  progress: OnlineImportProgress | null;
  error: string;
  showClose?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  showClose: true
});

defineEmits<{
  cancel: [];
  dismiss: [];
}>();

const running = computed(() => props.progress?.state === 'running');
const hasTask = computed(() => props.progress !== null || Boolean(props.error));
const completed = computed(() => props.progress?.completed ?? 0);
const total = computed(() => props.progress?.total ?? 0);
const currentTitle = computed(() => props.progress?.currentTitle ?? '');
const percent = computed(() =>
  total.value > 0 ? Math.min(100, Math.round((completed.value / total.value) * 100)) : 0
);

const statusTitle = computed(() => {
  if (props.error && !props.progress) return t('playlists.progress.failedTitle');
  switch (props.progress?.state) {
    case 'running':
      return t('playlists.progress.runningTitle');
    case 'done':
      return t('playlists.progress.doneTitle');
    case 'cancelled':
      return t('playlists.progress.cancelledTitle');
    case 'failed':
      return t('playlists.progress.failedTitle');
    default:
      return t('playlists.progress.defaultTitle');
  }
});

const summaryText = computed(() => {
  if (!props.progress) return '';
  if (running.value) return '';
  if (props.progress.error) return props.progress.error;
  return t('playlists.progress.summary', {
    ok: props.progress.lyricOk,
    missing: props.progress.lyricMissing,
    failed: props.progress.sourceFailed
  });
});

const statusDetail = computed(() => {
  if (running.value) {
    return currentTitle.value
      ? t('playlists.progress.processingTitle', { title: currentTitle.value })
      : t('playlists.progress.preparing');
  }
  return props.error || summaryText.value;
});

const statusIcon = computed(() => {
  if (running.value) return LoaderCircle;
  switch (props.progress?.state) {
    case 'done':
      return CircleCheck;
    case 'failed':
      return CircleAlert;
    default:
      return CircleMinus;
  }
});

const statusIconClass = computed(() => {
  if (running.value) return 'animate-spin text-[var(--ok-brand-text)]';
  if (props.progress?.state === 'done') return 'text-[var(--ok-brand-text)]';
  if (props.progress?.state === 'failed' || (props.error && !props.progress)) {
    return 'text-[var(--ok-danger)]';
  }
  return 'text-[var(--ok-text-muted)]';
});

const statusShellClass = computed(() => {
  if (running.value) {
    return 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]';
  }
  if (props.progress?.state === 'failed' || (props.error && !props.progress)) {
    return 'border-[var(--ok-danger)] bg-[var(--ok-surface-1)]';
  }
  return 'border-[var(--ok-border)] bg-[var(--ok-surface-1)]';
});
</script>
