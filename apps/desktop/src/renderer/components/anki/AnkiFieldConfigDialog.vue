<template>
  <Dialog :open="open" @update:open="(value) => emit('update:open', value)">
    <DialogContent
      class="flex max-h-[min(78vh,760px)] w-[min(920px,calc(100vw-48px))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
    >
      <DialogHeader class="border-b border-[var(--ok-divider)] px-5 pt-5 pr-12 pb-4">
        <DialogTitle class="text-base">字段与内容</DialogTitle>
        <DialogDescription class="text-xs leading-relaxed">
          按「{{ anki.noteType || '当前笔记类型' }}」的真实字段填写模板；留空时角色字段用默认内容，其它字段不写入。
        </DialogDescription>
      </DialogHeader>

      <div class="flex flex-wrap items-center gap-1 border-b border-[var(--ok-divider)] px-5 py-2">
        <span class="mr-0.5 text-[11px] text-[var(--ok-text-muted)]">可用标记</span>
        <code
          v-for="marker in TEMPLATE_MARKERS"
          :key="marker"
          class="rounded border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ok-text-secondary)]"
        >
          {{ marker }}
        </code>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ok-divider)] px-5 py-3">
        <div class="relative min-w-[220px] flex-1">
          <Search
            class="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[var(--ok-text-muted)]"
          />
          <input
            v-model="filterQuery"
            class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-control-bg)] py-1 pr-10 pl-9 text-[13px] text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-secondary)] focus-visible:ring-2 focus-visible:ring-ring"
            placeholder="筛选字段名或用途"
          />
          <ClearInputButton v-if="filterQuery" label="清空字段筛选" @clear="filterQuery = ''" />
        </div>
        <span class="text-[11px] text-[var(--ok-text-muted)]">
          显示 {{ filteredRows.length }} / {{ anki.fieldRows.length }} 个字段
        </span>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto">
        <div
          class="sticky top-0 z-10 grid grid-cols-[minmax(0,0.75fr)_minmax(96px,0.45fr)_minmax(0,1.5fr)] items-center gap-x-3 border-b border-[var(--ok-divider)] bg-[var(--ok-surface-2)] px-5 py-2"
        >
          <span class="text-[11px] text-[var(--ok-text-muted)]">字段</span>
          <span class="text-[11px] text-[var(--ok-text-muted)]">用途</span>
          <span class="text-[11px] text-[var(--ok-text-muted)]">内容模板</span>
        </div>

        <div
          v-if="filteredRows.length"
          class="grid grid-cols-[minmax(0,0.75fr)_minmax(96px,0.45fr)_minmax(0,1.5fr)] items-center gap-x-3 gap-y-1.5 px-5 py-3"
        >
          <template v-for="row in filteredRows" :key="row.field">
            <span class="min-w-0 truncate text-xs text-[var(--ok-text-muted)]" :title="row.field">
              {{ row.field }}
            </span>
            <span
              class="inline-flex h-6 w-fit max-w-full items-center truncate rounded border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-1.5 text-[11px] whitespace-nowrap text-[var(--ok-text-secondary)]"
              :title="fieldBadgeTitle(row)"
            >
              {{ fieldBadge(row) }}
            </span>
            <input
              :value="row.template"
              :placeholder="fieldPlaceholder(row)"
              class="h-9 w-full min-w-0 rounded-md border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 text-[13px] text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-secondary)] focus-visible:border-[var(--ok-border-strong)] focus-visible:ring-2 focus-visible:ring-ring"
              @change="onFieldTemplateChange(row, $event)"
            />
          </template>
        </div>

        <div v-else class="flex flex-col items-center gap-2 px-5 py-12 text-center">
          <p class="text-sm text-[var(--ok-text-secondary)]">没有匹配的字段</p>
          <button
            type="button"
            class="cursor-pointer text-xs text-[var(--ok-brand-text)] transition-colors hover:text-[var(--ok-brand-hover)]"
            @click="filterQuery = ''"
          >
            清空筛选
          </button>
        </div>
      </div>

      <DialogFooter
        class="flex flex-col-reverse items-center gap-2 border-t border-[var(--ok-divider)] px-5 py-3 sm:flex-row sm:justify-between"
      >
        <span class="text-[11px] text-[var(--ok-text-muted)]">
          已填写 {{ configuredCount }} / {{ anki.fieldRows.length }} 个模板 · 更改立即保存
        </span>
        <button
          type="button"
          class="h-8 cursor-pointer rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-3)] px-3 text-xs text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-surface-2)]"
          @click="emit('update:open', false)"
        >
          完成
        </button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Search } from '@lucide/vue';

