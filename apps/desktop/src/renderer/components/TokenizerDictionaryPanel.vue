<template>
  <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
    <header class="px-5 pt-4">
      <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">
          {{ t('settings.dictionary.tokenizerTitle') }}
        </h3>
        <div class="flex shrink-0 items-center gap-2 text-xs text-[var(--ok-text-muted)]">
          <span class="tabular-nums">
            {{ t('dictionary.tokenizer.engineVersion', { version: bindingVersion || '…' }) }}
          </span>
          <span aria-hidden="true">·</span>
          <a
            class="inline-flex cursor-pointer items-center gap-1 rounded-sm text-[var(--ok-brand-text)] underline-offset-2 transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:text-[var(--ok-brand-hover)] hover:underline"
            href="https://github.com/lindera/lindera"
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink class="size-3" aria-hidden="true" />
            GitHub
          </a>
        </div>
      </div>
      <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
        {{ t('settings.dictionary.tokenizerDesc') }}
      </p>
      <p class="mt-0.5 text-xs leading-relaxed text-[var(--ok-text-muted)]">
        {{ t('dictionary.tokenizer.sizeGuidance') }}
      </p>
    </header>

    <div class="px-5 pt-3 pb-5">
      <!-- 已选择但索引仍是旧词典：这期间查询侧仍按旧词典工作，必须让用户看到 -->
      <div
        v-if="pendingSwitches.length > 0"
        class="mb-2 flex items-start gap-2 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 py-2"
      >
        <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-[var(--ok-text-secondary)]" aria-hidden="true" />
        <div class="min-w-0 flex-1 space-y-1.5">
          <div role="status" class="space-y-1.5">
            <p
              v-for="pending in pendingSwitches"
              :key="pending.key"
              class="text-xs leading-relaxed text-[var(--ok-text-secondary)]"
            >
              {{
                t('dictionary.tokenizer.pendingSwitchLine', {
                  language: pending.label,
                  desired: labelOf(pending.state.desired),
                  effective: labelOf(pending.state.effective)
                })
              }}
            </p>
          </div>
          <Button variant="secondary" size="sm" :disabled="maintenanceBusy" @click="isRebuildConfirmOpen = true">
            <RefreshCw class="size-3.5" :class="maintenanceBusy ? 'animate-spin' : ''" aria-hidden="true" />
            {{ t('dictionary.tokenizer.applyAndRebuild') }}
          </Button>
        </div>
      </div>

      <p v-if="error" class="mb-2 text-xs text-[var(--ok-danger)]" role="alert">{{ error }}</p>
      <p v-else-if="notice" class="mb-2 text-xs text-[var(--ok-text-secondary)]" role="status">{{ notice }}</p>
      <p v-if="isIndexing" class="mb-2 text-xs text-[var(--ok-text-secondary)]" role="status">
        {{ t('dictionary.tokenizer.indexingBusy') }}
      </p>

      <p v-if="isLoading" class="py-1 text-xs text-[var(--ok-text-muted)]">{{ t('common.loading') }}</p>

      <!-- 官方设置页展示全部 7 套（ADR-0057）：日语 / 中文 / 韩语三组。 -->
      <div v-else class="space-y-5">
        <section v-for="group in groups" :key="group.language" class="space-y-1.5">
          <h5 class="flex items-center gap-2 text-[13px] font-semibold text-[var(--ok-text-primary)]">
            <span class="h-3.5 w-[3px] shrink-0 rounded-full bg-[var(--ok-brand)]" aria-hidden="true" />
            {{ group.title }}
          </h5>
          <p v-if="group.note" class="text-xs leading-relaxed text-[var(--ok-text-muted)]">{{ group.note }}</p>
          <ul class="divide-y divide-[var(--ok-divider)]">
            <li v-for="item in group.items" :key="item.id" class="flex items-start gap-3 py-2.5">
              <BookMarked
                class="mt-0.5 size-4 shrink-0"
                :class="item.available ? 'text-[var(--ok-text-muted)]' : 'text-[var(--ok-text-disabled)]'"
                aria-hidden="true"
              />

              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span
                    class="text-[14px]"
                    :class="item.available ? 'text-[var(--ok-text-primary)]' : 'text-[var(--ok-text-disabled)]'"
                  >
                    {{ item.label }}
                  </span>
                  <span
                    v-if="item.id === 'sudachidict'"
                    class="rounded-[4px] border border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[var(--ok-brand-text)]"
                  >
                    {{ t('dictionary.tokenizer.badgeRecommended') }}
                  </span>
                  <span
                    v-if="badgeOf(item)"
                    class="rounded-[4px] px-1.5 py-0.5 text-[11px] leading-none"
                    :class="
                      item.effective && item.usable
                        ? 'bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]'
                        : 'bg-[var(--ok-surface-3)] text-[var(--ok-text-secondary)]'
                    "
                  >
                    {{ badgeOf(item) }}
                  </span>
                  <span
                    v-if="item.bundled"
                    class="rounded-[4px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 text-[11px] leading-none text-[var(--ok-text-secondary)]"
                  >
                    {{ t('dictionary.tokenizer.badgeBundledReadOnly') }}
                  </span>
                  <span
                    v-if="item.deleted"
                    class="rounded-[4px] bg-[var(--ok-surface-3)] px-1.5 py-0.5 text-[11px] leading-none text-[var(--ok-text-muted)]"
                  >
                    {{ t('dictionary.tokenizer.badgeDeleted') }}
                  </span>
                </div>

                <p class="mt-0.5 text-xs leading-relaxed text-[var(--ok-text-muted)]">{{ descriptionOf(item) }}</p>

                <!-- 下载中：百分比 + 细进度条（进度条不是动作，用现有 token，不引入新色） -->
                <div v-if="item.downloading" class="mt-1.5">
                  <div class="h-1 w-full max-w-[280px] overflow-hidden rounded-full bg-[var(--ok-surface-3)]">
                    <div
                      class="h-full rounded-full bg-[var(--ok-brand)] transition-[width] duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]"
                      :style="{ width: `${progressWidth(item)}%` }"
                    />
                  </div>
                  <p class="mt-1 text-xs text-[var(--ok-text-muted)] tabular-nums">{{ progressText(item) }}</p>
                </div>

                <p v-else-if="item.error" class="mt-1 text-xs text-[var(--ok-danger)]">{{ item.error }}</p>

                <p v-else-if="!item.available" class="mt-1 text-xs text-[var(--ok-text-disabled)]">
                  {{
                    t('dictionary.tokenizer.minBindingVersion', {
                      min: item.minBindingVersion,
                      current: bindingVersion
                    })
                  }}
                </p>
              </div>

              <div class="flex shrink-0 items-center gap-1.5">
                <button
                  v-if="!item.available || item.downloading"
                  class="inline-flex h-8 cursor-not-allowed items-center rounded-md border border-[var(--ok-border-emphasis)] px-2.5 text-[13px] font-medium text-[var(--ok-text-disabled)]"
                  disabled
                  :aria-label="t('dictionary.tokenizer.unavailableAria', { label: item.label })"
                >
                  {{
                    item.downloading
                      ? t('dictionary.tokenizer.downloadingButton')
                      : t('dictionary.tokenizer.unavailableButton')
                  }}
                </button>

                <template v-else>
                  <button
                    v-if="!item.bundled && !item.installed"
                    class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-[13px] font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)]"
                    :aria-label="t('dictionary.tokenizer.downloadAria', { label: item.label })"
                    @click="download(item.id)"
                  >
                    <Download class="size-3.5" aria-hidden="true" />
                    {{ sizeLabel(item) }}
                  </button>

                  <!-- 「选用」只属于可配置的日语项；ko / zh 只有下载 / 重下 -->
                  <Button
                    v-if="canSelectTokenizerDictionary(item)"
                    variant="secondary"
                    size="sm"
                    class="text-[13px]"
                    :disabled="maintenanceBusy"
                    :aria-label="t('dictionary.tokenizer.selectAria', { label: item.label })"
                    @click="select(item.id)"
                  >
                    <Check class="size-3.5" aria-hidden="true" />
                    {{ t('dictionary.tokenizer.selectButton') }}
                  </Button>

                  <Button
                    v-if="!item.bundled && item.installed"
                    variant="quiet"
                    size="sm"
                    class="text-[13px]"
                    :aria-label="t('dictionary.tokenizer.redownloadAria', { label: item.label })"
                    @click="download(item.id)"
                  >
                    <RefreshCw class="size-3.5" aria-hidden="true" />
                    {{ t('dictionary.tokenizer.redownloadButton') }}
                  </Button>

                  <Button
                    v-if="canRestoreTokenizerDictionary(item)"
                    variant="secondary"
                    size="sm"
                    class="text-[13px]"
                    :disabled="maintenanceBusy"
                    @click="restore(item.id)"
                  >
                    <RotateCcw class="size-3.5" aria-hidden="true" />
                    {{ t('dictionary.tokenizer.restoreButton') }}
                  </Button>
                </template>

                <!-- 删除是破坏性动作，用 quiet + danger；下载/重建中禁用 -->
                <Button
                  v-if="canRemoveTokenizerDictionary(item)"
                  variant="quiet"
                  size="sm"
                  class="text-[13px] text-[var(--ok-danger)] hover:text-[var(--ok-danger)]"
                  :disabled="item.downloading || rebuilding || isRebuilding || isIndexing || isEnriching"
                  :aria-label="t('dictionary.tokenizer.deleteAria', { label: item.label })"
                  @click="askRemove(item)"
                >
                  <Trash2 class="size-3.5" aria-hidden="true" />
                  {{ t('common.delete') }}
                </Button>
              </div>
            </li>
          </ul>
          <p v-if="group.attribution" class="pt-0.5 text-[10px] leading-relaxed text-[var(--ok-text-muted)]">
            {{ group.attribution }}
          </p>
        </section>
      </div>

      <div class="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ok-divider)] pt-3">
        <p class="text-xs leading-relaxed text-[var(--ok-text-muted)]">
          {{ t('dictionary.tokenizer.footerHint') }}
        </p>
        <Button
          v-if="pendingSwitches.length === 0"
          variant="secondary"
          size="sm"
          class="shrink-0"
          :disabled="maintenanceBusy"
          @click="isRebuildConfirmOpen = true"
        >
          <RefreshCw class="size-3.5" :class="maintenanceBusy ? 'animate-spin' : ''" aria-hidden="true" />
          {{ t('dictionary.tokenizer.rebuildAllButton') }}
        </Button>
        <p v-else class="shrink-0 text-xs text-[var(--ok-text-muted)]">
          {{ t('dictionary.tokenizer.pendingFooterHint') }}
        </p>
      </div>

      <Dialog :open="isRebuildConfirmOpen" @update:open="isRebuildConfirmOpen = $event">
        <DialogScrollContent
          class="my-0 flex max-h-[calc(100vh-2rem)] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[420px]"
        >
          <DialogHeader class="shrink-0 border-b border-[var(--ok-divider)] px-5 pb-4 pr-12 pt-5 text-left">
            <DialogTitle class="text-[15px] font-semibold leading-6 text-[var(--ok-text-primary)]">
              {{ t('dictionary.tokenizer.rebuildDialogTitle') }}
            </DialogTitle>
            <DialogDescription class="mt-0.5 text-xs leading-5 text-[var(--ok-text-muted)]">
              {{ t('dictionary.tokenizer.rebuildDialogDesc') }}
            </DialogDescription>
          </DialogHeader>
          <div class="space-y-3 px-5 py-4">
            <p class="text-sm leading-6 text-[var(--ok-text-secondary)]">
              {{ t('dictionary.tokenizer.rebuildDialogBody') }}
            </p>
            <p v-if="pendingSwitches.length > 0" class="text-xs leading-5 text-[var(--ok-text-secondary)]">
              {{ t('dictionary.tokenizer.rebuildDialogPendingCount', { count: pendingSwitches.length }) }}
            </p>
            <p v-if="lastIndexError" class="text-xs leading-5 text-[var(--ok-danger)]" role="alert">
              {{ lastIndexError }}
            </p>
          </div>
          <DialogFooter class="shrink-0 border-t border-[var(--ok-divider)] px-5 py-3.5 sm:flex-row sm:justify-end">
            <Button variant="secondary" size="sm" @click="isRebuildConfirmOpen = false">{{
              t('common.cancel')
            }}</Button>
            <Button size="sm" :disabled="maintenanceBusy" @click="confirmRebuild">
              <RefreshCw class="size-3.5" aria-hidden="true" />
              {{
                pendingSwitches.length > 0
                  ? t('dictionary.tokenizer.confirmApplyAndRebuild')
                  : t('dictionary.tokenizer.confirmStartRebuild')
              }}
            </Button>
          </DialogFooter>
        </DialogScrollContent>
      </Dialog>

      <RemoveDictionaryDialog
        :open="isRemoveOpen"
        :dictionary-label="removeTarget?.label ?? ''"
        :is-effective="removeTarget?.effective ?? false"
        :language="removeTarget?.language ?? 'ja'"
        :is-removing="isRemoving"
        :error="error"
        @update:open="(value) => !value && closeRemoveDialog()"
        @confirm="confirmRemove"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, toRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { BookMarked, Check, Download, ExternalLink, RefreshCw, RotateCcw, Trash2, TriangleAlert } from '@lucide/vue';

