<template>
  <SettingsSectionFrame :title="t('settings.anki.title')" :description="t('settings.anki.description')">
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="flex flex-wrap items-start justify-between gap-3 px-5 pt-4">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">
              {{ t('settings.anki.cardTitle') }}
            </h3>
            <span
              class="inline-flex h-5 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium"
              :class="statusBadgeClass"
              role="status"
              aria-live="polite"
            >
              <span class="size-1.5 rounded-full" :class="statusDotClass" aria-hidden="true" />
              {{ statusLabel }}
            </span>
          </div>
        </div>
      </header>

      <div class="space-y-5 px-5 pt-4 pb-5">
        <div>
          <h4 class="mb-3 text-[13px] font-medium text-[var(--ok-text-secondary)]">
            {{ t('settings.anki.connectionTitle') }}
          </h4>
          <div class="max-w-[560px]">
            <label class="mb-1.5 block text-[13px] text-[var(--ok-text-muted)]" for="anki-connect-url">{{
              t('settings.anki.connectUrlLabel')
            }}</label>
            <div class="flex items-center gap-2">
              <div class="relative min-w-0 flex-1">
                <input
                  id="anki-connect-url"
                  :value="ankiConnectUrl"
                  class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] py-1 pr-10 pl-3 text-[14px] text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-muted)] focus-visible:ring-2 focus-visible:ring-ring"
                  placeholder="http://localhost:8765"
                  @input="(e) => onUpdateAnkiConnectUrl((e.target as HTMLInputElement).value)"
                  @change="onUrlCommitted"
                  @keydown.enter.prevent="onUrlCommitted"
                />
                <ClearInputButton
                  v-if="ankiConnectUrl"
                  :label="t('settings.anki.clearUrlAria')"
                  @clear="clearAndRefresh"
                />
              </div>
              <button
                type="button"
                class="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 text-[13px] font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:border-[var(--ok-border)] disabled:text-[var(--ok-text-disabled)]"
                :disabled="isChecking || !ankiConnectUrl.trim()"
                @click="onConnect"
              >
                <LoaderCircle v-if="isChecking" class="size-3.5 animate-spin" aria-hidden="true" />
                <RefreshCw v-else class="size-3.5" aria-hidden="true" />
                {{
                  isChecking
                    ? t('settings.anki.connectingButton')
                    : isConnected
                      ? t('common.refresh')
                      : t('settings.anki.connectButton')
                }}
              </button>
            </div>
            <p class="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[var(--ok-text-muted)]">
              <a
                class="inline-flex items-center gap-1 rounded-sm text-[var(--ok-brand-text)] underline-offset-2 transition-colors hover:text-[var(--ok-brand-hover)] hover:underline"
                href="https://docs.ankiweb.net/"
                target="_blank"
                rel="noreferrer"
              >
                <BookOpenText class="size-3.5" aria-hidden="true" />
                {{ t('settings.anki.docsLink') }}
              </a>
            </p>
          </div>
        </div>

        <div v-if="!isConnected" class="rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-4 py-4">
          <div class="flex items-start gap-3">
            <div
              class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-[var(--ok-border)] bg-[var(--ok-surface-1)] text-[var(--ok-text-muted)]"
            >
              <LoaderCircle v-if="isChecking" class="size-4 animate-spin" aria-hidden="true" />
              <CircleAlert v-else-if="connectionState === 'disconnected'" class="size-4" aria-hidden="true" />
              <Globe v-else class="size-4" aria-hidden="true" />
            </div>
            <div class="min-w-0 flex-1">
              <p class="text-[14px] font-medium text-[var(--ok-text-primary)]">{{ emptyTitle }}</p>
              <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-secondary)]">
                {{ emptyDescription }}
              </p>
              <ol v-if="!isChecking" class="mt-3 space-y-2 text-[13px] leading-relaxed text-[var(--ok-text-secondary)]">
                <li class="flex gap-2">
                  <span
                    class="flex size-5 shrink-0 items-center justify-center rounded-full border border-[var(--ok-border-strong)] text-[11px] text-[var(--ok-text-muted)]"
                    >1</span
                  >
                  <span>
                    {{ t('settings.anki.step1Prefix') }}
                    <a
                      class="inline-flex items-center gap-1 rounded-sm text-[var(--ok-brand-text)] underline-offset-2 transition-colors hover:text-[var(--ok-brand-hover)] hover:underline"
                      href="https://apps.ankiweb.net/"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {{ t('settings.anki.step1Link') }}
                      <ExternalLink class="size-3" aria-hidden="true" />
                    </a>
                    {{ t('settings.anki.step1Suffix') }}
                  </span>
                </li>
                <li class="flex gap-2">
                  <span
                    class="flex size-5 shrink-0 items-center justify-center rounded-full border border-[var(--ok-border-strong)] text-[11px] text-[var(--ok-text-muted)]"
                    >2</span
                  >
                  <span>
                    {{ t('settings.anki.step2Prefix') }}
                    <a
                      class="inline-flex items-center gap-1 rounded-sm text-[var(--ok-brand-text)] underline-offset-2 transition-colors hover:text-[var(--ok-brand-hover)] hover:underline"
                      href="https://ankiweb.net/shared/info/2055492159"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {{ t('settings.anki.step2Link') }}
                      <ExternalLink class="size-3" aria-hidden="true" />
                    </a>
                    {{ t('settings.anki.step2Suffix') }}
                  </span>
                </li>
                <li class="flex gap-2">
                  <span
                    class="flex size-5 shrink-0 items-center justify-center rounded-full border border-[var(--ok-border-strong)] text-[11px] text-[var(--ok-text-muted)]"
                    >3</span
                  >
                  <span>{{ t('settings.anki.step3Text') }}</span>
                </li>
              </ol>
              <details v-if="connectionState === 'disconnected' && catalogError" class="mt-3">
                <summary
                  class="cursor-pointer text-[11px] text-[var(--ok-text-muted)] transition-colors hover:text-[var(--ok-text-secondary)]"
                >
                  {{ t('settings.anki.technicalDetails') }}
                </summary>
                <p
                  class="mt-1.5 select-text rounded-md border border-[var(--ok-border)] bg-[var(--ok-surface-1)] px-2.5 py-2 font-mono text-[11px] leading-relaxed break-all text-[var(--ok-text-muted)]"
                >
                  {{ catalogError }}
                </p>
              </details>
            </div>
          </div>
        </div>

        <AnkiSettingsPanel v-else :anki="ankiProfileSettings" />
      </div>
    </section>

    <AnkiFfmpegCard />
  </SettingsSectionFrame>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { BookOpenText, CircleAlert, ExternalLink, Globe, LoaderCircle, RefreshCw } from '@lucide/vue';
