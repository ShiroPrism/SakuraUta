<template>
  <SettingsSectionFrame title="Anki" description="连接 AnkiConnect，并选择制卡目标与字段映射。">
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">Anki 制卡</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          需要 Anki 桌面版与 AnkiConnect 插件。
        </p>
      </header>

      <div class="space-y-5 px-5 pt-4 pb-5">
        <div>
          <h4 class="mb-3 text-[13px] font-medium text-[var(--ok-text-secondary)]">连接</h4>
          <div class="max-w-[420px]">
            <label class="mb-1.5 block text-[13px] text-[var(--ok-text-muted)]" for="anki-connect-url"
              >AnkiConnect 地址</label
            >
            <div class="relative">
              <input
                id="anki-connect-url"
                :value="ankiConnectUrl"
                class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] py-1 pr-10 pl-3 text-[14px] text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-muted)] focus-visible:ring-2 focus-visible:ring-ring"
                placeholder="http://localhost:8765"
                @input="(e) => onUpdateAnkiConnectUrl((e.target as HTMLInputElement).value)"
                @change="onPersist"
              />
              <ClearInputButton v-if="ankiConnectUrl" label="清空 AnkiConnect 地址" @clear="clearAndPersist" />
            </div>
          </div>
        </div>

        <AnkiSettingsPanel :anki="ankiProfileSettings" />
      </div>
    </section>
  </SettingsSectionFrame>
</template>

<script setup lang="ts">
import type { AnkiProfileSettingsController } from '../../composables/useAnkiProfileSettings.js';
import AnkiSettingsPanel from '../anki/AnkiSettingsPanel.vue';
import { ClearInputButton } from '../ui/input';
import SettingsSectionFrame from './SettingsSectionFrame.vue';

interface Props {
  ankiConnectUrl: string;
  ankiProfileSettings: AnkiProfileSettingsController;
  onPersist: () => void;
  onUpdateAnkiConnectUrl: (value: string) => void;
}

const props = defineProps<Props>();

const clearAndPersist = () => {
  props.onUpdateAnkiConnectUrl('');
  props.onPersist();
};
</script>
