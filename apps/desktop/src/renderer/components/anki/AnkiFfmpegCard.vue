<template>
  <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
    <header class="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">
          {{ t('settings.anki.ffmpegTitle') }}
        </h3>
        <span
          class="inline-flex h-5 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium"
          :class="badgeClass"
          role="status"
          aria-live="polite"
        >
          <span class="size-1.5 rounded-full" :class="dotClass" aria-hidden="true" />
          {{ badgeLabel }}
        </span>
      </div>

      <div class="flex shrink-0 flex-wrap items-center gap-1.5">
        <Button
          v-if="
            status &&
            !status.downloading &&
            status.downloadSupported &&
            !status.managedInstalled &&
            status.source === 'missing'
          "
          variant="secondary"
          size="sm"
          :disabled="isLoading || isRemoving"
          @click="download"
        >
          <Download class="size-3.5" aria-hidden="true" />
          {{ t('settings.anki.ffmpegDownloadButton') }}
        </Button>

        <Button v-else-if="status?.downloading" variant="secondary" size="sm" disabled>
          <LoaderCircle class="size-3.5 animate-spin" aria-hidden="true" />
          {{ t('settings.anki.ffmpegDownloadingButton') }}
        </Button>

        <template v-else-if="status?.managedInstalled">
          <Button
            v-if="status.downloadSupported"
            variant="quiet"
            size="sm"
            :disabled="isLoading || isRemoving"
            @click="download"
          >
            <RefreshCw class="size-3.5" aria-hidden="true" />
            {{ t('settings.anki.ffmpegRedownloadButton') }}
          </Button>
          <Button
            variant="quiet"
            size="sm"
            class="text-[var(--ok-danger)] hover:text-[var(--ok-danger)]"
            :disabled="isLoading || isRemoving"
            @click="remove"
          >
            <Trash2 class="size-3.5" aria-hidden="true" />
            {{ t('common.delete') }}
          </Button>
        </template>

        <Button variant="quiet" size="sm" :disabled="isLoading || status?.downloading || isRemoving" @click="load()">
          <RefreshCw class="size-3.5" :class="isLoading ? 'animate-spin' : ''" aria-hidden="true" />
          {{ t('settings.anki.ffmpegRedetectButton') }}
        </Button>
      </div>
    </header>

    <div class="space-y-2.5 px-5 pt-2.5 pb-4">
      <p class="text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
        {{ descriptionText }}
      </p>

      <div v-if="status?.downloading" class="pt-0.5">
        <div class="h-1 w-full max-w-[320px] overflow-hidden rounded-full bg-[var(--ok-surface-3)]">
          <div
            class="h-full rounded-full bg-[var(--ok-brand)] transition-[width] duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]"
            :style="{ width: `${progressWidth}%` }"
          />
        </div>
        <p class="mt-1 text-xs text-[var(--ok-text-muted)] tabular-nums">{{ progressText }}</p>
      </div>

      <p v-if="displayError" class="text-xs text-[var(--ok-danger)]" role="alert">
        {{ displayError }}
      </p>

      <p
        v-if="status?.managedInstalled && status.managedPath"
        class="select-text font-mono text-[11px] leading-relaxed break-all text-[var(--ok-text-muted)]"
      >
        {{ t('settings.anki.ffmpegManagedPathLabel', { path: status.managedPath }) }}
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Download, LoaderCircle, RefreshCw, Trash2 } from '@lucide/vue';

import { useFfmpegStatus } from '../../composables/useFfmpegStatus.js';
import { formatByteSize } from '../../utils/displayLabels.js';
import { Button } from '../ui/button';

const { t } = useI18n();
const { status, isLoading, isRemoving, error, load, download, remove } = useFfmpegStatus();

const badgeLabel = computed(() => {
  if (!status.value || (isLoading.value && !status.value.available)) {
    return t('settings.anki.ffmpegStatusChecking');
  }
  if (status.value.downloading) {
    return t('settings.anki.ffmpegDownloadingButton');
  }
  switch (status.value.source) {
    case 'system':
      return t('settings.anki.ffmpegStatusSystem');
    case 'managed':
      return t('settings.anki.ffmpegStatusManaged');
    default:
      return t('settings.anki.ffmpegStatusMissing');
  }
});

const badgeClass = computed(() => {
  if (!status.value) {
    return 'border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[var(--ok-text-secondary)]';
  }
  if (status.value.downloading) {
    return 'border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[var(--ok-text-secondary)]';
  }
  if (status.value.available) {
    return 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]';
  }
  return 'border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[var(--ok-text-muted)]';
});

const dotClass = computed(() => {
  if (!status.value || status.value.downloading) {
    return 'animate-pulse bg-[var(--ok-text-muted)]';
  }
  if (status.value.available) {
    return 'bg-[var(--ok-brand-text)]';
  }
  return 'bg-[var(--ok-text-disabled)]';
});

const descriptionText = computed(() => {
  if (!status.value) {
    return t('settings.anki.ffmpegStatusChecking');
  }
  const version = status.value.version || '—';
  if (status.value.source === 'system') {
    return t('settings.anki.ffmpegDescSystem', { version });
  }
  if (status.value.source === 'managed') {
    return t('settings.anki.ffmpegDescManaged', { version });
  }
  if (!status.value.downloadSupported) {
    return t('settings.anki.ffmpegDescUnsupported');
  }
  return t('settings.anki.ffmpegDescMissing');
});

const progressWidth = computed(() => {
  const current = status.value;
  if (current && current.totalBytes > 0 && current.progressPercent !== null && current.progressPercent >= 0) {
    return current.progressPercent;
  }
  return 30;
});

const progressText = computed(() => {
  const current = status.value;
  if (!current) {
    return t('dictionary.tokenizer.progressConnecting');
  }
  if (current.totalBytes > 0) {
    const percent =
      current.progressPercent !== null && current.progressPercent >= 0 ? `${current.progressPercent}%` : '…';
    return t('dictionary.tokenizer.progressWithTotal', {
      percent,
      received: formatByteSize(current.receivedBytes),
      total: formatByteSize(current.totalBytes)
    });
  }
  return current.receivedBytes > 0
    ? t('dictionary.tokenizer.progressReceivedOnly', { received: formatByteSize(current.receivedBytes) })
    : t('dictionary.tokenizer.progressConnecting');
});

const displayError = computed(() => error.value || status.value?.error || '');
</script>
