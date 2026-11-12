<template>
  <div>
    <div class="mb-1.5 flex items-center justify-between gap-3">
      <h4 class="text-[13px] font-medium text-[var(--ok-text-secondary)]">分词词典资源</h4>
      <span class="shrink-0 text-xs text-[var(--ok-text-muted)] tabular-nums">
        引擎 lindera {{ bindingVersion || '…' }}
      </span>
    </div>

    <!-- 已选择但索引仍是旧词典：这期间查询侧仍按旧词典工作，必须让用户看到 -->
    <div
      v-for="pending in pendingSwitches"
      :key="pending.key"
      class="mb-2 flex items-start gap-2 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 py-2"
      role="status"
    >
      <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-[var(--ok-text-secondary)]" aria-hidden="true" />
      <p class="min-w-0 text-xs leading-relaxed text-[var(--ok-text-secondary)]">
        {{ pending.label }}词典：已选择「{{ labelOf(pending.state.desired) }}」，但当前索引仍由「{{
          labelOf(pending.state.effective)
        }}」建立。到「音乐库」执行一次重建后，切换才会生效。
      </p>
    </div>

    <p v-if="error" class="mb-2 text-xs text-[var(--ok-danger)]" role="alert">{{ error }}</p>
    <p v-else-if="notice" class="mb-2 text-xs text-[var(--ok-text-secondary)]" role="status">{{ notice }}</p>

    <p v-if="isLoading" class="py-1 text-xs text-[var(--ok-text-muted)]">加载中…</p>

    <!-- 官方设置页展示全部 7 套（ADR-0057）：日语 / 中文 / 韩语三组。 -->
    <div v-else class="space-y-4">
      <section v-for="group in groups" :key="group.language" class="space-y-1.5">
        <p class="text-xs font-medium text-[var(--ok-text-muted)]">{{ group.title }}</p>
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
              </div>

              <p class="mt-0.5 text-xs leading-relaxed text-[var(--ok-text-muted)]">{{ item.description }}</p>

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
                需要 lindera ≥ {{ item.minBindingVersion }}，当前绑定为 {{ bindingVersion }}
              </p>

              <p v-else-if="!item.sha256Pinned" class="mt-1 text-xs text-[var(--ok-text-muted)]">
                尚未登记校验值，首次下载后会输出 sha256 供回填
              </p>
            </div>

            <div class="flex shrink-0 items-center gap-1.5">
              <button
                v-if="!item.available || item.downloading"
                class="inline-flex h-8 cursor-not-allowed items-center rounded-md border border-[var(--ok-border-emphasis)] px-2.5 text-[13px] font-medium text-[var(--ok-text-disabled)]"
                disabled
                :aria-label="`${item.label} 当前不可操作`"
              >
                {{ item.downloading ? '下载中' : '不可用' }}
              </button>

              <template v-else>
                <button
                  v-if="!item.installed"
                  class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-[13px] font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)]"
                  :aria-label="`下载 ${item.label}`"
                  @click="download(item.id)"
                >
                  <Download class="size-3.5" aria-hidden="true" />
                  {{ sizeLabel(item) }}
                </button>

                <!-- 「选用」只属于可配置的日语项；ko / zh 只有下载 / 重下 -->
                <button
                  v-if="canSelectTokenizerDictionary(item)"
                  class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-[13px] font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)]"
                  :aria-label="`选用 ${item.label}`"
                  @click="select(item.id)"
                >
                  <Check class="size-3.5" aria-hidden="true" />
                  选用
                </button>

                <button
                  v-if="item.installed"
                  class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[13px] text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)]"
                  :aria-label="`重新下载 ${item.label}`"
                  @click="download(item.id)"
                >
                  <RefreshCw class="size-3.5" aria-hidden="true" />
                  重下
                </button>
              </template>

              <!-- 删除是破坏性动作，恒用 ghost + danger；下载/重建中禁用 -->
              <button
                v-if="canRemoveTokenizerDictionary(item)"
                class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[13px] text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-danger)] disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="item.downloading || rebuilding"
                :aria-label="`删除 ${item.label}`"
                @click="askRemove(item)"
              >
                <Trash2 class="size-3.5" aria-hidden="true" />
                删除
              </button>
            </div>
          </li>
        </ul>
        <p v-if="group.attribution" class="pt-0.5 text-[10px] leading-relaxed text-[var(--ok-text-muted)]">
          {{ group.attribution }}
        </p>
      </section>
    </div>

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
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { BookMarked, Check, Download, RefreshCw, Trash2, TriangleAlert } from '@lucide/vue';

import type { TokenizerDictionaryItem, TokenizerDictionaryLanguageState } from '@shared/types/tokenizerDictionary.js';
import { useTokenizerDictionaries } from '../composables/useTokenizerDictionaries.js';
import { canRemoveTokenizerDictionary, canSelectTokenizerDictionary } from '../utils/tokenizerDictionary.js';
import RemoveDictionaryDialog from './RemoveDictionaryDialog.vue';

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
  remove
} = useTokenizerDictionaries();

onMounted(() => {
  void load();
});

const labelOf = (id: string): string => items.value.find((item) => item.id === id)?.label ?? id;

/** 日语 / 中文各自独立的待重建切换；同时存在时分两行展示。 */
const pendingSwitches = computed(() => {
  const entries: Array<{ key: 'ja' | 'zh'; label: string; state: TokenizerDictionaryLanguageState }> = [
    { key: 'ja', label: '日语', state: jaState.value },
    { key: 'zh', label: '中文', state: zhState.value }
  ];
  return entries.filter((entry) => entry.state.rebuildRequired);
});

const groups = computed(() => [
  {
    language: 'ja' as const,
    title: '日语分词词典',
    note: '',
    attribution: '',
    items: items.value.filter((item) => item.language === 'ja')
  },
  {
    language: 'zh' as const,
    title: '中文分词词典 · 仅词汇搜索',
    note: '仅用于词汇搜索；学习功能暂不支持。',
    attribution: '中文词典数据：CC-CEDICT（CC BY-SA 4.0）；Jieba（MIT）。',
    items: items.value.filter((item) => item.language === 'zh')
  },
  {
    language: 'ko' as const,
    title: '韩语分词词典 · 仅词汇搜索',
    note: '仅用于词汇搜索；学习功能暂不支持。',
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
    return item.usable ? '使用中' : '生效词典未安装';
  }
  if (item.selected) {
    return item.usable ? '已选择 · 待重建' : '已选择 · 未安装';
  }
  if (item.usable) {
    return '已下载';
  }
  return '';
};

const formatSize = (bytes: number): string => {
  if (!bytes || bytes <= 0) {
    return '';
  }
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)}GB` : `${(bytes / 1e6).toFixed(1)}MB`;
};

const sizeLabel = (item: TokenizerDictionaryItem): string => {
  const size = formatSize(item.approxSizeBytes);
  return size ? `下载 ${size}` : '下载';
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
    return `${percent} · ${formatSize(item.receivedBytes)} / ${formatSize(item.totalBytes)}`;
  }
  return item.receivedBytes > 0 ? `已下载 ${formatSize(item.receivedBytes)}` : '正在连接…';
};
</script>
