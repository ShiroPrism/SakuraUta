<template>
  <SettingsSectionFrame :title="t('settings.dictionary.title')">
    <DictionaryManager />

    <TokenizerDictionaryPanel
      :is-rebuilding="isRebuilding"
      :is-indexing="isIndexing"
      :is-enriching="isEnriching"
      :last-index-error="lastIndexError"
      :on-rebuild-library-index="onRebuildLibraryIndex"
    />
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
