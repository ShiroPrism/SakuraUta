<template>
  <SettingsSectionFrame :title="t('settings.dictionary.title')">
    <DictionaryManager />

    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">
          {{ t('settings.dictionary.tokenizerTitle') }}
        </h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          {{ t('settings.dictionary.tokenizerDesc') }}
        </p>
      </header>
      <div class="px-5 pt-4 pb-5">
        <TokenizerDictionaryPanel
          :is-rebuilding="isRebuilding"
          :is-indexing="isIndexing"
          :is-enriching="isEnriching"
          :last-index-error="lastIndexError"
          :on-rebuild-library-index="onRebuildLibraryIndex"
        />
      </div>
    </section>
  </SettingsSectionFrame>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import DictionaryManager from '../DictionaryManager.vue';
import TokenizerDictionaryPanel from '../TokenizerDictionaryPanel.vue';
import SettingsSectionFrame from './SettingsSectionFrame.vue';

interface Props {
  isRebuilding: boolean;
  isIndexing: boolean;
  isEnriching?: boolean;
  lastIndexError: string;
  onRebuildLibraryIndex: () => void;
}

defineProps<Props>();

const { t } = useI18n();
</script>
