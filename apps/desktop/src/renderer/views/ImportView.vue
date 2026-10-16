<template>
  <div class="flex h-full flex-col p-4">
    <div class="mx-auto flex min-h-0 w-full max-w-[1080px] flex-1 flex-col gap-4">
      <!-- 网易云账号（ADR-0045）：登录 / 扫码 / 我的歌单导入与同步。
           导入 / 同步触发的进度复用下方歌单卡片的同一状态源（emit 通知父级拉起轮询）。 -->
      <NeteaseAccountPanel @import-started="emit('accountImportStarted')" />

      <!-- 输入卡片：导入方式 + 歌单链接 → 预览 -->
      <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-4">
        <fieldset class="flex flex-col gap-2 sm:flex-row" :disabled="isRunning || hasStarted">
          <legend class="sr-only">导入方式</legend>
          <label
            v-for="option in MODE_OPTIONS"
            :key="option.value"
            class="flex flex-1 cursor-pointer items-start gap-2 rounded-[8px] border px-3 py-2 transition-colors"
            :class="
              mode === option.value
                ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]'
                : 'border-[var(--ok-border)] hover:border-[var(--ok-border-strong)]'
            "
          >
            <input
              type="radio"
              name="import-mode"
              :value="option.value"
              class="mt-0.5 accent-[var(--ok-brand)]"
              :checked="mode === option.value"
              @change="emit('update:mode', option.value)"
            />
            <span class="min-w-0">
              <span class="block text-sm text-[var(--ok-text-primary)]">{{ option.label }}</span>
              <span class="block text-xs text-[var(--ok-text-muted)]">{{ option.hint }}</span>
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
            class="h-9 min-w-0 flex-1 rounded-[8px] border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 text-sm text-[var(--ok-text-primary)] outline-hidden placeholder:text-[var(--ok-text-disabled)] focus-visible:ring-2 focus-visible:ring-ring disabled:text-[var(--ok-text-disabled)]"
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

      <!-- 歌单卡片：预览、进度与逐曲结果**同处一张卡片、一个列表**。
           此前是「预览列表」+「进度卡片」+「逐曲结果列表」三份近似实现上下堆叠，
           导入中同一份歌单会连续出现两次；现按「预览与结果是同一批曲目」合并为一份，
           行随导入进度就地改写状态（ADR-0043 决策 5）。行的形状见 `importRows.ts`。 -->
      <section
        v-if="preview || rows.length > 0 || activeProgress"
        class="flex min-h-0 flex-1 flex-col rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]"
      >
        <div class="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--ok-divider)] px-4 py-3">
          <div class="min-w-0">
            <h3 class="truncate text-sm font-semibold text-[var(--ok-text-primary)]">
              {{ preview?.name ?? activeProgress?.playlist?.name ?? '导入结果' }}
            </h3>
            <p class="mt-0.5 text-xs tabular-nums text-[var(--ok-text-muted)]">
              <template v-if="preview">
                {{ platformLabel(preview.platform) }} · 共 {{ preview.trackCount }} 首 ·
                {{ statusMode === 'online' ? '仅保存在线' : '下载全部到本地' }}
              </template>
              <template v-else-if="activeProgress">
                {{ activeProgress.completed }} / {{ activeProgress.total }} 首
              </template>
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

        <!-- 进度区：只在已产生任务状态后出现（纯预览阶段不占位）。
             三个数字此前恒为 0（根因：worker 只在终态摘要带计数），ADR-0043 已改为随进度上报。 -->
        <div v-if="activeProgress" class="border-b border-[var(--ok-divider)] px-4 py-3">
          <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p class="text-xs font-medium text-[var(--ok-text-secondary)]">{{ statusTitle }}</p>
            <p class="text-xs tabular-nums text-[var(--ok-text-muted)]">
              {{ activeProgress.completed }} / {{ activeProgress.total }}
            </p>
          </div>

          <!-- 确定性进度条：宽度由轮询回来的数值驱动，**不做宽度过渡** ——
               DESIGN.md §6 例外 1 只登记了三处**带过渡**的进度元素，本条不属其列。 -->
          <div
            class="mt-2 h-[3px] overflow-hidden rounded-full bg-[var(--ok-border)]"
            role="progressbar"
            :aria-valuenow="activeProgress.completed"
            :aria-valuemin="0"
            :aria-valuemax="activeProgress.total"
          >
            <div class="h-full rounded-full bg-[var(--ok-brand)]" :style="{ width: `${percent}%` }" />
          </div>

          <!-- 落盘模式：成功 / 跳过 / 失败 -->
          <div v-if="landingProgress" class="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
            <span class="text-[var(--ok-text-secondary)]">成功 {{ landingProgress.succeeded }}</span>
            <span class="text-[var(--ok-text-muted)]">跳过 {{ landingProgress.skipped }}</span>
            <span :class="landingProgress.failed > 0 ? 'text-[var(--ok-danger)]' : 'text-[var(--ok-text-muted)]'">
              失败 {{ landingProgress.failed }}
            </span>
          </div>

          <!-- 在线模式：歌词已收 / 无歌词 / 取源失败。
               「无歌词」用中性色而非红：缺歌词的曲目仍进目录、可播放，是内容事实而非错误；
               只有「取源失败」是真故障，才用 --ok-danger。 -->
          <div
            v-else-if="onlineProgress"
            class="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums"
          >
            <span class="text-[var(--ok-brand-text)]">歌词已收 {{ onlineProgress.lyricOk }}</span>
            <span class="text-[var(--ok-text-muted)]">无歌词 {{ onlineProgress.lyricMissing }}</span>
            <span :class="onlineProgress.sourceFailed > 0 ? 'text-[var(--ok-danger)]' : 'text-[var(--ok-text-muted)]'">
              取源失败 {{ onlineProgress.sourceFailed }}
            </span>
            <button
              v-if="onlineProgress.sourceFailed > 0"
              type="button"
              class="text-[var(--ok-text-muted)] underline underline-offset-2 hover:text-[var(--ok-text-primary)]"
              :aria-expanded="showSourceFailureBreakdown"
              @click="showSourceFailureBreakdown = !showSourceFailureBreakdown"
            >
              {{ showSourceFailureBreakdown ? '收起原因' : '查看原因' }}
            </button>
          </div>

          <!-- 取源失败按成因分类（ADR-0043 决策 5）：合并成单一计数会让「接口腐烂」
               伪装成「用户没版权」—— tencent / kuwo 两个故障长期不可见正源于此。 -->
          <dl
            v-if="onlineProgress && showSourceFailureBreakdown"
            class="mt-2 space-y-1 rounded-[8px] bg-[var(--ok-surface-2)] p-2 text-xs"
          >
            <div v-for="item in SOURCE_FAILURE_ROWS" :key="item.key" class="flex items-baseline justify-between gap-3">
              <dt class="text-[var(--ok-text-muted)]">{{ item.label }}</dt>
              <dd class="tabular-nums text-[var(--ok-text-secondary)]">
                {{ onlineProgress.sourceFailedByReason[item.key] }}
                <span class="ml-1 text-[var(--ok-text-muted)]">· {{ item.hint }}</span>
              </dd>
            </div>
          </dl>

          <p v-if="activeProgress.error" class="mt-2 text-xs text-[var(--ok-danger)]">{{ activeProgress.error }}</p>
          <p
            v-else-if="isRunning && activeProgress.currentTitle"
            class="mt-2 truncate text-xs text-[var(--ok-text-muted)]"
          >
            正在处理：{{ activeProgress.currentTitle }}
          </p>
        </div>

        <!-- 唯一的曲目列表：预览期显示「待导入 / 平台标 VIP」，导入后就地改写为逐曲结果。
             行高固定，故用与 `SongListPanel` 同族的定高虚拟滚动（长歌单也不卡）。 -->
        <div
          v-if="rows.length > 0"
          ref="scrollEl"
          class="ok-scroll min-h-0 flex-1 overflow-y-auto"
          @scroll.passive="onScroll"
        >
          <div :style="{ height: `${rows.length * ROW_HEIGHT}px` }" class="relative">
            <div class="absolute inset-x-0 top-0 px-4" :style="{ transform: `translateY(${virtualOffset}px)` }">
              <div
                v-for="row in visibleRows"
                :key="row.key"
                class="flex items-center gap-3 border-b border-[var(--ok-divider)]"
                :style="{ height: `${ROW_HEIGHT}px` }"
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
        </div>

        <div v-if="isTerminal" class="flex justify-end gap-2 border-t border-[var(--ok-divider)] px-4 py-3">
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
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { CircleAlert, CircleCheck, CircleMinus, Download, ListMusic, LoaderCircle, Search, X } from '@lucide/vue';
import { Button } from '../components/ui/button';
import NeteaseAccountPanel from '../components/NeteaseAccountPanel.vue';
import { SOURCE_FAILURE_ROWS, buildImportRows, platformLabelOf, type RowTone } from '../composables/importRows.js';
import type { ImportMode, ImportPlatformId, ImportPreview, OnlineImportProgress } from '../composables/useImport.js';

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
  /** 账号面板发起了导入 / 同步：父级（useImport）据此开始拉 /api/import/status 进度。 */
  accountImportStarted: [];
}>();

