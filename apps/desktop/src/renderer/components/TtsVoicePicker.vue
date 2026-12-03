<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger as-child>
      <button
        ref="triggerRef"
        type="button"
        :class="
          cn(
            'group inline-flex h-9 w-[220px] shrink-0 cursor-pointer items-center justify-between gap-2 rounded-md border border-[var(--ok-border-strong)] bg-surface-2 px-3 text-sm transition-[color,background-color,border-color,box-shadow] duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] outline-hidden select-none',
            'hover:bg-surface-3 focus-visible:ring-ring focus-visible:ring-2',
            'data-[state=open]:bg-surface-3',
            'disabled:pointer-events-none disabled:border-[var(--ok-border-emphasis)] disabled:text-[var(--ok-text-disabled)]'
          )
        "
        :disabled="disabled"
        aria-haspopup="listbox"
        :aria-label="
          t('tts.voicePickerAria', { label: resolvedAriaLabel, current: selectedVoice?.name ?? resolvedPlaceholder })
        "
        :title="selectedVoice?.name ?? undefined"
      >
        <span
          class="min-w-0 flex-1 truncate text-left"
          :class="selectedVoice ? 'text-[var(--ok-text-primary)]' : 'text-[var(--ok-text-muted)]'"
        >
          {{ selectedVoice?.name ?? resolvedPlaceholder }}
        </span>
        <ChevronDown
          class="size-3.5 shrink-0 text-[var(--ok-text-muted)] transition-transform duration-[var(--ok-motion-base)] ease-[var(--ok-ease)] group-data-[state=open]:rotate-180"
          aria-hidden="true"
        />
      </button>
    </PopoverTrigger>

    <PopoverPortal>
      <PopoverContent
        align="start"
        :side-offset="6"
        :collision-padding="8"
        :aria-label="resolvedAriaLabel"
        class="z-50 w-[300px] overflow-hidden rounded-[10px] border border-[var(--ok-border)] bg-popover text-popover-foreground shadow-[0_16px_48px_rgba(0,0,0,0.42)] outline-hidden"
        @open-auto-focus.prevent
      >
        <!-- 搜索在弹层内部顶部，而不是触发框旁边；输入时列表即时收窄。 -->
        <div class="sticky top-0 z-10 border-b border-[var(--ok-divider)] bg-popover p-2">
          <div class="relative">
            <Search
              class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[var(--ok-text-muted)]"
              aria-hidden="true"
            />
            <input
              ref="searchInput"
              v-model="query"
              class="h-8 w-full min-w-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] py-1 pr-8 pl-8 text-[13px] text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-muted)] focus-visible:ring-2 focus-visible:ring-ring"
              :placeholder="resolvedSearchPlaceholder"
              spellcheck="false"
              role="combobox"
              aria-autocomplete="list"
              :aria-label="resolvedSearchPlaceholder"
              :aria-expanded="open"
              :aria-controls="listboxId"
              :aria-activedescendant="activeOptionId"
              @keydown.down.prevent="move(1)"
              @keydown.up.prevent="move(-1)"
              @keydown.enter.prevent="selectActive"
            />
            <ClearInputButton v-if="query" :label="t('tts.clearSearchAria')" @clear="clearQuery" />
          </div>
        </div>

        <div
          :id="listboxId"
          role="listbox"
          :aria-label="resolvedAriaLabel"
          class="max-h-[280px] scroll-pt-9 overflow-y-auto px-1 pb-1"
        >
          <div v-for="(group, index) in groupedVoices" :key="group.name" role="group" :aria-label="group.name">
            <!-- 角色分组：吸顶 + 组间分隔线 + 比选项更重的字重，滚动时始终知道当前属于谁。 -->
            <p
              class="sticky top-0 z-10 bg-popover px-2.5 pb-1 text-xs font-semibold text-[var(--ok-text-secondary)]"
              :class="index === 0 ? 'pt-1.5' : 'border-t border-[var(--ok-divider)] pt-2.5'"
            >
              {{ group.name }}
            </p>
            <button
              v-for="voice in group.voices"
              :id="optionId(flatIndex(voice.id))"
              :key="voice.id"
              type="button"
              role="option"
              tabindex="-1"
              :aria-selected="voice.id === modelValue"
              :class="
                cn(
                  'flex w-full cursor-pointer items-center gap-2 rounded-md py-1.5 pr-2.5 pl-3.5 text-left text-sm outline-hidden select-none',
                  voice.id === modelValue
                    ? 'font-medium text-[var(--ok-text-primary)]'
                    : 'text-[var(--ok-text-secondary)]',
                  flatIndex(voice.id) === activeIndex ? 'bg-[var(--ok-surface-3)] text-[var(--ok-text-primary)]' : ''
                )
              "
              @mouseenter="activeIndex = flatIndex(voice.id)"
              @click="select(voice.id)"
            >
              <span class="min-w-0 flex-1 truncate">{{ optionLabel(voice) }}</span>
              <Check
                v-if="voice.id === modelValue"
                class="size-3.5 shrink-0 text-[var(--ok-brand-text)]"
                aria-hidden="true"
              />
            </button>
          </div>
          <p v-if="filteredVoices.length === 0" class="px-2.5 py-2 text-xs text-[var(--ok-text-muted)]" role="status">
            {{ t('tts.noMatchedVoice') }}
          </p>
        </div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Check, ChevronDown, Search } from '@lucide/vue';
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui';

