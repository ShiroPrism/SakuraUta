<template>
  <div class="flex h-full flex-col p-4">
    <div class="mx-auto flex min-h-0 w-full max-w-[1080px] flex-1 flex-col gap-4">
      <!-- 输入卡片：链接 / ID → 预览 -->
      <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-5">
        <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">从歌单导入</h3>
        <p class="mt-1 text-xs text-[var(--ok-text-muted)]">
          粘贴歌单链接或 ID，先预览曲目，再开始导入。导入完成后会自动增量索引，可直接在「歌曲」里播放。
        </p>

        <div class="mt-3 flex items-center gap-2">
          <input
            :value="url"
            type="text"
            spellcheck="false"
            autocomplete="off"
            placeholder="粘贴歌单链接或 ID"
            aria-label="歌单链接或 ID"
            class="h-9 min-w-0 flex-1 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 text-sm text-[var(--ok-text-primary)] outline-hidden placeholder:text-[var(--ok-text-disabled)] focus-visible:ring-2 focus-visible:ring-ring disabled:text-[var(--ok-text-disabled)]"
            :disabled="isRunning"
            @input="emit('update:url', ($event.target as HTMLInputElement).value)"
            @keydown.enter.prevent="emit('preview')"
          />
          <Button variant="secondary" :disabled="!canPreview" @click="emit('preview')">
            <LoaderCircle v-if="isLoadingPreview" class="animate-spin" />
            <Search v-else />
            {{ isLoadingPreview ? '拉取中…' : '预览' }}
          </Button>
        </div>

        <p v-if="error" class="mt-2 text-xs text-[var(--ok-danger)]">{{ error }}</p>
      </section>

      <!-- 预览卡片：歌单名 / 平台 / 曲目数 / 不可取源标记 -->
      <section
        v-if="preview"
        class="flex min-h-0 flex-col rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]"
      >
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ok-divider)] px-5 py-3">
          <div class="min-w-0">
            <h3 class="truncate text-sm font-semibold text-[var(--ok-text-primary)]">{{ preview.name }}</h3>
            <p class="mt-0.5 text-xs tabular-nums text-[var(--ok-text-muted)]">
              {{ platformLabel(preview.platform) }} · 共 {{ preview.trackCount }} 首
              <span v-if="preview.unplayableCount > 0"> · {{ preview.unplayableCount }} 首不可取源</span>
            </p>
          </div>

          <div class="flex shrink-0 items-center gap-2">
            <Button v-if="isRunning" variant="secondary" @click="emit('cancel')">
              <X />
              取消
            </Button>
            <!-- 本视图唯一品牌 CTA -->
            <Button v-else-if="!hasStarted" :disabled="!canStart" @click="emit('start')">
              <LoaderCircle v-if="isStarting" class="animate-spin" />
              <Download v-else />
              {{ isStarting ? '启动中…' : '开始导入' }}
            </Button>
          </div>
        </div>

        <div class="ok-scroll min-h-0 max-h-[360px] divide-y divide-[var(--ok-divider)] overflow-y-auto px-5">
          <div
            v-for="track in preview.tracks"
            :key="`${track.platform}:${track.id}`"
            class="flex items-center gap-3 py-2"
          >
            <div class="min-w-0 flex-1">
              <p
                class="truncate text-sm"
                :class="track.playable ? 'text-[var(--ok-text-primary)]' : 'text-[var(--ok-text-disabled)]'"
              >
                {{ track.title }}
              </p>
              <p class="truncate text-xs text-[var(--ok-text-muted)]">{{ track.artists.join('、') || '未知艺人' }}</p>
            </div>
            <span
              v-if="!track.playable"
              class="shrink-0 rounded-md border border-[var(--ok-border)] px-1.5 py-0.5 text-[11px] text-[var(--ok-text-muted)]"
            >
              不可取源
            </span>
          </div>
        </div>
      </section>

      <!-- 进度 / 结果卡片 -->
      <section v-if="progress" class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">{{ statusTitle }}</h3>
          <span class="text-xs tabular-nums text-[var(--ok-text-muted)]">
            {{ progress.completed }} / {{ progress.total }}
          </span>
        </div>

        <p v-if="isRunning && progress.currentTitle" class="mt-1 truncate text-xs text-[var(--ok-text-secondary)]">
          正在处理：{{ progress.currentTitle }}
        </p>

        <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
          <span class="text-[var(--ok-text-secondary)]">成功 {{ progress.succeeded }}</span>
          <span class="text-[var(--ok-text-secondary)]">跳过 {{ progress.skipped }}</span>
          <span :class="progress.failed > 0 ? 'text-[var(--ok-danger)]' : 'text-[var(--ok-text-secondary)]'">
            失败 {{ progress.failed }}
          </span>
        </div>

        <p v-if="progress.error" class="mt-2 text-xs text-[var(--ok-danger)]">{{ progress.error }}</p>

        <div
          v-if="progress.results.length > 0"
          class="ok-scroll mt-3 max-h-[360px] divide-y divide-[var(--ok-divider)] overflow-y-auto"
        >
          <div
            v-for="(result, index) in progress.results"
            :key="`${result.track.platform}:${result.track.id}:${index}`"
            class="flex items-start gap-3 py-2"
          >
            <component
              :is="outcomeIcon(result.outcome)"
              class="mt-0.5 size-3.5 shrink-0"
              :class="outcomeColor(result.outcome)"
              aria-hidden="true"
            />
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm text-[var(--ok-text-primary)]">{{ result.track.title }}</p>
              <p class="truncate text-xs text-[var(--ok-text-muted)]">
                {{ result.track.artists.join('、') || '未知艺人' }}
                <span v-if="result.resolvedFrom"> · 换源自 {{ platformLabel(result.resolvedFrom) }}</span>
              </p>
              <p v-if="result.outcome === 'failed' && result.reason" class="mt-0.5 text-xs text-[var(--ok-danger)]">
                {{ result.reason }}
              </p>
            </div>
            <span class="shrink-0 text-xs" :class="outcomeColor(result.outcome)">{{
              outcomeLabel(result.outcome)
            }}</span>
          </div>
        </div>

        <div v-if="isTerminal" class="mt-4 flex justify-end">
          <Button variant="secondary" @click="emit('reset')">开始新的导入</Button>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CircleAlert, CircleCheck, CircleMinus, Download, LoaderCircle, Search, X } from '@lucide/vue';
