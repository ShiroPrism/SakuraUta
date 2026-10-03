<template>
  <div class="flex h-full flex-col p-4">
    <div class="mx-auto flex min-h-0 w-full max-w-[1080px] flex-1 flex-col gap-4">
      <!-- 输入卡片：链接 / ID + 导入模式 → 预览 -->
      <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-5">
        <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">从歌单导入</h3>
        <p class="mt-1 text-xs text-[var(--ok-text-muted)]">
          粘贴歌单链接或 ID，先预览曲目，再选择导入方式。导入完成后可到「歌单」查看曲目与歌词状态。
        </p>

        <!-- 导入模式（ADR-0042）：默认「仅保存在线」 -->
        <fieldset class="mt-3 flex flex-col gap-2" :disabled="isRunning || hasStarted">
          <label
            class="flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 transition-colors"
            :class="
              mode === 'online'
                ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]'
                : 'border-[var(--ok-border)] hover:border-[var(--ok-border-strong)]'
            "
          >
            <input
              type="radio"
              name="import-mode"
              value="online"
              class="mt-0.5 accent-[var(--ok-brand)]"
              :checked="mode === 'online'"
              @change="emit('update:mode', 'online')"
            />
            <span class="min-w-0">
              <span class="block text-sm text-[var(--ok-text-primary)]">仅保存在线歌单</span>
              <span class="block text-xs text-[var(--ok-text-muted)]">
                保存歌曲与歌词，歌词进入本地搜索，点击即可在线播放；不下载音频。
              </span>
            </span>
          </label>
          <label
            class="flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 transition-colors"
            :class="
              mode === 'landing'
                ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]'
                : 'border-[var(--ok-border)] hover:border-[var(--ok-border-strong)]'
            "
          >
            <input
              type="radio"
              name="import-mode"
              value="landing"
              class="mt-0.5 accent-[var(--ok-brand)]"
              :checked="mode === 'landing'"
              @change="emit('update:mode', 'landing')"
            />
            <span class="min-w-0">
              <span class="block text-sm text-[var(--ok-text-primary)]">下载全部到本地</span>
              <span class="block text-xs text-[var(--ok-text-muted)]">
                下载音频并加入本地音乐库（音频 + 歌词成对落盘，随后自动增量索引）。
              </span>
            </span>
          </label>
        </fieldset>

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
              · {{ mode === 'online' ? '仅保存在线' : '下载全部到本地' }}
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

      <!-- 进度 / 结果卡片：landing 与 online 两套呈现（ADR-0042） -->
      <section
        v-if="landingProgress || onlineProgress"
        class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-5"
      >
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">{{ statusTitle }}</h3>
          <span class="text-xs tabular-nums text-[var(--ok-text-muted)]">
            {{ activeProgress?.completed ?? 0 }} / {{ activeProgress?.total ?? 0 }}
          </span>
        </div>

        <p
          v-if="isRunning && activeProgress?.currentTitle"
          class="mt-1 truncate text-xs text-[var(--ok-text-secondary)]"
        >
          正在处理：{{ activeProgress.currentTitle }}
        </p>

        <!-- landing：成功 / 跳过 / 失败 -->
        <div v-if="landingProgress" class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
          <span class="text-[var(--ok-text-secondary)]">成功 {{ landingProgress.succeeded }}</span>
          <span class="text-[var(--ok-text-secondary)]">跳过 {{ landingProgress.skipped }}</span>
          <span :class="landingProgress.failed > 0 ? 'text-[var(--ok-danger)]' : 'text-[var(--ok-text-secondary)]'">
            失败 {{ landingProgress.failed }}
          </span>
        </div>

        <!-- online：歌词已收 / 无歌词 / 取源失败（缺歌词不伪装成完整在线歌曲） -->
        <div v-else-if="onlineProgress" class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
          <span class="text-[var(--ok-brand-text)]">歌词已收 {{ onlineProgress.lyricOk }}</span>
          <span
            :class="onlineProgress.lyricMissing > 0 ? 'text-[var(--ok-danger)]' : 'text-[var(--ok-text-secondary)]'"
          >
            无歌词 {{ onlineProgress.lyricMissing }}
          </span>
          <span
            :class="onlineProgress.sourceFailed > 0 ? 'text-[var(--ok-danger)]' : 'text-[var(--ok-text-secondary)]'"
          >
            取源失败 {{ onlineProgress.sourceFailed }}
          </span>
        </div>

        <p v-if="activeProgress?.error" class="mt-2 text-xs text-[var(--ok-danger)]">{{ activeProgress.error }}</p>

        <!-- 在线模式：逐曲结果（标题 + 歌词状态 + 显式原因） -->
        <div
          v-if="onlineProgress && onlineProgress.results.length > 0"
          class="ok-scroll mt-3 max-h-[360px] divide-y divide-[var(--ok-divider)] overflow-y-auto"
        >
          <div
            v-for="(result, index) in onlineProgress.results"
            :key="`${result.track.platform}:${result.track.id}:${index}`"
            class="flex items-start gap-3 py-2"
          >
            <component
              :is="onlineOutcomeIcon(result)"
              class="mt-0.5 size-3.5 shrink-0"
              :class="onlineOutcomeColor(result)"
              aria-hidden="true"
            />
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm text-[var(--ok-text-primary)]">{{ result.track.title }}</p>
              <p class="truncate text-xs text-[var(--ok-text-muted)]">
                {{ result.track.artists.join('、') || '未知艺人' }}
                <span v-if="result.source && result.source.resolvedFrom !== result.track.platform">
                  · 换源自 {{ platformLabel(result.source.resolvedFrom) }}
                </span>
              </p>
              <p v-if="result.reason" class="mt-0.5 text-xs text-[var(--ok-text-muted)]">{{ result.reason }}</p>
            </div>
            <span class="shrink-0 text-xs" :class="onlineOutcomeColor(result)">{{ onlineOutcomeLabel(result) }}</span>
          </div>
        </div>

        <!-- 落盘模式：逐曲结果（沿用 0.40.0 形状） -->
        <div
          v-if="landingProgress && landingProgress.results.length > 0"
          class="ok-scroll mt-3 max-h-[360px] divide-y divide-[var(--ok-divider)] overflow-y-auto"
        >
          <div
            v-for="(result, index) in landingProgress.results"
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

        <div v-if="isTerminal" class="mt-4 flex justify-end gap-2">
          <Button
            v-if="onlineProgress && onlineProgress.state === 'done'"
            variant="secondary"
            @click="emit('viewPlaylists')"
          >
            <ListMusic />
            查看歌单
          </Button>
          <Button variant="secondary" @click="emit('reset')">开始新的导入</Button>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { CircleAlert, CircleCheck, CircleMinus, Download, ListMusic, LoaderCircle, Search, X } from '@lucide/vue';