import type { TokenizerDictionaryItem, TokenizerDictionaryLanguageState } from '@shared/types/tokenizerDictionary.js';
import { useTokenizerDictionaries } from '../composables/useTokenizerDictionaries.js';
import { hasTranslation } from '../i18n/index.js';
import { formatByteSize, languageLabel } from '../utils/displayLabels.js';
import {
  canRemoveTokenizerDictionary,
  canRestoreTokenizerDictionary,
  canSelectTokenizerDictionary
} from '../utils/tokenizerDictionary.js';
import RemoveDictionaryDialog from './RemoveDictionaryDialog.vue';
import { Button } from './ui/button';
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from './ui/dialog';

interface Props {
  isRebuilding: boolean;
  isIndexing: boolean;
  isEnriching?: boolean;
  onRebuildLibraryIndex: () => void;
  lastIndexError?: string;
}

const props = withDefaults(defineProps<Props>(), { isEnriching: false, lastIndexError: '' });

const { t } = useI18n();

const {
  items,
  bindingVersion,
  jaState,
  zhState,
  rebuilding,
  isLoading,
  error,
  notice,
  load,
  download,
  select,
  remove,
  restore
} = useTokenizerDictionaries({
  isEnriching: toRef(props, 'isEnriching'),
  isRebuilding: toRef(props, 'isRebuilding')
});

