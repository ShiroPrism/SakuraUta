<template>
  <Dialog :open="open" @update:open="handleOpenChange">
    <DialogScrollContent
      class="my-0 flex max-h-[calc(100vh-2rem)] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[420px]"
    >
      <DialogHeader class="shrink-0 border-b border-[var(--ok-divider)] px-5 pb-4 pr-12 pt-5 text-left">
        <div class="flex items-start gap-3">
          <span
            class="grid size-8 shrink-0 place-items-center rounded-[9px] bg-[color-mix(in_srgb,var(--ok-danger)_10%,transparent)] text-[var(--ok-danger)]"
            aria-hidden="true"
          >
            <Trash2 class="size-4" />
          </span>
          <div class="min-w-0">
            <DialogTitle class="text-[15px] font-semibold leading-6 text-[var(--ok-text-primary)]">
              {{ t('dictionary.tokenizer.removeDialogTitle') }}
            </DialogTitle>
            <DialogDescription class="mt-0.5 text-xs leading-5 text-[var(--ok-text-muted)]">
              {{ t('dictionary.tokenizer.removeDialogDesc') }}
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>

      <div class="space-y-3 px-5 py-4">
        <p class="text-sm leading-6 text-[var(--ok-text-secondary)]">
          {{ t('dictionary.tokenizer.removeConfirmBefore')
          }}<span class="font-semibold text-[var(--ok-text-primary)]">{{
            t('dictionary.tokenizer.removeConfirmName', { label: dictionaryLabel })
          }}</span
          >{{ t('dictionary.tokenizer.removeConfirmAfter') }}
        </p>

        <div
          v-if="isEffective"
          class="flex gap-2.5 rounded-[8px] border border-[color-mix(in_srgb,var(--ok-danger)_28%,var(--ok-border))] bg-[color-mix(in_srgb,var(--ok-danger)_7%,var(--ok-surface-2))] p-3"
        >
          <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-[var(--ok-danger)]" aria-hidden="true" />
          <div class="min-w-0 space-y-1">
            <p class="text-xs font-medium leading-5 text-[var(--ok-text-primary)]">{{ effectiveTitle }}</p>
            <p class="text-xs leading-5 text-[var(--ok-text-secondary)]">{{ effectiveBody }}</p>
          </div>
        </div>
        <p v-else class="text-xs leading-5 text-[var(--ok-text-muted)]">{{ idleBody }}</p>

        <p v-if="error" class="text-xs leading-5 text-[var(--ok-danger)]" role="alert">{{ error }}</p>
      </div>

      <DialogFooter class="shrink-0 border-t border-[var(--ok-divider)] px-5 py-3.5 sm:flex-row sm:justify-end">
        <Button variant="secondary" size="sm" :disabled="isRemoving" @click="requestClose">{{
          t('common.cancel')
        }}</Button>
        <Button
          variant="destructive"
          size="sm"
          :disabled="isRemoving"
          :aria-label="t('dictionary.yomitan.deleteAria', { title: dictionaryLabel })"
          @click="$emit('confirm')"
        >
          <Trash2 class="size-3.5" />
          {{ isRemoving ? t('dictionary.tokenizer.removingButton') : t('dictionary.tokenizer.removeConfirmButton') }}
        </Button>
      </DialogFooter>
    </DialogScrollContent>
  </Dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Trash2, TriangleAlert } from '@lucide/vue';
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';

interface Props {
  open: boolean;
  dictionaryLabel: string;
  isEffective: boolean;
  language: 'ja' | 'ko' | 'zh';
  isRemoving: boolean;
  error: string;
}

const props = defineProps<Props>();

const { t } = useI18n();

const effectiveTitle = computed(() => {
  if (props.language === 'zh') {
    return t('dictionary.tokenizer.removeEffectiveTitleZh');
  }
  if (props.language === 'ko') {
    return t('dictionary.tokenizer.removeEffectiveTitleKo');
  }
  return t('dictionary.tokenizer.removeEffectiveTitleJa');
});

const effectiveBody = computed(() => {
  if (props.language === 'zh') {
    return t('dictionary.tokenizer.removeEffectiveBodyZh');
  }
  if (props.language === 'ko') {
    return t('dictionary.tokenizer.removeEffectiveBodyKo');
  }
  return t('dictionary.tokenizer.removeEffectiveBodyJa');
});

const idleBody = computed(() => t('dictionary.tokenizer.removeIdleBody'));

const emit = defineEmits<{
  'update:open': [value: boolean];
  confirm: [];
}>();

const requestClose = () => {
  if (!props.isRemoving) {
    emit('update:open', false);
  }
};

const handleOpenChange = (value: boolean) => {
  if (!value && props.isRemoving) {
    return;
  }
  emit('update:open', value);
};
</script>
