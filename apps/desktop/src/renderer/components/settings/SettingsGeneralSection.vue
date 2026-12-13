<template>
  <SettingsSectionFrame :title="t('settings.general.title')">
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">
          {{ t('settings.general.interfaceSection') }}
        </h3>
      </header>

      <div class="divide-y divide-[var(--ok-divider)] px-5 pt-1 pb-4">
        <div class="flex items-center justify-between gap-6 py-3">
          <p class="min-w-0 text-[14px] text-[var(--ok-text-primary)]">{{ t('settings.general.language') }}</p>
          <Select :model-value="uiLocale" @update:model-value="handleLocaleChange">
            <SelectTrigger class="w-[128px]" :aria-label="t('settings.general.language')">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="zh-CN">{{ t('settings.general.languageZhCn') }}</SelectItem>
              <SelectItem value="zh-TW">{{ t('settings.general.languageZhTw') }}</SelectItem>
              <SelectItem value="en">{{ t('settings.general.languageEn') }}</SelectItem>
              <SelectItem value="ja">{{ t('settings.general.languageJa') }}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div v-if="uiLocale === 'zh-TW'" class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[14px] text-[var(--ok-text-primary)]">
              {{ t('settings.general.convertSimplifiedContentToTraditional') }}
            </p>
            <p id="simplified-content-conversion-description" class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
              {{ t('settings.general.convertSimplifiedContentToTraditionalHint') }}
            </p>
          </div>
          <Switch
            :model-value="convertSimplifiedContentToTraditional"
            :aria-label="t('settings.general.convertSimplifiedContentToTraditional')"
            aria-describedby="simplified-content-conversion-description"
            @update:model-value="(v) => onUpdateConvertSimplifiedContentToTraditional(Boolean(v))"
          />
        </div>

        <div class="flex items-center justify-between gap-6 py-3">
          <p class="min-w-0 text-[14px] text-[var(--ok-text-primary)]">{{ t('settings.general.theme') }}</p>
          <div
            class="inline-flex shrink-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] p-0.5"
            role="group"
            :aria-label="t('settings.general.theme')"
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
              {{ t('settings.general.themeDark') }}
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
              {{ t('settings.general.themeLight') }}
            </button>
          </div>
        </div>

        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[14px] text-[var(--ok-text-primary)]">
              {{ t('settings.general.nowPlayingOpenAnimation') }}
            </p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
              {{ t('settings.general.nowPlayingOpenAnimationHint') }}
            </p>
          </div>
          <div
            class="inline-flex shrink-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] p-0.5"
            role="group"
            :aria-label="t('settings.general.nowPlayingOpenAnimation')"
          >
            <button
              type="button"
              class="h-8 cursor-pointer whitespace-nowrap rounded-[6px] px-3.5 text-[14px] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)]"
              :class="
                nowPlayingOpenAnimation === 'dock-morph'
                  ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
                  : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
              "
              :aria-pressed="nowPlayingOpenAnimation === 'dock-morph'"
              @click="onUpdateNowPlayingOpenAnimation('dock-morph')"
            >
              {{ t('settings.general.nowPlayingOpenAnimationDockMorph') }}
            </button>
            <button
              type="button"
              class="h-8 cursor-pointer whitespace-nowrap rounded-[6px] px-3.5 text-[14px] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)]"
              :class="
                nowPlayingOpenAnimation === 'editorial-split'
                  ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
                  : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
              "
              :aria-pressed="nowPlayingOpenAnimation === 'editorial-split'"
              @click="onUpdateNowPlayingOpenAnimation('editorial-split')"
            >
              {{ t('settings.general.nowPlayingOpenAnimationEditorialSplit') }}
            </button>
          </div>
        </div>

        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[14px] text-[var(--ok-text-primary)]">{{ t('settings.general.searchHistoryLimit') }}</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">{{ t('settings.general.searchHistoryLimitHint') }}</p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <input
              :value="searchHistoryLimit"
              type="number"
              min="1"
              max="100"
              class="h-9 w-20 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 text-[14px] tabular-nums text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring"
              :aria-label="t('settings.general.searchHistoryLimit')"
              @input="(e) => onUpdateSearchHistoryLimit(Number((e.target as HTMLInputElement).value))"
              @blur="onApplySearchHistoryLimit"
              @keydown.enter.prevent="(e) => (e.target as HTMLInputElement).blur()"
            />
            <span class="text-xs text-[var(--ok-text-muted)]">{{ t('settings.general.searchHistoryUnit') }}</span>
          </div>
        </div>

        <div class="flex items-center justify-between gap-6 py-3">
          <p class="min-w-0 text-[14px] text-[var(--ok-text-primary)]">
            {{ t('settings.general.recordNoResultSearch') }}
          </p>
          <Switch
            :model-value="recordNoResultSearchHistory"
            :aria-label="t('settings.general.recordNoResultSearch')"
            @update:model-value="(v) => onUpdateRecordNoResult(Boolean(v))"
          />
        </div>
      </div>
    </section>

    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">
          {{ t('settings.general.volumeTrimTitle') }}
        </h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          {{ t('settings.general.volumeTrimDesc') }}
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
              :aria-label="t('settings.general.volumeAria', { label: row.label, db: formatTrimDb(row.value) })"
              @update:model-value="(v) => row.onUpdate(v?.[0] ?? row.value)"
            />
            <div class="relative w-[68px] text-right">
              <span class="block text-xs tabular-nums text-[var(--ok-text-muted)]">
                {{ formatTrimDb(row.value) }} dB
              </span>
              <span
                class="absolute top-full right-0 whitespace-nowrap text-xs text-[var(--ok-text-disabled)]"
                :class="{ invisible: !row.truncated }"
                >{{ t('settings.general.volumeTruncated') }}</span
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
import { useI18n } from 'vue-i18n';
import { isUiLocale, type UiLocale } from '@shared/types/locale.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Slider } from '../ui/slider';
import { Switch } from '../ui/switch';
import SettingsSectionFrame from './SettingsSectionFrame.vue';