onMounted(() => {
  void load();
});

const labelOf = (id: string): string => items.value.find((item) => item.id === id)?.label ?? id;

const descriptionOf = (item: TokenizerDictionaryItem): string => {
  const key = `backend.dictCatalog.${item.id}`;
  return hasTranslation(key) ? t(key) : item.description;
};

/** 日语 / 中文各自独立的待重建切换；同时存在时分两行展示。 */
const pendingSwitches = computed(() => {
  const entries: Array<{ key: 'ja' | 'zh'; label: string; state: TokenizerDictionaryLanguageState }> = [
    { key: 'ja', label: languageLabel('ja'), state: jaState.value },
    { key: 'zh', label: languageLabel('zh'), state: zhState.value }
  ];
  return entries.filter((entry) => entry.state.rebuildRequired);
});

const isRebuildConfirmOpen = ref(false);

const maintenanceBusy = computed(() => props.isRebuilding || props.isIndexing || props.isEnriching || rebuilding.value);

const confirmRebuild = (): void => {
  isRebuildConfirmOpen.value = false;
  props.onRebuildLibraryIndex();
};

const groups = computed(() => [
  {
    language: 'ja' as const,
    title: t('dictionary.tokenizer.jaGroupTitle'),
    note: '',
    attribution: '',
    items: items.value.filter((item) => item.language === 'ja')
  },
  {
    language: 'zh' as const,
    title: t('dictionary.tokenizer.zhGroupTitle'),
    note: t('dictionary.tokenizer.zhGroupNote'),
    attribution: t('dictionary.tokenizer.zhGroupAttribution'),
    items: items.value.filter((item) => item.language === 'zh')
  },
  {
    language: 'ko' as const,
    title: t('dictionary.tokenizer.koGroupTitle'),
    note: '',
    attribution: '',
    items: items.value.filter((item) => item.language === 'ko')
  }
]);

