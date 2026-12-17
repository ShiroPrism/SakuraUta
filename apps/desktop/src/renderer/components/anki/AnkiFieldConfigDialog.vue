<template>
  <Dialog :open="open" @update:open="(value) => emit('update:open', value)">
    <DialogContent
      class="flex max-h-[min(78vh,760px)] w-[min(920px,calc(100vw-48px))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
    >
      <DialogHeader class="border-b border-[var(--ok-divider)] px-5 pt-5 pr-12 pb-4">
        <DialogTitle class="text-base">{{ t('anki.fieldConfig.title') }}</DialogTitle>
        <DialogDescription class="text-xs leading-relaxed">
          {{
            t('anki.fieldConfig.description', {
              noteType: anki.noteType || t('anki.fieldConfig.fallbackNoteType')
            })
          }}
        </DialogDescription>
      </DialogHeader>

      <div class="flex flex-wrap items-center gap-1 border-b border-[var(--ok-divider)] px-5 py-2">
        <span class="mr-0.5 text-[11px] text-[var(--ok-text-muted)]">{{ t('anki.fieldConfig.availableMarkers') }}</span>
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
            :placeholder="t('anki.fieldConfig.filterPlaceholder')"
          />
          <ClearInputButton
            v-if="filterQuery"
            :label="t('anki.fieldConfig.clearFilterAria')"
            @clear="filterQuery = ''"
          />
        </div>
        <span class="text-[11px] text-[var(--ok-text-muted)]">
          {{ t('anki.fieldConfig.showingCount', { shown: filteredRows.length, total: anki.fieldRows.length }) }}
        </span>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto">
        <div
          class="sticky top-0 z-10 grid grid-cols-[minmax(0,0.75fr)_minmax(96px,0.45fr)_minmax(0,1.5fr)] items-center gap-x-3 border-b border-[var(--ok-divider)] bg-[var(--ok-surface-2)] px-5 py-2"
        >
          <span class="text-[11px] text-[var(--ok-text-muted)]">{{ t('anki.fieldConfig.colField') }}</span>
          <span class="text-[11px] text-[var(--ok-text-muted)]">{{ t('anki.fieldConfig.colRole') }}</span>
          <span class="text-[11px] text-[var(--ok-text-muted)]">{{ t('anki.fieldConfig.colTemplate') }}</span>
        </div>

        <div
          v-if="filteredRows.length"
          class="grid grid-cols-[minmax(0,0.75fr)_minmax(96px,0.45fr)_minmax(0,1.5fr)] items-center gap-x-3 gap-y-1.5 px-5 py-3"
        >
          <template v-for="row in filteredRows" :key="row.field">
            <span class="min-w-0 truncate text-xs text-[var(--ok-text-muted)]" :title="row.field">
              {{ row.field }}
            </span>
            <div class="flex min-w-0 flex-wrap items-center gap-1">
              <span
                class="inline-flex h-6 w-fit max-w-full items-center truncate rounded border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-1.5 text-[11px] whitespace-nowrap text-[var(--ok-text-secondary)]"
                :title="fieldBadgeTitle(row)"
              >
                {{ fieldBadge(row) }}
              </span>
              <button
                v-if="row.canMapAsImage"
                type="button"
                class="inline-flex h-5 cursor-pointer items-center rounded border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-1.5 text-[10px] whitespace-nowrap text-[var(--ok-brand-text)] transition-colors hover:border-[var(--ok-border-strong)] hover:bg-[var(--ok-surface-3)]"
                :aria-pressed="row.role === 'image'"
                :title="t('anki.roles.image')"
                @click="onImageRoleToggle(row)"
              >
                {{ row.role === 'image' ? '−' : '+' }} {{ t('anki.roles.image') }}
              </button>
            </div>
            <input
              :value="row.template"
              :placeholder="fieldPlaceholder(row)"
              class="h-9 w-full min-w-0 rounded-md border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 text-[13px] text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-secondary)] focus-visible:border-[var(--ok-border-strong)] focus-visible:ring-2 focus-visible:ring-ring"
              @change="onFieldTemplateChange(row, $event)"
            />
          </template>
        </div>

        <div v-else class="flex flex-col items-center gap-2 px-5 py-12 text-center">
          <p class="text-sm text-[var(--ok-text-secondary)]">{{ t('anki.fieldConfig.noMatchedFields') }}</p>
          <button
            type="button"
            class="cursor-pointer text-xs text-[var(--ok-brand-text)] transition-colors hover:text-[var(--ok-brand-hover)]"
            @click="filterQuery = ''"
          >
            {{ t('anki.fieldConfig.clearFilterButton') }}
          </button>
        </div>
      </div>

      <DialogFooter
        class="flex flex-col-reverse items-center gap-2 border-t border-[var(--ok-divider)] px-5 py-3 sm:flex-row sm:justify-between"
      >
        <span class="text-[11px] text-[var(--ok-text-muted)]">
          {{
            t('anki.fieldConfig.footerConfiguredCount', {
              configured: configuredCount,
              total: anki.fieldRows.length
            })
          }}
        </span>
        <button
          type="button"
          class="h-8 cursor-pointer rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-3)] px-3 text-xs text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-surface-2)]"
          @click="emit('update:open', false)"
        >
          {{ t('anki.fieldConfig.doneButton') }}
        </button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Search } from '@lucide/vue';