const { t } = useI18n();

import type { NowPlayingOpenAnimation } from '../../composables/useAppearance.js';

type ThemeMode = 'dark' | 'light';

interface Props {
  searchHistoryLimit: number;
  recordNoResultSearchHistory: boolean;
  uiLocale: UiLocale;
  convertSimplifiedContentToTraditional: boolean;
  themeMode: ThemeMode;
  nowPlayingOpenAnimation: NowPlayingOpenAnimation;
  songVolumeTrimDb: number;
  videoVolumeTrimDb: number;
  ttsVolumeTrimDb: number;
  songTrimTruncated: boolean;
  videoTrimTruncated: boolean;
  ttsTrimTruncated: boolean;
  onApplySearchHistoryLimit: () => void;
  onUpdateSearchHistoryLimit: (value: number) => void;
  onUpdateRecordNoResult: (value: boolean) => void;
  onUpdateUiLocale: (value: UiLocale) => void;
  onUpdateConvertSimplifiedContentToTraditional: (value: boolean) => void;
  onUpdateThemeMode: (value: ThemeMode) => void;
  onUpdateNowPlayingOpenAnimation: (value: NowPlayingOpenAnimation) => void;
  onUpdateSongVolumeTrimDb: (value: number) => void;
  onUpdateVideoVolumeTrimDb: (value: number) => void;
  onUpdateTtsVolumeTrimDb: (value: number) => void;
}

const props = defineProps<Props>();

const handleLocaleChange = (value: unknown) => {
  if (isUiLocale(value)) {
    props.onUpdateUiLocale(value);
  }
};

/** dB 读数：正数带 `+`，零与负数不带（`0.0 dB` / `+2.5 dB` / `-6.0 dB`）。 */
const formatTrimDb = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)}`;

const volumeTrimRows = computed(() => [
  {
    key: 'song',
    label: t('settings.general.volumeSongLabel'),
    description: t('settings.general.volumeSongDesc'),
    value: props.songVolumeTrimDb,
    truncated: props.songTrimTruncated,
    onUpdate: props.onUpdateSongVolumeTrimDb
  },
  {
    key: 'video',
    label: t('settings.general.volumeVideoLabel'),
    description: t('settings.general.volumeVideoDesc'),
    value: props.videoVolumeTrimDb,
    truncated: props.videoTrimTruncated,
    onUpdate: props.onUpdateVideoVolumeTrimDb
  },
  {
    key: 'tts',
    label: t('settings.general.volumeTtsLabel'),
    description: t('settings.general.volumeTtsDesc'),
    value: props.ttsVolumeTrimDb,
    truncated: props.ttsTrimTruncated,
    onUpdate: props.onUpdateTtsVolumeTrimDb
  }
]);
</script>