import type { AnkiFieldRow, AnkiProfileSettingsController } from '../../composables/useAnkiProfileSettings.js';
import { ankiRoleLabel } from './ankiRoleLabels.js';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { ClearInputButton } from '../ui/input';

const props = defineProps<{
  open: boolean;
  anki: AnkiProfileSettingsController;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
}>();

const filterQuery = ref('');

const TEMPLATE_MARKERS = [
  '{word}',
  '{reading}',
  '{sentence}',
  '{sentenceFurigana}',
  '{translation}',
  '{audio}',
  '{pos}',
  '{source}',
  '{tags}'
];

const filteredRows = computed(() => {
  const query = filterQuery.value.trim().toLowerCase();
  if (!query) {
    return props.anki.fieldRows;
  }
  return props.anki.fieldRows.filter((row) => {
    const roleText = row.role ? ankiRoleLabel(row.role) : '';
    return (
      row.field.toLowerCase().includes(query) ||
      fieldBadge(row).toLowerCase().includes(query) ||
      roleText.toLowerCase().includes(query)
    );
  });
});

const configuredCount = computed(() => props.anki.fieldRows.filter((row) => row.template.trim()).length);

function extraLabel(kind: AnkiFieldRow['extraKind']): string {
  switch (kind) {
    case 'pos':
      return '词性';
    case 'timestamp':
      return '时间戳';
    case 'definition':
      return '留空';
    default:
      return '自动';
  }
}

function fieldBadge(row: AnkiFieldRow): string {
  if (row.role) {
    const label = ankiRoleLabel(row.role);
    return row.slotCount > 1 && row.slotIndex !== null ? `${label} ${row.slotIndex + 1}/${row.slotCount}` : label;
  }
  if (row.extraKind) {
    return `自动 · ${extraLabel(row.extraKind)}`;
  }
  return row.template ? '仅新建' : '未使用';
}

function fieldBadgeTitle(row: AnkiFieldRow): string {
  if (row.role) {
    return row.slotCount > 1
      ? `${ankiRoleLabel(row.role)}：第 ${(row.slotIndex ?? 0) + 1} / ${row.slotCount} 个槽位`
      : `${ankiRoleLabel(row.role)}字段`;
  }
  if (row.extraKind) {
    return `由程序自动写入（${extraLabel(row.extraKind)}）；填写模板会覆盖默认值`;
  }
  if (row.template) {
    return '不属于例句槽：只在新建笔记时写入，不参与追加';
  }
  return '当前没有模板，该字段不会被写入';
}

function fieldPlaceholder(row: AnkiFieldRow): string {
  if (row.defaultTemplate) {
    return `默认：${row.defaultTemplate}`;
  }
  if (row.extraKind === 'pos') {
    return '留空使用词性';
  }
  if (row.extraKind === 'timestamp') {
    return '留空使用时间戳';
  }
  if (row.extraKind === 'definition') {
    return '留空保持为空';
  }
  return '留空不写入';
}

function onFieldTemplateChange(row: AnkiFieldRow, event: Event): void {
  props.anki.updateFieldTemplate(row.field, (event.target as HTMLInputElement).value);
}
</script>
