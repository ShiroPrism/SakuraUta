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
            @click="onRemove(index)"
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
  </div>
</template>

<script setup lang="ts">
import type { Component } from 'vue';
import { useI18n } from 'vue-i18n';
import { Plus, X } from '@lucide/vue';

import { Button } from './ui/button';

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

defineProps<Props>();

const { t } = useI18n();
</script>