import type { TtsVoice } from '@shared/types/tts.js';
import { cn } from '@/renderer/lib/utils';
import { ClearInputButton } from './ui/input';

/**
 * 长声音列表的选择器：触发框只显示当前声音，搜索框放在弹层内部顶部。
 * 只在声音多到需要搜索 / 分组时使用（VOICEVOX 全风格、英语 edge 多 locale）；
 * 日语 edge 的两个声音用普通 Select。
 */
interface Props {
  voices: TtsVoice[];
  modelValue: string;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
}

const props = withDefaults(defineProps<Props>(), {
  placeholder: undefined,
  searchPlaceholder: undefined,
  disabled: false,
  ariaLabel: undefined
});

const { t } = useI18n();

const resolvedPlaceholder = computed(() => props.placeholder ?? t('tts.defaultSelectVoice'));
const resolvedSearchPlaceholder = computed(() => props.searchPlaceholder ?? t('tts.defaultSearchPlaceholder'));
const resolvedAriaLabel = computed(() => props.ariaLabel ?? t('tts.voiceAria'));

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const instanceId = `tts-voice-picker-${useId()}`;
const listboxId = `${instanceId}-listbox`;
const optionId = (index: number): string => `${instanceId}-option-${index}`;

const open = ref(false);
const query = ref('');
const activeIndex = ref(0);
const searchInput = ref<HTMLInputElement | null>(null);
const triggerRef = ref<HTMLButtonElement | null>(null);

const selectedVoice = computed(() => props.voices.find((voice) => voice.id === props.modelValue) ?? null);

const filteredVoices = computed<TtsVoice[]>(() => {
  const term = query.value.trim().toLowerCase();
  if (!term) {
    return props.voices;
  }
  return props.voices.filter((voice) =>
    [voice.name, voice.group, voice.styleName ?? ''].some((text) => text.toLowerCase().includes(term))
  );
});

const groupedVoices = computed<Array<{ name: string; voices: TtsVoice[] }>>(() => {
  const groups: Array<{ name: string; voices: TtsVoice[] }> = [];
  for (const voice of filteredVoices.value) {
    const group = groups.find((candidate) => candidate.name === voice.group);
    if (group) {
      group.voices.push(voice);
    } else {
      groups.push({ name: voice.group, voices: [voice] });
    }
  }
  return groups;
});

const flatVoices = computed<TtsVoice[]>(() => groupedVoices.value.flatMap((group) => group.voices));

/** 组标题已经是角色名，选项只写风格；没有风格（如 edge）时退回完整名。 */
const optionLabel = (voice: TtsVoice): string => voice.styleName ?? voice.name;

const activeOptionId = computed(() =>
  flatVoices.value.length > 0 ? optionId(Math.min(activeIndex.value, flatVoices.value.length - 1)) : undefined
);

const flatIndex = (voiceId: string): number => flatVoices.value.findIndex((voice) => voice.id === voiceId);

const initializeActive = (): void => {
  const selectedIndex = flatVoices.value.findIndex((voice) => voice.id === props.modelValue);
  activeIndex.value = selectedIndex >= 0 ? selectedIndex : 0;
};

const scrollActiveIntoView = (): void => {
  const element = document.getElementById(optionId(activeIndex.value));
  element?.scrollIntoView({ block: 'nearest' });
};

const move = (delta: number): void => {
  if (flatVoices.value.length === 0) {
    return;
  }
  activeIndex.value = (activeIndex.value + delta + flatVoices.value.length) % flatVoices.value.length;
};

const select = (voiceId: string): void => {
  emit('update:modelValue', voiceId);
  open.value = false;
  void nextTick(() => triggerRef.value?.focus());
};

const selectActive = (): void => {
  const voice = flatVoices.value[activeIndex.value];
  if (voice) {
    select(voice.id);
  }
};

const clearQuery = (): void => {
  query.value = '';
  void nextTick(() => searchInput.value?.focus());
};

watch(open, (value) => {
  if (!value) {
    return;
  }
  query.value = '';
  initializeActive();
  void nextTick(() => {
    searchInput.value?.focus();
    scrollActiveIntoView();
  });
});

watch(query, () => {
  initializeActive();
  void nextTick(scrollActiveIntoView);
});

watch(activeIndex, () => {
  void nextTick(scrollActiveIntoView);
});
</script>
