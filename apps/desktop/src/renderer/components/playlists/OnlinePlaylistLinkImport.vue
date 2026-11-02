<template>
  <section class="min-w-0 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-3.5">
    <div class="mb-2.5">
      <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">从网易云歌单链接导入</h3>
      <p class="mt-0.5 text-xs leading-5 text-[var(--ok-text-muted)]">
        只保存在线歌单与歌词，不下载音频。需要本地文件时，可在歌单详情中下载。
      </p>
    </div>

    <label for="online-playlist-url" class="text-xs font-medium text-[var(--ok-text-secondary)]">
      网易云歌单链接或 ID
    </label>
    <div class="mt-1.5 flex min-w-0 gap-2">
      <div class="relative min-w-0 flex-1">
        <input
          id="online-playlist-url"
          :value="url"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="粘贴网易云歌单链接或歌单 ID"
          class="h-9 w-full min-w-0 rounded-[8px] border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] py-1 pr-10 pl-3 text-sm text-[var(--ok-text-primary)] outline-hidden placeholder:text-[var(--ok-text-disabled)] focus-visible:ring-2 focus-visible:ring-ring disabled:text-[var(--ok-text-disabled)]"
          :disabled="isRunning"
          @input="$emit('update:url', ($event.target as HTMLInputElement).value)"
          @keydown.enter.prevent="onSubmit"
        />
        <ClearInputButton v-if="url" label="清空歌单链接" :disabled="isRunning" @clear="$emit('update:url', '')" />
      </div>
      <Button :disabled="!canSubmit" @click="onSubmit">
        <LoaderCircle v-if="isLoadingPreview || isStarting" class="animate-spin" />
        <Plus v-else />
        {{ isLoadingPreview || isStarting ? '正在导入…' : requestStarted ? '已开始导入' : '导入' }}
      </Button>
    </div>

    <p v-if="error" class="mt-2 text-xs text-[var(--ok-danger)]" role="alert">{{ error }}</p>
    <p v-else-if="progress?.error" class="mt-2 text-xs text-[var(--ok-danger)]" role="alert">
      {{ progress.error }}
    </p>

    <div
      v-if="rows.length > 0"
      class="mt-3 min-w-0 overflow-hidden rounded-[8px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)]"
    >
      <div class="flex items-center justify-between gap-3 border-b border-[var(--ok-divider)] px-3 py-2">
        <div class="min-w-0">
          <p class="truncate text-sm font-medium text-[var(--ok-text-primary)]">
            {{ preview?.name ?? '在线歌单' }}
          </p>
          <p class="text-xs tabular-nums text-[var(--ok-text-muted)]">
            {{ preview ? `${preview.trackCount} 首` : `${rows.length} 首` }}
            · 仅保存在线
          </p>
        </div>
        <span v-if="running && progress" class="shrink-0 text-xs tabular-nums text-[var(--ok-text-muted)]">
          {{ progress.completed }} / {{ progress.total }}
        </span>
      </div>

      <div class="ok-scroll max-h-[240px] overflow-y-auto">
        <div
          v-for="row in rows"
          :key="row.key"
          class="flex items-center gap-3 border-b border-[var(--ok-divider)] px-3 py-2 last:border-b-0"
        >
          <span class="w-6 shrink-0 text-right text-xs tabular-nums text-[var(--ok-text-muted)]">
            {{ row.index + 1 }}
          </span>
          <component
            :is="toneIcon(row.status.tone)"
            class="size-3.5 shrink-0"
            :class="toneClass(row.status.tone)"
            aria-hidden="true"
          />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm text-[var(--ok-text-primary)]">{{ row.title }}</p>
            <p class="truncate text-xs text-[var(--ok-text-muted)]">{{ row.artistsLabel }}</p>
          </div>
          <span class="shrink-0 text-xs" :class="toneClass(row.status.tone)">{{ row.status.label }}</span>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CircleAlert, CircleCheck, CircleMinus, LoaderCircle, Plus } from '@lucide/vue';
import { Button } from '../ui/button';
import { ClearInputButton } from '../ui/input';
import { buildImportRows, type RowTone } from '../../composables/importRows.js';
import type { ImportPreview, OnlineImportProgress } from '../../composables/useImport.js';

interface Props {
  url: string;
  preview: ImportPreview | null;
  progress: OnlineImportProgress | null;
  error: string;
  isLoadingPreview: boolean;
  isStarting: boolean;
  isRunning: boolean;
  requestStarted: boolean;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  'update:url': [value: string];
  submit: [];
}>();

const rows = computed(() =>
  buildImportRows({
    previewTracks: props.preview?.tracks ?? [],
    onlineResults: props.progress?.results ?? [],
    landingResults: []
  })
);
const running = computed(() => props.progress?.state === 'running');
const canSubmit = computed(
  () =>
    props.url.trim().length > 0 &&
    !props.isLoadingPreview &&
    !props.isStarting &&
    !props.isRunning &&
    !props.requestStarted
);

const onSubmit = (): void => {
  if (canSubmit.value && !props.requestStarted) {
    emit('submit');
  }
};

const toneIcon = (tone: RowTone) => (tone === 'muted' ? CircleMinus : tone === 'fail' ? CircleAlert : CircleCheck);

const toneClass = (tone: RowTone): string => {
  if (tone === 'fail') return 'text-[var(--ok-danger)]';
  if (tone === 'brand') return 'text-[var(--ok-brand-text)]';
  if (tone === 'muted') return 'text-[var(--ok-text-muted)]';
  return 'text-[var(--ok-text-secondary)]';
};
</script>