import { Button } from '../components/ui/button';
import {
  PLATFORM_LABELS,
  type ImportMode,
  type ImportPlatformId,
  type ImportPreview,
  type ImportTrackOutcome,
  type OnlineImportProgress,
  type OnlineTrackResult
} from '../composables/useImport.js';

/**
 * ImportProgress 在联合里以 `landingProgress` 单独进来（`ImportStatusResponse` 已分流），
 * 这里直接引用它的土地形状别名，避免把联合类型再拆一次。
 */
type LandingProgress = import('../composables/useImport.js').ImportProgress;

interface Props {
  url: string;
  mode: ImportMode;
  preview: ImportPreview | null;
  /** 最近一次运行的状态（landing / online 已在 useImport 侧分流成两个 computed）。 */
  statusMode: ImportMode;
  landingProgress: LandingProgress | null;
  onlineProgress: OnlineImportProgress | null;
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
  'update:mode': [value: ImportMode];
  preview: [];
  start: [];
  cancel: [];
  reset: [];
  viewPlaylists: [];
}>();

const activeProgress = computed(() => props.landingProgress ?? props.onlineProgress);

const isTerminal = computed(() => {
  const state = activeProgress.value?.state;
  return state === 'done' || state === 'cancelled' || state === 'failed';
});

const statusTitle = computed(() => {
  switch (activeProgress.value?.state) {
    case 'running':
      return props.statusMode === 'online' ? '正在导入（仅保存在线）' : '正在导入（下载到本地）';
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

/** 在线逐曲结果的状态图标/颜色/文案：歌词已收 = 成功；无歌词 = 警告但仍进目录。 */
const onlineOutcomeIcon = (result: OnlineTrackResult) => (result.lyricState === 'ok' ? CircleCheck : CircleAlert);

const onlineOutcomeColor = (result: OnlineTrackResult): string => {
  if (result.lyricState === 'ok') {
    return 'text-[var(--ok-text-secondary)]';
  }
  return 'text-[var(--ok-danger)]';
};

const onlineOutcomeLabel = (result: OnlineTrackResult): string => {
  if (result.lyricState === 'ok') {
    return '歌词已收';
  }
  return result.lyricState === 'untimed' ? '无时间轴' : '无歌词';
};
</script>
