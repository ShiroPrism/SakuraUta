<template>
  <SettingsSectionFrame title="语音" description="按语言配置朗读使用的引擎、声音与语速。">
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">语音合成</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          为释义弹窗、分词面板与歌词元信息提供单词 / 整句朗读。
        </p>
      </header>
      <div class="px-5 pt-4 pb-5">
        <TtsSettingsPanel :settings="ttsSettings" :on-save-tts-settings="onSaveTtsSettings" />
      </div>
    </section>
  </SettingsSectionFrame>
</template>

<script setup lang="ts">
import type { TtsSettings, TtsSettingsPatch } from '@shared/types/tts.js';
import TtsSettingsPanel from '../TtsSettingsPanel.vue';
import SettingsSectionFrame from './SettingsSectionFrame.vue';

interface Props {
  ttsSettings: TtsSettings;
  onSaveTtsSettings: (patch: TtsSettingsPatch) => Promise<boolean>;
}

defineProps<Props>();
</script>