const MODE_OPTIONS: Array<{ value: ImportMode; label: string; hint: string }> = [
  {
    value: 'online',
    label: '仅保存在线歌单',
    hint: '保存歌曲与歌词，歌词进入本地搜索，点击即可在线播放；不下载音频。'
  },
  { value: 'landing', label: '下载全部到本地', hint: '下载音频并加入本地音乐库（音频 + 歌词成对落盘）。' }
];

const activeProgress = computed(() => props.landingProgress ?? props.onlineProgress);

const rows = computed(() =>
  buildImportRows({
    previewTracks: props.preview?.tracks ?? [],
    onlineResults: props.onlineProgress?.results ?? [],
    landingResults: props.landingProgress?.results ?? []
  })
);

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

const percent = computed(() => {
  const progress = activeProgress.value;
  if (!progress || progress.total <= 0) {
    return 0;
  }
  return Math.min(100, Math.round((progress.completed / progress.total) * 100));
});

/** 取源失败原因明细默认收起：多数情况下总数为 0，不该占首屏。 */
const showSourceFailureBreakdown = ref(false);

const toneIcon = (tone: RowTone) => (tone === 'muted' ? CircleMinus : tone === 'fail' ? CircleAlert : CircleCheck);

const toneClass = (tone: RowTone): string => {
  if (tone === 'fail') return 'text-[var(--ok-danger)]';
  if (tone === 'brand') return 'text-[var(--ok-brand-text)]';
  if (tone === 'muted') return 'text-[var(--ok-text-muted)]';
  return 'text-[var(--ok-text-secondary)]';
};

