<template>
  <div>
    <div class="mb-1.5 flex items-center justify-between gap-3">
      <h4 class="text-xs font-medium text-[var(--ok-text-secondary)]">已导入词典</h4>
      <button
        class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-xs font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:border-[var(--ok-border-emphasis)] disabled:text-[var(--ok-text-disabled)]"
        :disabled="isImporting"
        @click="pickAndImport"
      >
        <Plus class="size-3.5" aria-hidden="true" />
        {{ isImporting ? '导入中…' : '导入' }}
      </button>
    </div>

    <p v-if="error" class="mb-2 text-xs text-[var(--ok-danger)]" role="alert">{{ error }}</p>

    <p v-if="isLoading" class="py-1 text-xs text-[var(--ok-text-muted)]">加载中…</p>

    <p v-else-if="dictionaries.length === 0" class="py-1 text-xs text-[var(--ok-text-muted)]">
      尚未导入词典，点击右上角「导入」选择 Yomitan .zip 词典文件。
    </p>

    <ul v-else class="divide-y divide-[var(--ok-divider)]">
      <li v-for="dict in dictionaries" :key="dict.id" class="flex items-center gap-3 py-2">
        <BookOpen class="size-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <div class="truncate text-[13px] text-[var(--ok-text-primary)]" :title="dict.title">{{ dict.title }}</div>
          <div class="text-xs text-[var(--ok-text-muted)] tabular-nums">
            {{ dict.entryCount }} 词条<span v-if="dict.revision"> · {{ dict.revision }}</span>
          </div>
        </div>
        <label class="flex shrink-0 cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            class="h-4 w-4 accent-[var(--ok-brand)]"
            :checked="dict.enabled"
            :aria-label="`启用词典 ${dict.title}`"
            @change="(e) => setEnabled(dict.id, (e.target as HTMLInputElement).checked)"
          />
          <span class="text-xs text-[var(--ok-text-muted)]">启用</span>
        </label>
        <button
          class="shrink-0 cursor-pointer rounded-md px-1.5 py-1 text-xs text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-danger)]"
          :aria-label="`删除词典 ${dict.title}`"
          @click="remove(dict.id)"
        >
          删除
        </button>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import { BookOpen, Plus } from 'lucide-vue-next';
import { useDictionaries } from '../composables/useDictionaries.js';

const { dictionaries, isLoading, isImporting, error, load, pickAndImport, setEnabled, remove } = useDictionaries();

onMounted(() => {
  void load();
});
</script>