import { Button } from '../components/ui/button';
import {
  PLATFORM_LABELS,
  type ImportPlatformId,
  type ImportPreview,
  type ImportProgress,
  type ImportTrackOutcome
} from '../composables/useImport.js';

interface Props {
  url: string;
  preview: ImportPreview | null;
  progress: ImportProgress | null;
  error: string;
  isLoadingPreview: boolean;
  isStarting: boolean;
  isRunning: boolean;
  hasStarted: boolean;
  canPreview: boolean;
  canStart: boolean;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  'update:url': [value: string];
  preview: [];
  start: [];
  cancel: [];
  reset: [];
}>();

const isTerminal = computed(() => {
  const state = props.progress?.state;
  return state === 'done' || state === 'cancelled' || state === 'failed';
});

const statusTitle = computed(() => {
  switch (props.progress?.state) {
    case 'running':
      return '正在导入';
    case 'done':
      return '导入完成';
    case 'cancelled':
      return '已取消';
    case 'failed':
      return '导入失败';
    default:
      return '导入进度';
  }
});

const platformLabel = (platform: ImportPlatformId): string => PLATFORM_LABELS[platform];

const outcomeIcon = (outcome: ImportTrackOutcome) => {
  if (outcome === 'imported') {
    return CircleCheck;
  }
  return outcome === 'skipped' ? CircleMinus : CircleAlert;
};

const outcomeColor = (outcome: ImportTrackOutcome): string => {
  if (outcome === 'failed') {
    return 'text-[var(--ok-danger)]';
  }
  return outcome === 'skipped' ? 'text-[var(--ok-text-muted)]' : 'text-[var(--ok-text-secondary)]';
};

const outcomeLabel = (outcome: ImportTrackOutcome): string => {
  if (outcome === 'imported') {
    return '已导入';
  }
  return outcome === 'skipped' ? '已跳过' : '失败';
};
</script>
