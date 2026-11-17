<template>
  <div class="space-y-5 border-t border-[var(--ok-border)] pt-4">
    <div>
      <div class="mb-3 flex items-center justify-between gap-2">
        <h4 class="text-[13px] font-semibold text-[var(--ok-text-secondary)]">目标</h4>
        <button
          type="button"
          class="h-8 shrink-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 text-[13px] text-[var(--ok-text-secondary)] transition-colors hover:text-[var(--ok-text-primary)] disabled:opacity-50"
          :disabled="anki.isLoading"
          @click="anki.refresh"
        >
          {{ anki.isLoading ? '读取中…' : '刷新 Anki 数据' }}
        </button>
      </div>
      <div class="mb-3">
        <label class="mb-1.5 block text-[13px] text-[var(--ok-text-muted)]">内置卡组</label>
        <Select :model-value="anki.activeProfileId" @update:model-value="onProfileChange">
          <SelectTrigger
            class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[14px]"
          >
            <SelectValue placeholder="选择内置卡组或自定义映射" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="option in anki.profileOptions" :key="option.id" :value="option.id">
              {{ option.label }}
            </SelectItem>
          </SelectContent>
        </Select>
        <p class="mt-1.5 text-xs leading-relaxed text-[var(--ok-text-muted)]">
          内置卡组是已映射好的快捷选项；选择后会自动带出牌组与笔记类型。后续新增的社区卡组也会出现在这里。
        </p>
      </div>
      <div class="grid grid-cols-2 gap-x-4 gap-y-3">
        <div>
          <label class="mb-1.5 block text-[13px] text-[var(--ok-text-muted)]">目标牌组</label>
          <Select :model-value="anki.deckName" @update:model-value="onDeckChange">
            <SelectTrigger
              class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[14px]"
            >
              <SelectValue placeholder="选择牌组" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="deck in anki.decks" :key="deck" :value="deck">{{ deck }}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <label class="mb-1.5 block text-[13px] text-[var(--ok-text-muted)]">目标笔记类型</label>
          <Select :model-value="anki.noteType" @update:model-value="onModelChange">
            <SelectTrigger
              class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[14px]"
            >
              <SelectValue placeholder="选择笔记类型" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="model in anki.models" :key="model" :value="model">{{ model }}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div
        v-if="fieldWarning"
        class="mt-3 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 py-2 text-xs text-[var(--ok-text-secondary)]"
      >
        {{ fieldWarning }}
      </div>
    </div>

    <div class="border-t border-[var(--ok-border)] pt-4">
      <h4 class="mb-3 text-[13px] font-semibold text-[var(--ok-text-secondary)]">写入策略</h4>
      <div class="max-w-[260px]">
        <div>
          <label class="mb-1.5 block text-[13px] text-[var(--ok-text-muted)]">同词笔记</label>
          <Select :model-value="anki.duplicatePolicy" @update:model-value="onDuplicatePolicyChange">
            <SelectTrigger
              class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[14px]"
            >
              <SelectValue placeholder="选择同词处理" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="skip">跳过（不新建）</SelectItem>
              <SelectItem value="append">追加例句</SelectItem>
              <SelectItem value="allow">允许重复新建</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div class="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2 text-xs text-[var(--ok-text-muted)]">
          <span>同词比对字段</span>
          <Select :model-value="anki.duplicateMatchField" @update:model-value="onDuplicateFieldChange">
            <SelectTrigger
              class="h-8 w-44 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] text-[14px]"
            >
              <SelectValue placeholder="选择字段" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="field in anki.fieldNames" :key="field" :value="field">
                {{ field }}
              </SelectItem>
            </SelectContent>
          </Select>
          <span>修改配置会写入自定义映射，不改 Anki 模板/CSS。</span>
        </div>
        <label class="flex shrink-0 cursor-pointer items-center gap-2 text-[13px] text-[var(--ok-text-secondary)]">
          添加后同步 AnkiWeb
          <Switch
            :model-value="anki.syncAfterAdd"
            aria-label="添加后同步 AnkiWeb"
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
        当前使用内置映射；编辑字段或内容会创建可编辑的自定义副本。
      </span>
      <button
        type="button"
        class="h-8 shrink-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-3)] px-3 text-[13px] text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-surface-2)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
        :disabled="!!anki.customProfile"
        :title="
          anki.customProfile ? '已有自定义映射；切换到「自定义映射」继续编辑' : '复制当前内置映射为可编辑的自定义映射'
        "
        @click="onCopyToCustom"
      >
        {{ anki.customProfile ? '已有自定义映射' : '复制为自定义映射' }}
      </button>
    </div>

    <div
      v-if="anki.catalogError"
      class="rounded-md border border-[var(--ok-danger)]/30 bg-[var(--ok-danger)]/10 px-3 py-2 text-xs text-[var(--ok-danger)]"
    >
      {{ anki.catalogError }}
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
      未映射角色：{{ anki.validation.unresolvedRoles.map(ankiRoleLabel).join('、') }}
    </div>

    <div class="border-t border-[var(--ok-border)] pt-4">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h4 class="text-[13px] font-semibold text-[var(--ok-text-secondary)]">字段与内容</h4>
          <p class="mt-1 text-xs leading-relaxed text-[var(--ok-text-muted)]">
            {{ anki.fieldRows.length }} 个字段 · 已填写 {{ configuredFieldCount }} 个模板 ·
            {{ slotFieldCount }} 个例句槽字段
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
          <p v-else class="mt-2 text-xs text-[var(--ok-text-muted)]">还没有填写模板；角色字段默认使用内置内容。</p>
        </div>
        <button
          type="button"
          class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-3)] px-3 text-[13px] text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-surface-2)] disabled:cursor-not-allowed disabled:border-[var(--ok-border)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="anki.fieldRows.length === 0"
          :title="anki.fieldRows.length === 0 ? '字段尚未读取' : '编辑字段与内容模板'"
          @click="fieldDialogOpen = true"
        >
          <TableProperties class="size-3.5" />
          编辑字段与内容
        </button>
      </div>
    </div>

    <AnkiFieldConfigDialog v-model:open="fieldDialogOpen" :anki="anki" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { TableProperties } from '@lucide/vue';

import type { AnkiDuplicatePolicy, AnkiProfileRole } from '@shared/types/ankiProfile.js';
import type { AnkiProfileSettingsController } from '../../composables/useAnkiProfileSettings.js';
import AnkiFieldConfigDialog from './AnkiFieldConfigDialog.vue';
import { ankiRoleLabel } from './ankiRoleLabels.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Switch } from '../ui/switch';

const props = defineProps<{ anki: AnkiProfileSettingsController }>();

const fieldDialogOpen = ref(false);

const SLOT_ROLES = new Set<AnkiProfileRole>(['sentence', 'sentenceReading', 'sentenceTranslation', 'sentenceAudio']);

const selectedModel = computed(
  () => props.anki.catalog?.models.find((model) => model.name === props.anki.noteType) ?? null
);

const fieldWarning = computed(() => {
  if (!props.anki.noteType) {
    return props.anki.activeProfileId !== 'custom'
      ? '已选择内置卡组，但未在 Anki 中找到匹配的笔记类型；请刷新 Anki 数据或换一个模型。'
      : '';
  }
  if (!props.anki.catalog) {
    return props.anki.catalogError ? '' : '尚未读取 Anki 数据，请点「刷新 Anki 数据」。';
  }
  if (!selectedModel.value) {
    return '当前笔记类型不在 Anki 列表中，请刷新或重新选择。';
  }
  if (selectedModel.value.fieldNames.length === 0) {
    return '该笔记类型的字段无法读取（AnkiConnect 对部分本地化内置模型的已知限制），请换一个笔记类型。';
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

onMounted(() => {
  if (!props.anki.catalog && !props.anki.isLoading) {
    void props.anki.refresh();
  }
});

watch(
  () => props.anki,
  (anki) => {
    if (!anki.catalog && !anki.isLoading) {
      void anki.refresh();
    }
  }
);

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
