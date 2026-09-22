<template>
  <div class="flex h-full min-h-0 gap-4 p-4">
    <!-- 左栏：曲库目录树（独立滚动，不与右栏联动） -->
    <FolderTreePanel
      :rows="rows"
      :selected-id="selectedId"
      :is-loading="isLoading"
      :error="error"
      :directory-count="directoryCount"
      :song-count="librarySongCount"
      @select="$emit('select', $event)"
      @toggle="$emit('toggle', $event)"
      @expand-all="$emit('expandAll')"
      @collapse-all="$emit('collapseAll')"
    />

    <!-- 右栏：当前目录的歌曲列表（递归口径，与左栏数字同源） -->
    <section class="flex min-h-0 min-w-0 flex-1 flex-col">
      <header class="mb-3 flex flex-shrink-0 items-baseline justify-between gap-3">
        <div class="flex min-w-0 items-baseline gap-2">
          <span class="truncate text-base font-semibold text-[var(--ok-text-primary)]">{{ breadcrumbLabel }}</span>
          <span
            v-if="breadcrumbAbsolutePath"
            class="truncate text-xs text-[var(--ok-text-muted)]"
            :title="breadcrumbAbsolutePath"
          >
            {{ breadcrumbAbsolutePath }}
          </span>
        </div>
        <span v-if="selectedNode" class="shrink-0 text-xs text-[var(--ok-text-muted)]">
          本层 {{ selectedNode.directCount }} 首 · 含子目录 {{ selectedNode.songCount }} 首
        </span>
      </header>

      <!-- 复用「歌曲」页的列表组件（虚拟滚动 / 筛选 / 封面懒加载 / 切目录回顶全沿用）。
           `initial-sort-field` 用「文件路径」：递归口径下子目录的歌才成块。
           本视图**没有**品牌填充主操作（「播放全部」明确不做）。 -->
      <SongListPanel
        :songs="selectedSongs"
        :total-file-size="selectedTotalSize"
        :is-loading="isLoading"
        :error="error"
        :playing-song-id="playingSongId"
        :empty-hint="emptyHint"
        :initial-sort-field="'path'"
        @play="$emit('play', $event)"
        @refresh="$emit('refresh')"
      />
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import FolderTreePanel from '../components/FolderTreePanel.vue';
import SongListPanel from '../components/SongListPanel.vue';
import type { LibraryFolderNode, LibraryFolderRow } from '../composables/useLibraryFolders.js';
import type { SongMeta } from '../composables/useSongList.js';

interface Props {
  rows: LibraryFolderRow[];
  selectedId: string | null;
  selectedNode: LibraryFolderNode | null;
  /** 选中目录**子树**内的全部歌曲（左栏数字与右栏列表长度同源）。 */
  selectedSongs: SongMeta[];
  selectedTotalSize: number;
  emptyHint?: string;
  directoryCount: number;
  librarySongCount: number;
  isLoading: boolean;
  error: string;
  playingSongId: string | null;
}

const props = defineProps<Props>();

defineEmits<{
  select: [id: string];
  toggle: [id: string];
  expandAll: [];
  collapseAll: [];
  play: [song: SongMeta];
  refresh: [];
}>();

/** 面包屑主文案 = 相对路径（根与未归属只有名字）。绝对路径作次级 / hover 提示。 */
const breadcrumbLabel = computed(() => {
  const node = props.selectedNode;
  if (!node) {
    return '未选择目录';
  }
  return node.relativePath || node.name;
});

const breadcrumbAbsolutePath = computed(() => props.selectedNode?.absolutePath ?? '');
</script>
