<template>
  <SettingsSectionFrame title="Anki" description="连接 AnkiConnect，连接成功后再选择制卡目标与字段映射。">
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="flex flex-wrap items-start justify-between gap-3 px-5 pt-4">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">Anki 制卡</h3>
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
          <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
            需要 Anki 桌面版与 AnkiConnect 插件。
          </p>
        </div>
      </header>

      <div class="space-y-5 px-5 pt-4 pb-5">
        <div>
          <h4 class="mb-3 text-[13px] font-medium text-[var(--ok-text-secondary)]">连接</h4>
          <div class="max-w-[560px]">
            <label class="mb-1.5 block text-[13px] text-[var(--ok-text-muted)]" for="anki-connect-url"
              >AnkiConnect 地址</label
            >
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
                <ClearInputButton v-if="ankiConnectUrl" label="清空 AnkiConnect 地址" @clear="clearAndRefresh" />
              </div>
              <button
                type="button"
                class="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 text-[13px] font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:border-[var(--ok-border)] disabled:text-[var(--ok-text-disabled)]"
                :disabled="isChecking || !ankiConnectUrl.trim()"
                @click="onConnect"
              >
                <LoaderCircle v-if="isChecking" class="size-3.5 animate-spin" aria-hidden="true" />
                <RefreshCw v-else class="size-3.5" aria-hidden="true" />
                {{ isChecking ? '连接中…' : isConnected ? '刷新' : '连接' }}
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
                Anki 官方文档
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
                    安装并打开
                    <a
                      class="inline-flex items-center gap-1 rounded-sm text-[var(--ok-brand-text)] underline-offset-2 transition-colors hover:text-[var(--ok-brand-hover)] hover:underline"
                      href="https://apps.ankiweb.net/"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Anki 桌面版
                      <ExternalLink class="size-3" aria-hidden="true" />
                    </a>
                    。
                  </span>
                </li>
                <li class="flex gap-2">
                  <span
                    class="flex size-5 shrink-0 items-center justify-center rounded-full border border-[var(--ok-border-strong)] text-[11px] text-[var(--ok-text-muted)]"
                    >2</span
                  >
                  <span>
                    从
                    <a
                      class="inline-flex items-center gap-1 rounded-sm text-[var(--ok-brand-text)] underline-offset-2 transition-colors hover:text-[var(--ok-brand-hover)] hover:underline"
                      href="https://ankiweb.net/shared/info/2055492159"
                      target="_blank"
                      rel="noreferrer"
                    >
                      AnkiWeb 插件页
                      <ExternalLink class="size-3" aria-hidden="true" />
                    </a>
                    安装插件。
                  </span>
                </li>
                <li class="flex gap-2">
                  <span
                    class="flex size-5 shrink-0 items-center justify-center rounded-full border border-[var(--ok-border-strong)] text-[11px] text-[var(--ok-text-muted)]"
                    >3</span
                  >
                  <span>保持 Anki 运行，点上方「连接」；成功后这里会出现牌组与字段配置。</span>
                </li>
              </ol>
              <details v-if="connectionState === 'disconnected' && catalogError" class="mt-3">
                <summary
                  class="cursor-pointer text-[11px] text-[var(--ok-text-muted)] transition-colors hover:text-[var(--ok-text-secondary)]"
                >
                  技术详情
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
  </SettingsSectionFrame>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { BookOpenText, CircleAlert, ExternalLink, Globe, LoaderCircle, RefreshCw } from '@lucide/vue';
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

const connectionState = computed(() => props.ankiProfileSettings.connectionState);
const isChecking = computed(() => connectionState.value === 'checking');
const isConnected = computed(() => connectionState.value === 'connected');
const catalogError = computed(() => props.ankiProfileSettings.catalogError);

const statusLabel = computed(() => {
  switch (connectionState.value) {
    case 'connected':
      return '已连接';
    case 'checking':
      return '连接中';
    case 'disconnected':
      return '未连接';
    default:
      return '未设置';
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
      return '正在读取 Anki 数据…';
    case 'disconnected':
      return '无法连接 AnkiConnect';
    case 'unconfigured':
      return '先填写 AnkiConnect 地址';
    default:
      return '还没有连接到 Anki';
  }
});

const emptyDescription = computed(() => {
  switch (connectionState.value) {
    case 'checking':
      return '连接成功后，这里会显示牌组、笔记类型与字段映射。';
    case 'disconnected':
      return '请确认 Anki 正在运行，且 AnkiConnect 插件已安装并启用，然后点上方「连接」重试。';
    case 'unconfigured':
      return '地址通常是 http://localhost:8765。填写后点「连接」。';
    default:
      return 'Anki 制卡需要 Anki 桌面版和 AnkiConnect 插件。连接成功后，牌组、笔记类型和字段映射会出现在这里。';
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