import { ANKI_TEMPLATE_MARKERS } from '@shared/types/ankiProfile.js';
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

const { t } = useI18n();

const filterQuery = ref('');

const TEMPLATE_MARKERS = ANKI_TEMPLATE_MARKERS.map((marker) => `{${marker}}`);

const filteredRows = computed(() => {
  const query = filterQuery.value.trim().toLowerCase();
  if (!query) {
    return props.anki.fieldRows;
  }
  return props.anki.fieldRows.filter((row) => {
    const roleText = [row.role ? ankiRoleLabel(row.role) : '', row.canMapAsImage ? t('anki.roles.image') : ''].join(
      ' '
    );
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
      return t('anki.fieldConfig.extraPos');
    case 'timestamp':
      return t('anki.fieldConfig.extraTimestamp');
    case 'definition':
      return t('anki.fieldConfig.extraDefinition');
    default:
      return t('anki.fieldConfig.extraAuto');
  }
}

function fieldBadge(row: AnkiFieldRow): string {
  if (row.role) {
    const label = ankiRoleLabel(row.role);
    if (row.role === 'image' && !props.anki.imageSlotAligned) {
      return `${label} · ${t('anki.fieldConfig.newOnlyBadge')}`;
    }
    return row.slotCount > 1 && row.slotIndex !== null
      ? t('anki.fieldConfig.slotBadge', { label, index: row.slotIndex + 1, count: row.slotCount })
      : label;
  }
  if (row.extraKind) {
    return t('anki.fieldConfig.autoBadge', { kind: extraLabel(row.extraKind) });
  }
  return row.template ? t('anki.fieldConfig.newOnlyBadge') : t('anki.fieldConfig.unusedBadge');
}

function fieldBadgeTitle(row: AnkiFieldRow): string {
  if (row.role) {
    if (row.role === 'image' && !props.anki.imageSlotAligned) {
      return `${ankiRoleLabel(row.role)} · ${t('anki.fieldConfig.newOnlyTitle')}`;
    }
    return row.slotCount > 1
      ? t('anki.fieldConfig.slotTitle', {
          label: ankiRoleLabel(row.role),
          index: (row.slotIndex ?? 0) + 1,
          count: row.slotCount
        })
      : ankiRoleLabel(row.role);
  }
  if (row.extraKind) {
    return t('anki.fieldConfig.autoTitle', { kind: extraLabel(row.extraKind) });
  }
  if (row.template) {
    return t('anki.fieldConfig.newOnlyTitle');
  }
  return t('anki.fieldConfig.unusedTitle');
}

function fieldPlaceholder(row: AnkiFieldRow): string {
  if (row.defaultTemplate) {
    return t('anki.fieldConfig.placeholderDefault', { template: row.defaultTemplate });
  }
  if (row.extraKind === 'pos') {
    return t('anki.fieldConfig.placeholderPos');
  }
  if (row.extraKind === 'timestamp') {
    return t('anki.fieldConfig.placeholderTimestamp');
  }
  if (row.extraKind === 'definition') {
    return t('anki.fieldConfig.placeholderDefinition');
  }
  return t('anki.fieldConfig.placeholderUnused');
}

function onFieldTemplateChange(row: AnkiFieldRow, event: Event): void {
  props.anki.updateFieldTemplate(row.field, (event.target as HTMLInputElement).value);
}

function onImageRoleToggle(row: AnkiFieldRow): void {
  props.anki.setImageFieldRole(row.field, row.role !== 'image');
}
</script>