import type { AnkiProfileSettingsController } from '../../composables/useAnkiProfileSettings.js';
import AnkiFfmpegCard from '../anki/AnkiFfmpegCard.vue';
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

const { t } = useI18n();

const connectionState = computed(() => props.ankiProfileSettings.connectionState);
const isChecking = computed(() => connectionState.value === 'checking');
const isConnected = computed(() => connectionState.value === 'connected');
const catalogError = computed(() => props.ankiProfileSettings.catalogError);

const statusLabel = computed(() => {
  switch (connectionState.value) {
    case 'connected':
      return t('settings.anki.statusConnected');
    case 'checking':
      return t('settings.anki.statusChecking');
    case 'disconnected':
      return t('settings.anki.statusDisconnected');
    default:
      return t('settings.anki.statusUnconfigured');
  }
});

const statusBadgeClass = computed(() => {
  switch (connectionState.value) {
    case 'connected':
      return 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]';
    case 'checking':
      return 'border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[var(--ok-text-secondary)]';
    case 'disconnected':
      return 'border-[var(--ok-danger)]/30 bg-[var(--ok-danger)]/10 text-[var(--ok-danger)]';
    default:
      return 'border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[var(--ok-text-muted)]';
  }
});

const statusDotClass = computed(() => {
  switch (connectionState.value) {
    case 'connected':
      return 'bg-[var(--ok-brand-text)]';
    case 'checking':
      return 'animate-pulse bg-[var(--ok-text-muted)]';
    case 'disconnected':
      return 'bg-[var(--ok-danger)]';
    default:
      return 'bg-[var(--ok-text-disabled)]';
  }
});

const emptyTitle = computed(() => {
  switch (connectionState.value) {
    case 'checking':
      return t('settings.anki.emptyCheckingTitle');
    case 'disconnected':
      return t('settings.anki.emptyDisconnectedTitle');
    case 'unconfigured':
      return t('settings.anki.emptyUnconfiguredTitle');
    default:
      return t('settings.anki.emptyDefaultTitle');
  }
});

const emptyDescription = computed(() => {
  switch (connectionState.value) {
    case 'checking':
      return t('settings.anki.emptyCheckingDesc');
    case 'disconnected':
      return t('settings.anki.emptyDisconnectedDesc');
    case 'unconfigured':
      return t('settings.anki.emptyUnconfiguredDesc');
    default:
      return t('settings.anki.emptyDefaultDesc');
  }
});

function onUrlCommitted(): void {
  props.onPersist();
  void props.ankiProfileSettings.refresh();
}

const clearAndRefresh = () => {
  props.onUpdateAnkiConnectUrl('');
  onUrlCommitted();
};

function onConnect(): void {
  props.onPersist();
  void props.ankiProfileSettings.refresh();
}

onMounted(() => {
  if (props.ankiConnectUrl.trim() && !props.ankiProfileSettings.catalog && !props.ankiProfileSettings.isLoading) {
    void props.ankiProfileSettings.refresh();
  }
});
</script>
