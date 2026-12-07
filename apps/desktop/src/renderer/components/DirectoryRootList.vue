<template>
  <div class="min-w-0">
    <div class="mb-2 flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h4 class="text-[13px] font-medium text-[var(--ok-text-secondary)]">{{ title }}</h4>
        <p v-if="description" class="mt-0.5 text-xs leading-5 text-[var(--ok-text-muted)]">{{ description }}</p>
      </div>
      <Button
        variant="secondary"
        size="sm"
        :disabled="isRebuilding"
        :aria-label="t('settings.library.addDirAria', { title })"
        @click="onAdd"
      >
        <Plus class="size-3.5" aria-hidden="true" />
        {{ t('settings.library.addDir') }}
      </Button>
    </div>

    <div
      v-if="dirs.length > 0"
      class="overflow-hidden rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)]"
    >
      <ul class="divide-y divide-[var(--ok-divider)]">
        <li v-for="(dir, index) in dirs" :key="dir + index" class="flex items-center gap-3 px-3 py-2">
          <component :is="icon" class="size-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate text-[13px] text-[var(--ok-text-primary)]" :title="dir">
            {{ dir }}
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            :disabled="isRebuilding"
            :aria-label="t('settings.library.removeDirAria', { title, dir })"
            @click="requestRemove(index, dir)"
          >
            <X class="size-3.5" aria-hidden="true" />
          </Button>
        </li>
      </ul>
    </div>
    <p
      v-else
      class="rounded-lg border border-dashed border-[var(--ok-border)] px-3 py-3 text-xs text-[var(--ok-text-muted)]"
    >
      {{ emptyText }}
    </p>

    <Dialog :open="removeDialogOpen" @update:open="(value) => !value && closeRemoveDialog()">
      <DialogScrollContent class="my-0 gap-0 overflow-hidden p-0 sm:max-w-[460px]">
        <DialogHeader class="border-b border-[var(--ok-divider)] px-5 pb-4 pr-14 pt-5 text-left">
          <DialogTitle class="text-[15px] text-[var(--ok-text-primary)]">
            {{ t('settings.library.removeDirConfirmTitle') }}
          </DialogTitle>
          <DialogDescription class="mt-1 text-xs leading-5 text-[var(--ok-text-muted)]">
            {{ t('settings.library.removeDirConfirmDesc') }}
          </DialogDescription>
        </DialogHeader>
        <div class="px-5 py-4">
          <p class="break-all text-sm text-[var(--ok-text-secondary)]">
            {{ t('settings.library.removeDirConfirmBody', { dir: pendingRemove?.dir ?? '' }) }}
          </p>
        </div>
        <DialogFooter class="border-t border-[var(--ok-divider)] px-5 py-3.5 sm:flex-row sm:justify-end">
          <Button variant="secondary" size="sm" @click="closeRemoveDialog">
            {{ t('common.cancel') }}
          </Button>
          <Button variant="destructive" size="sm" :disabled="isRebuilding" @click="confirmRemove">
            <Trash2 class="size-3.5" aria-hidden="true" />
            {{ t('settings.library.removeDirConfirmButton') }}
          </Button>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, type Component } from 'vue';
import { useI18n } from 'vue-i18n';
import { Plus, Trash2, X } from '@lucide/vue';

import { Button } from './ui/button';
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from './ui/dialog';

interface Props {
  title: string;
  description?: string;
  dirs: string[];
  emptyText: string;
  icon: Component;
  isRebuilding: boolean;
  onAdd: () => void;
  onRemove: (index: number) => void;
}

const props = defineProps<Props>();

const { t } = useI18n();
const pendingRemove = ref<{ index: number; dir: string } | null>(null);
const removeDialogOpen = ref(false);

function requestRemove(index: number, dir: string): void {
  if (props.isRebuilding) {
    return;
  }
  pendingRemove.value = { index, dir };
  removeDialogOpen.value = true;
}

function closeRemoveDialog(): void {
  removeDialogOpen.value = false;
}

function confirmRemove(): void {
  const target = pendingRemove.value;
  if (!removeDialogOpen.value || !target || props.isRebuilding) {
    return;
  }
  removeDialogOpen.value = false;
  props.onRemove(target.index);
}
</script>
