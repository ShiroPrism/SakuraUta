<template>
  <SettingsSectionFrame title="词典" description="管理释义查询与分词使用的词典资源。">
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">释义词典</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          导入 Yomitan .zip 词典后，点击歌词或统计里的单词即可查看释义。
        </p>
      </header>
      <div class="px-5 pt-4 pb-5">
        <DictionaryManager />
      </div>
    </section>

    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">分词词典</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          决定歌词如何被切分。切换日语 / 中文词典后需重建一次索引，重建前查询仍按当前生效词典工作。
        </p>
      </header>
      <div class="px-5 pt-4 pb-5">
        <TokenizerDictionaryPanel
          :is-rebuilding="isRebuilding"
          :is-indexing="isIndexing"
          :last-index-error="lastIndexError"
          :on-rebuild-library-index="onRebuildLibraryIndex"
        />
      </div>
    </section>
  </SettingsSectionFrame>
</template>

<script setup lang="ts">
import DictionaryManager from '../DictionaryManager.vue';
import TokenizerDictionaryPanel from '../TokenizerDictionaryPanel.vue';
import SettingsSectionFrame from './SettingsSectionFrame.vue';

interface Props {
  isRebuilding: boolean;
  isIndexing: boolean;
  lastIndexError: string;
  onRebuildLibraryIndex: () => void;
}

defineProps<Props>();
</script>