const removeTarget = ref<TokenizerDictionaryItem | null>(null);
const isRemoveOpen = ref(false);
const isRemoving = ref(false);

const askRemove = (item: TokenizerDictionaryItem): void => {
  error.value = '';
  removeTarget.value = item;
  isRemoveOpen.value = true;
};

const closeRemoveDialog = (): void => {
  if (!isRemoving.value) {
    isRemoveOpen.value = false;
  }
};

const confirmRemove = async (): Promise<void> => {
  const target = removeTarget.value;
  if (!target) {
    return;
  }
  isRemoving.value = true;
  const ok = await remove(target.id);
  isRemoving.value = false;
  if (ok) {
    isRemoveOpen.value = false;
    removeTarget.value = null;
  }
};

/**
 * 状态徽标：`usable` 才代表「能分词」；`effective/selected` 仍可能在删除后指向不可用项，
 * 必须显示「未安装」，不能继续显示「使用中」。
 */
const badgeOf = (item: TokenizerDictionaryItem): string => {
  if (item.effective) {
    return item.usable ? t('dictionary.tokenizer.badgeInUse') : t('dictionary.tokenizer.badgeEffectiveMissing');
  }
  if (item.selected) {
    return item.usable ? t('dictionary.tokenizer.badgePendingRebuild') : t('dictionary.tokenizer.badgeSelectedMissing');
  }
  if (item.usable) {
    return t('dictionary.tokenizer.badgeInstalled');
  }
  return '';
};

const sizeLabel = (item: TokenizerDictionaryItem): string => {
  const size = formatByteSize(item.approxSizeBytes);
  return size !== '—' ? t('dictionary.tokenizer.downloadWithSize', { size }) : t('dictionary.tokenizer.downloadButton');
};

/** 总字节未知时用不确定态（来回 30%），不假装知道百分比。 */
const progressWidth = (item: TokenizerDictionaryItem): number => {
  if (item.totalBytes > 0 && item.progressPercent !== null && item.progressPercent >= 0) {
    return item.progressPercent;
  }
  return 30;
};

const progressText = (item: TokenizerDictionaryItem): string => {
  if (item.totalBytes > 0) {
    const percent = item.progressPercent !== null && item.progressPercent >= 0 ? `${item.progressPercent}%` : '…';
    return t('dictionary.tokenizer.progressWithTotal', {
      percent,
      received: formatByteSize(item.receivedBytes),
      total: formatByteSize(item.totalBytes)
    });
  }
  return item.receivedBytes > 0
    ? t('dictionary.tokenizer.progressReceivedOnly', { received: formatByteSize(item.receivedBytes) })
    : t('dictionary.tokenizer.progressConnecting');
};
</script>