// ── 定高虚拟滚动（与 `SongListPanel` 的 ROW_HEIGHT 同族做法） ──────────────
const ROW_HEIGHT = 52;
const OVERSCAN = 8;
const scrollEl = ref<HTMLElement | null>(null);
const scrollTop = ref(0);
const viewportHeight = ref(0);
let resizeObserver: ResizeObserver | null = null;

const onScroll = (): void => {
  scrollTop.value = scrollEl.value?.scrollTop ?? 0;
};

const virtualRange = computed(() => {
  const start = Math.max(0, Math.floor(scrollTop.value / ROW_HEIGHT) - OVERSCAN);
  const visible = Math.ceil(viewportHeight.value / ROW_HEIGHT) + OVERSCAN * 2;
  return { start, end: Math.min(rows.value.length, start + visible) };
});

const virtualOffset = computed(() => virtualRange.value.start * ROW_HEIGHT);
const visibleRows = computed(() => rows.value.slice(virtualRange.value.start, virtualRange.value.end));

onMounted(() => {
  if (!scrollEl.value) {
    return;
  }
  viewportHeight.value = scrollEl.value.clientHeight;
  resizeObserver = new ResizeObserver((entries) => {
    viewportHeight.value = entries[0]?.contentRect.height ?? 0;
  });
  resizeObserver.observe(scrollEl.value);
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});

const platformLabel = (platform: ImportPlatformId): string => platformLabelOf(platform);
</script>
