<template>
  <SettingsSectionFrame :title="t('settings.voice.title')" :description="t('settings.voice.description')">
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">{{ t('settings.voice.panelTitle') }}</h3>
      </header>
      <div class="px-5 pt-4 pb-5">
        <TtsSettingsPanel :settings="ttsSettings" :on-save-tts-settings="onSaveTtsSettings" />
      </div>
    </section>
  </SettingsSectionFrame>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { TtsSettings, TtsSettingsPatch } from '@shared/types/tts.js';
import TtsSettingsPanel from '../TtsSettingsPanel.vue';
import SettingsSectionFrame from './SettingsSectionFrame.vue';

interface Props {
  ttsSettings: TtsSettings;
  onSaveTtsSettings: (patch: TtsSettingsPatch) => Promise<boolean>;
}

defineProps<Props>();

const { t } = useI18n();
</script>
