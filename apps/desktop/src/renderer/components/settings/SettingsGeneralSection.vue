<template>
  <SettingsSectionFrame title="通用" description="调整界面、搜索历史与三路媒体源音量补偿。">
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">界面与搜索</h3>
      </header>

      <div class="divide-y divide-[var(--ok-divider)] px-5 pt-1 pb-4">
        <div class="flex items-center justify-between gap-6 py-3">
          <p class="min-w-0 text-[14px] text-[var(--ok-text-primary)]">界面主题</p>
          <div
            class="inline-flex shrink-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] p-0.5"
            role="group"
            aria-label="界面主题"
          >
            <button
              type="button"
              class="h-8 cursor-pointer rounded-[6px] px-3.5 text-[14px] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)]"
              :class="
                themeMode === 'dark'
                  ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
                  : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
              "
              :aria-pressed="themeMode === 'dark'"
              @click="onUpdateThemeMode('dark')"
            >
              暗色
            </button>
            <button
              type="button"
              class="h-8 cursor-pointer rounded-[6px] px-3.5 text-[14px] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)]"
              :class="
                themeMode === 'light'
                  ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
                  : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
              "
              :aria-pressed="themeMode === 'light'"
              @click="onUpdateThemeMode('light')"
            >
              亮色
            </button>
          </div>
        </div>

        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[14px] text-[var(--ok-text-primary)]">搜索历史上限</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">词汇 / 原文两种搜索模式各自计数。</p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <input
              :value="searchHistoryLimit"
              type="number"
              min="1"
              max="100"
              class="h-9 w-20 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 text-[14px] tabular-nums text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="搜索历史记录上限"
              @input="(e) => onUpdateSearchHistoryLimit(Number((e.target as HTMLInputElement).value))"
            />
            <span class="text-xs text-[var(--ok-text-muted)]">条</span>
            <button
              type="button"
              class="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3.5 text-[13px] font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)]"
              @click="onApplySearchHistoryLimit"
            >
              应用
            </button>
          </div>
        </div>

        <div class="flex items-center justify-between gap-6 py-3">
          <p class="min-w-0 text-[14px] text-[var(--ok-text-primary)]">记录无结果的搜索</p>
          <Switch
            :model-value="recordNoResultSearchHistory"
            aria-label="记录无结果的搜索"
            @update:model-value="(v) => onUpdateRecordNoResult(Boolean(v))"
          />
        </div>
      </div>
    </section>

    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">音量补偿</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          按媒体源微调相对电平。底栏音量是全路的共同基准，实际电平 = 底栏音量 × 补偿，上限 100%。
        </p>
      </header>

      <div class="divide-y divide-[var(--ok-divider)] px-5 pt-1 pb-4">
        <div v-for="row in volumeTrimRows" :key="row.key" class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[14px] text-[var(--ok-text-primary)]">{{ row.label }}</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">{{ row.description }}</p>
          </div>
          <div class="flex shrink-0 items-center gap-3">
            <Slider
              :model-value="[row.value]"
              :min="-12"
              :max="12"
              :step="0.5"
              class="w-40"
              :aria-label="`${row.label}音量补偿 ${formatTrimDb(row.value)} dB`"
              @update:model-value="(v) => row.onUpdate(v[0] ?? row.value)"
            />
            <div class="relative w-[68px] text-right">
              <span class="block text-xs tabular-nums text-[var(--ok-text-muted)]">
                {{ formatTrimDb(row.value) }} dB
              </span>
              <span
                class="absolute top-full right-0 whitespace-nowrap text-xs text-[var(--ok-text-disabled)]"
                :class="{ invisible: !row.truncated }"
                >已到上限</span
              >
            </div>
          </div>
        </div>
      </div>
    </section>
  </SettingsSectionFrame>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Slider } from '../ui/slider';
import { Switch } from '../ui/switch';
import SettingsSectionFrame from './SettingsSectionFrame.vue';

type ThemeMode = 'dark' | 'light';

interface Props {
  searchHistoryLimit: number;
  recordNoResultSearchHistory: boolean;
  themeMode: ThemeMode;
  songVolumeTrimDb: number;
  videoVolumeTrimDb: number;
  ttsVolumeTrimDb: number;
  songTrimTruncated: boolean;
  videoTrimTruncated: boolean;
  ttsTrimTruncated: boolean;
  onApplySearchHistoryLimit: () => void;
  onUpdateSearchHistoryLimit: (value: number) => void;
  onUpdateRecordNoResult: (value: boolean) => void;
  onUpdateThemeMode: (value: ThemeMode) => void;
  onUpdateSongVolumeTrimDb: (value: number) => void;
  onUpdateVideoVolumeTrimDb: (value: number) => void;
  onUpdateTtsVolumeTrimDb: (value: number) => void;
}

const props = defineProps<Props>();

/** dB 读数：正数带 `+`，零与负数不带（`0.0 dB` / `+2.5 dB` / `-6.0 dB`）。 */
const formatTrimDb = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)}`;

const volumeTrimRows = computed(() => [
  {
    key: 'song',
    label: '歌曲',
    description: '歌曲文件与跟读试听（单句播放）的电平。',
    value: props.songVolumeTrimDb,
    truncated: props.songTrimTruncated,
    onUpdate: props.onUpdateSongVolumeTrimDb
  },
  {
    key: 'video',
    label: '视频',
    description: '视频条目的播放电平。',
    value: props.videoVolumeTrimDb,
    truncated: props.videoTrimTruncated,
    onUpdate: props.onUpdateVideoVolumeTrimDb
  },
  {
    key: 'tts',
    label: '朗读',
    description: '词典与分词面板的 TTS 朗读电平。',
    value: props.ttsVolumeTrimDb,
    truncated: props.ttsTrimTruncated,
    onUpdate: props.onUpdateTtsVolumeTrimDb
  }
]);
</script>
