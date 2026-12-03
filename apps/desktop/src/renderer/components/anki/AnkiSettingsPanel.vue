<template>
  <div class="space-y-5 border-t border-[var(--ok-border)] pt-4">
    <div>
      <div class="mb-3 flex items-center justify-between gap-2">
        <h4 class="text-[13px] font-semibold text-[var(--ok-text-secondary)]">{{ t('anki.settings.targetTitle') }}</h4>
        <p class="text-xs text-[var(--ok-text-muted)]">
          {{ t('anki.settings.targetSummary', { decks: anki.decks.length, models: anki.models.length }) }}
        </p>
      </div>
      <div class="mb-3">
        <label class="mb-1.5 block text-[13px] text-[var(--ok-text-muted)]">{{
          t('anki.settings.builtinProfileLabel')
        }}</label>
        <Select :model-value="anki.activeProfileId" :disabled="anki.isLoading" @update:model-value="onProfileChange">
          <SelectTrigger
            class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[14px]"
          >
            <SelectValue :placeholder="t('anki.settings.builtinProfilePlaceholder')" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="option in anki.profileOptions" :key="option.id" :value="option.id">
              {{ option.label }}
            </SelectItem>
          </SelectContent>
        </Select>
        <p class="mt-1.5 text-xs leading-relaxed text-[var(--ok-text-muted)]">
          {{ t('anki.settings.builtinProfileHint') }}
        </p>
      </div>
      <div class="grid grid-cols-2 gap-x-4 gap-y-3">
        <div>
          <label class="mb-1.5 block text-[13px] text-[var(--ok-text-muted)]">{{
            t('anki.settings.targetDeckLabel')
          }}</label>
          <Select :model-value="anki.deckName" :disabled="anki.isLoading" @update:model-value="onDeckChange">
            <SelectTrigger
              class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[14px]"
            >
              <SelectValue :placeholder="t('anki.settings.targetDeckPlaceholder')" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="deck in anki.decks" :key="deck" :value="deck">{{ deck }}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <label class="mb-1.5 block text-[13px] text-[var(--ok-text-muted)]">{{
            t('anki.settings.targetModelLabel')
          }}</label>
          <Select :model-value="anki.noteType" :disabled="anki.isLoading" @update:model-value="onModelChange">
            <SelectTrigger
              class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[14px]"
            >
              <SelectValue :placeholder="t('anki.settings.targetModelPlaceholder')" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="model in anki.models" :key="model" :value="model">{{ model }}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <p v-if="!anki.deckName || !anki.noteType" class="mt-2 text-xs leading-relaxed text-[var(--ok-text-muted)]">
        {{ t('anki.settings.selectDeckAndModelHint') }}
      </p>
      <div
        v-if="fieldWarning"
        class="mt-3 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 py-2 text-xs text-[var(--ok-text-secondary)]"
      >
        {{ fieldWarning }}
      </div>
    </div>

    <div class="border-t border-[var(--ok-border)] pt-4">
      <h4 class="mb-3 text-[13px] font-semibold text-[var(--ok-text-secondary)]">
        {{ t('anki.settings.writePolicyTitle') }}
      </h4>
      <div class="max-w-[260px]">
        <div>
          <label class="mb-1.5 block text-[13px] text-[var(--ok-text-muted)]">{{
            t('anki.settings.duplicatePolicyLabel')
          }}</label>
          <Select
            :model-value="anki.duplicatePolicy"
            :disabled="anki.isLoading"
            @update:model-value="onDuplicatePolicyChange"
          >
            <SelectTrigger
              class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[14px]"
            >
              <SelectValue :placeholder="t('anki.settings.duplicatePolicyPlaceholder')" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="skip">{{ t('anki.settings.duplicateSkip') }}</SelectItem>
              <SelectItem value="append">{{ t('anki.settings.duplicateAppend') }}</SelectItem>
              <SelectItem value="allow">{{ t('anki.settings.duplicateAllow') }}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div class="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2 text-xs text-[var(--ok-text-muted)]">
          <span>{{ t('anki.settings.duplicateMatchFieldLabel') }}</span>
          <Select
            :model-value="anki.duplicateMatchField"
            :disabled="anki.isLoading"
            @update:model-value="onDuplicateFieldChange"
          >
            <SelectTrigger
              class="h-8 w-44 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[14px]"
            >
              <SelectValue :placeholder="t('anki.settings.selectFieldPlaceholder')" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="field in anki.fieldNames" :key="field" :value="field">
                {{ field }}
              </SelectItem>
            </SelectContent>
          </Select>
          <span>{{ t('anki.settings.localMappingOnlyHint') }}</span>
        </div>
        <label class="flex shrink-0 cursor-pointer items-center gap-2 text-[13px] text-[var(--ok-text-secondary)]">
          {{ t('anki.settings.syncAfterAddLabel') }}
          <Switch
            :model-value="anki.syncAfterAdd"
            :disabled="anki.isLoading"
            :aria-label="t('anki.settings.syncAfterAddLabel')"
            @update:model-value="(v) => anki.setSyncAfterAdd(Boolean(v))"
          />
        </label>
      </div>
    </div>

    <div
      v-if="anki.activeProfileId !== 'custom'"
      class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 py-2"
    >
      <span class="text-xs leading-relaxed text-[var(--ok-text-secondary)]">
        {{ t('anki.settings.usingBuiltinHint') }}
      </span>
      <button
        type="button"
        class="h-8 shrink-0 cursor-pointer rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-3)] px-3 text-[13px] text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-surface-2)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
        :disabled="!!anki.customProfile"
        :title="anki.customProfile ? t('anki.settings.alreadyCustomTitle') : t('anki.settings.copyToCustomTitle')"
        @click="onCopyToCustom"
      >
        {{ anki.customProfile ? t('anki.settings.alreadyCustomButton') : t('anki.settings.copyToCustomButton') }}
      </button>
    </div>

    <div
      v-if="anki.validationError"
      class="rounded-md border border-[var(--ok-danger)]/30 bg-[var(--ok-danger)]/10 px-3 py-2 text-xs text-[var(--ok-danger)]"
    >
      {{ anki.validationError }}
    </div>
    <div
      v-if="anki.validation?.warnings.length"
      class="rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 py-2 text-xs leading-relaxed text-[var(--ok-text-secondary)]"
    >
      <div v-for="warning in anki.validation.warnings" :key="warning">{{ warning }}</div>
    </div>
    <div
      v-if="anki.validation?.unresolvedRoles.length"
      class="rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 py-2 text-xs text-[var(--ok-text-secondary)]"
    >
      {{
        t('anki.settings.unresolvedRoles', {
          roles: anki.validation.unresolvedRoles.map(ankiRoleLabel).join(locale === 'en' ? ', ' : '、')
        })
      }}
    </div>

    <div class="border-t border-[var(--ok-border)] pt-4">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h4 class="text-[13px] font-semibold text-[var(--ok-text-secondary)]">
            {{ t('anki.settings.fieldsTitle') }}
          </h4>
          <p class="mt-1 text-xs leading-relaxed text-[var(--ok-text-muted)]">
            {{
              t('anki.settings.fieldsSummary', {
                total: anki.fieldRows.length,
                configured: configuredFieldCount,
                slots: slotFieldCount
              })
            }}
          </p>
          <div v-if="configuredPreview.length" class="mt-2 flex flex-wrap gap-1">
            <span
              v-for="field in configuredPreview"
              :key="field"
              class="max-w-[180px] truncate rounded border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ok-text-muted)]"
              :title="field"
            >
              {{ field }}
            </span>
            <span
              v-if="hiddenConfiguredCount > 0"
              class="rounded border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 text-[10px] text-[var(--ok-text-muted)]"
            >
              +{{ hiddenConfiguredCount }}
            </span>
          </div>
          <p v-else class="mt-2 text-xs text-[var(--ok-text-muted)]">{{ t('anki.settings.fieldsDefaultHint') }}</p>
        </div>
        <button
          type="button"
          class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-3)] px-3 text-[13px] text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-surface-2)] disabled:cursor-not-allowed disabled:border-[var(--ok-border)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="anki.isLoading || anki.fieldRows.length === 0"
          :title="
            anki.isLoading
              ? t('anki.settings.editFieldsLoadingTitle')
              : anki.fieldRows.length === 0
                ? t('anki.settings.editFieldsEmptyTitle')
                : t('anki.settings.editFieldsTitle')
          "
          @click="fieldDialogOpen = true"
        >
          <TableProperties class="size-3.5" />
          {{ t('anki.settings.editFieldsButton') }}
        </button>
      </div>
    </div>

    <AnkiFieldConfigDialog v-model:open="fieldDialogOpen" :anki="anki" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { TableProperties } from '@lucide/vue';

import type { AnkiDuplicatePolicy, AnkiProfileRole } from '@shared/types/ankiProfile.js';
import type { AnkiProfileSettingsController } from '../../composables/useAnkiProfileSettings.js';
import AnkiFieldConfigDialog from './AnkiFieldConfigDialog.vue';
import { ankiRoleLabel } from './ankiRoleLabels.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Switch } from '../ui/switch';

const props = defineProps<{ anki: AnkiProfileSettingsController }>();

const { t, locale } = useI18n();

const fieldDialogOpen = ref(false);

const SLOT_ROLES = new Set<AnkiProfileRole>(['sentence', 'sentenceReading', 'sentenceTranslation', 'sentenceAudio']);

const selectedModel = computed(
  () => props.anki.catalog?.models.find((model) => model.name === props.anki.noteType) ?? null
);

const fieldWarning = computed(() => {
  if (!props.anki.catalog) {
    return '';
  }
  if (!props.anki.noteType) {
    return props.anki.activeProfileId !== 'custom' ? t('anki.settings.warningNoMatchingModel') : '';
  }
  if (!selectedModel.value) {
    return t('anki.settings.warningModelMissing');
  }
  if (selectedModel.value.fieldNames.length === 0) {
    return t('anki.settings.warningModelFieldsEmpty');
  }
  return '';
});

const configuredFieldCount = computed(() => props.anki.fieldRows.filter((row) => row.template.trim()).length);
const slotFieldCount = computed(
  () => props.anki.fieldRows.filter((row) => row.role && SLOT_ROLES.has(row.role)).length
);
const configuredPreview = computed(() =>
  props.anki.fieldRows
    .filter((row) => row.template.trim())
    .slice(0, 4)
    .map((row) => row.field)
);
const hiddenConfiguredCount = computed(() => Math.max(0, configuredFieldCount.value - configuredPreview.value.length));

function onDuplicateFieldChange(value: unknown): void {
  props.anki.setDuplicateMatchField(String(value));
}

function onDeckChange(value: unknown): void {
  props.anki.handleDeckChange(String(value));
}

function onModelChange(value: unknown): void {
  void props.anki.handleModelChange(String(value));
}

function onProfileChange(value: unknown): void {
  props.anki.selectProfile(String(value));
}

function onDuplicatePolicyChange(value: unknown): void {
  props.anki.setDuplicatePolicy(String(value) as AnkiDuplicatePolicy);
}

function onCopyToCustom(): void {
  props.anki.copyActiveToCustom();
}
</script>
