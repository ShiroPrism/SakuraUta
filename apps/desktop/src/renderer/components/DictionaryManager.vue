<template>
  <div>
    <div class="mb-2 flex items-center justify-between">
      <span class="text-xs font-medium text-[var(--ok-text-secondary)]">已导入词典</span>
      <button
        class="shrink-0 cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-2.5 py-1 text-xs font-medium text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
        :disabled="isImporting"
        @click="pickAndImport"
      >
        {{ isImporting ? '导入中…' : '+ 导入 Yomitan 词典' }}
      </button>
    </div>

    <p v-if="error" class="mb-2 text-xs text-[var(--ok-danger)]">{{ error }}</p>

    <p v-if="isLoading" class="text-xs text-[var(--ok-text-muted)]">加载中…</p>

    <p v-else-if="dictionaries.length === 0" class="text-xs text-[var(--ok-text-muted)]">
      暂无词典，点击上方按钮导入 Yomitan .zip 词典。
    </p>

    <div v-else class="space-y-1.5">
      <div
        v-for="dict in dictionaries"
        :key="dict.id"
        class="flex items-center gap-2 rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-2"
      >
        <div class="min-w-0 flex-1">
          <div class="truncate text-sm text-[var(--ok-text-primary)]">{{ dict.title }}</div>
          <div class="text-[10px] text-[var(--ok-text-muted)]">
            {{ dict.entryCount }} 词条<span v-if="dict.revision"> · {{ dict.revision }}</span>
          </div>
        </div>
        <label class="flex shrink-0 cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            class="h-4 w-4 accent-[var(--ok-brand)]"
            :checked="dict.enabled"
            @change="(e) => setEnabled(dict.id, (e.target as HTMLInputElement).checked)"
          />
          <span class="text-[10px] text-[var(--ok-text-muted)]">启用</span>
        </label>
        <button
          class="shrink-0 cursor-pointer text-xs text-[var(--ok-text-muted)] transition-colors hover:text-[var(--ok-danger)]"
          @click="remove(dict.id)"
        >
          删除
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import { useDictionaries } from '../composables/useDictionaries.js';

const { dictionaries, isLoading, isImporting, error, load, pickAndImport, setEnabled, remove } = useDictionaries();

onMounted(() => {
  void load();
});
</script>
