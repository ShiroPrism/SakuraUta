<template>
  <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
    <header class="px-5 pt-4">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">{{ t('dictionary.yomitan.title') }}</h3>
            <a
              class="inline-flex cursor-pointer items-center gap-1 rounded-sm text-xs font-normal text-[var(--ok-brand-text)] underline-offset-2 transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:text-[var(--ok-brand-hover)] hover:underline"
              href="https://yomitan.wiki/dictionaries/"
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink class="size-3" aria-hidden="true" />
              {{ t('dictionary.yomitan.officialDictionariesLink') }}
            </a>
          </div>
          <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
            {{ t('dictionary.yomitan.description') }}
          </p>
        </div>
        <button
          class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-[13px] font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:border-[var(--ok-border-emphasis)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="isImporting"
          @click="pickAndImport"
        >
          <Plus class="size-3.5" aria-hidden="true" />
          {{ isImporting ? t('dictionary.yomitan.importingButton') : t('dictionary.yomitan.importButton') }}
        </button>
      </div>
    </header>

    <div class="px-5 pt-3 pb-4">
      <p v-if="error" class="mb-2 text-xs text-[var(--ok-danger)]" role="alert">{{ error }}</p>

      <p v-if="isLoading" class="py-1 text-xs text-[var(--ok-text-muted)]">{{ t('common.loading') }}</p>

      <p v-else-if="dictionaries.length === 0" class="py-1 text-xs text-[var(--ok-text-muted)]">
        {{ t('dictionary.yomitan.empty') }}
      </p>

      <ul v-else class="divide-y divide-[var(--ok-divider)]">
        <li v-for="dict in dictionaries" :key="dict.id" class="flex items-center gap-3 py-2">
          <BookOpen class="size-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <div class="truncate text-[14px] text-[var(--ok-text-primary)]" :title="dict.title">{{ dict.title }}</div>
            <div class="text-xs text-[var(--ok-text-muted)] tabular-nums">
              {{ t('dictionary.yomitan.entryCount', { count: dict.entryCount })
              }}<span v-if="dict.revision"> · {{ dict.revision }}</span>
            </div>
          </div>
          <Select
            :model-value="dict.sourceLanguage ?? '__any__'"
            :disabled="isLanguagePending(dict.id)"
            @update:model-value="(v) => onSourceLanguageChange(dict.id, v)"
          >
            <SelectTrigger
              class="h-8 w-[112px] shrink-0 text-xs"
              :aria-label="t('dictionary.yomitan.sourceLangAria', { title: dict.title })"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__any__">{{ t('dictionary.yomitan.sourceLangAny') }}</SelectItem>
              <SelectItem v-for="lang in SOURCE_LANGUAGES" :key="lang" :value="lang">
                {{ languageLabel(lang) }}
              </SelectItem>
            </SelectContent>
          </Select>
          <label class="flex shrink-0 cursor-pointer items-center gap-1.5">
            <span class="text-xs text-[var(--ok-text-muted)]">{{ t('dictionary.yomitan.enableLabel') }}</span>
            <Switch
              :model-value="dict.enabled"
              :disabled="isEnabledPending(dict.id)"
              :aria-label="t('dictionary.yomitan.enableAria', { title: dict.title })"
              @update:model-value="(v) => setEnabled(dict.id, Boolean(v))"
            />
          </label>
          <button
            class="shrink-0 cursor-pointer rounded-md px-1.5 py-1 text-[13px] text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-danger)]"
            :aria-label="t('dictionary.yomitan.deleteAria', { title: dict.title })"
            @click="remove(dict.id)"
          >
            {{ t('common.delete') }}
          </button>
        </li>
      </ul>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { BookOpen, ExternalLink, Plus } from '@lucide/vue';
import { useDictionaries } from '../composables/useDictionaries.js';
import { languageLabel, type SupportedDisplayLanguage } from '../utils/displayLabels.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Switch } from './ui/switch';

const { t } = useI18n();

const SOURCE_LANGUAGES: readonly SupportedDisplayLanguage[] = ['ja', 'en', 'zh', 'ko'];

const {
  dictionaries,
  isLoading,
  isImporting,
  error,
  isEnabledPending,
  isLanguagePending,
  load,
  pickAndImport,
  setEnabled,
  setSourceLanguage,
  remove
} = useDictionaries();

const onSourceLanguageChange = (id: string, value: unknown): void => {
  const normalized = value === '__any__' || value === null || value === undefined ? null : String(value);
  void setSourceLanguage(id, normalized);
};

onMounted(() => {
  void load();
});
</script>
