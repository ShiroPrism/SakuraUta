<template>
  <aside
    class="flex h-full w-[280px] shrink-0 flex-col gap-3 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-3"
  >
    <!-- 面板标题「文件夹」已移除（侧栏导航已承担该标识）；展开/合上两枚 icon 功能挪到计数行右侧，
         与「N 个目录 · M 首」同行（0.41.3）。 -->
    <div class="flex flex-shrink-0 items-center gap-2">
      <span class="text-sm text-[var(--ok-text-muted)]">
        {{ t('library.folders.summary', { dirs: directoryCount, songs: songCount }) }}
      </span>
      <div class="ml-auto flex items-center gap-1">
        <button
          type="button"
          class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :title="t('library.folders.expandAll')"
          :aria-label="t('library.folders.expandAll')"
          @click="$emit('expandAll')"
        >
          <ChevronsUpDown class="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :title="t('library.folders.collapseAll')"
          :aria-label="t('library.folders.collapseAll')"
          @click="$emit('collapseAll')"
        >
          <ChevronsDownUp class="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div v-if="error" class="text-xs text-[var(--ok-danger)]">{{ error }}</div>
    <div v-else-if="isLoading && rows.length === 0" class="text-xs text-[var(--ok-text-muted)]">
      {{ t('common.loading') }}
    </div>
    <div v-else-if="rows.length === 0" class="text-xs text-[var(--ok-text-muted)]">
      {{ t('library.folders.emptyTree') }}
    </div>

    <!-- 目录名 16px 由继承得到（body 基准，别补 text-base——撞名史见 globals.css），计数 14px；
         与右栏歌曲列表（SongListPanel）同一批排版口径。 -->
    <ul
      v-else
      role="tree"
      :aria-label="t('library.folders.treeLabel')"
      ref="treeScrollRef"
      class="ok-scroll min-h-0 flex-1 overflow-y-auto"
    >
      <li
        v-for="row in rows"
        :key="row.node.id"
        role="treeitem"
        :aria-level="row.depth + 1"
        :aria-expanded="row.hasChildren ? row.isExpanded : undefined"
        :aria-selected="row.node.id === selectedId"
        :style="{ paddingLeft: `${8 + row.depth * 12}px` }"
        class="flex items-center gap-0.5 rounded-lg pr-1"
        :class="row.node.id === selectedId ? 'bg-[var(--ok-brand-subtle)]' : 'hover:bg-[var(--ok-control-hover)]'"
      >
        <!-- 箭头与主体是**两个并列按钮**（不是嵌套 button）：点箭头只切展开态、点主体只切选中 -->
        <button
          v-if="row.hasChildren"
          type="button"
          class="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--ok-text-muted)] transition-colors hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :aria-label="
            row.isExpanded
              ? t('library.folders.toggleCollapse', { name: row.node.name })
              : t('library.folders.toggleExpand', { name: row.node.name })
          "
          @click="$emit('toggle', row.node.id)"
        >
          <ChevronRight class="h-3.5 w-3.5 transition-transform" :class="{ 'rotate-90': row.isExpanded }" />
        </button>
        <span v-else class="h-5 w-5 shrink-0" aria-hidden="true"></span>

        <button
          type="button"
          class="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg pl-0.5 pr-1 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :class="row.node.id === selectedId ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-primary)]'"
          @click="$emit('select', row.node.id)"
        >
          <FolderOpen v-if="row.isExpanded" class="h-4 w-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
          <Folder v-else class="h-4 w-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate">{{ row.node.name }}</span>
          <span class="shrink-0 tabular-nums text-sm text-[var(--ok-text-muted)]">{{ row.node.songCount }}</span>
        </button>
      </li>
    </ul>
  </aside>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Folder, FolderOpen } from '@lucide/vue';

const { t } = useI18n();
import type { LibraryFolderRow } from '../composables/useLibraryFolders.js';
import { useScrollRestore } from '../composables/useScrollRestore.js';

interface Props {
  /** 展开态的**展平**行（`useLibraryFolders.rows`）：不用递归组件，一个 v-for 搞定。 */
  rows: LibraryFolderRow[];
  selectedId: string | null;
  isLoading: boolean;
  error: string;
  /** 目录总数（含根与未归属节点）。 */
  directoryCount: number;
  /** 曲库歌曲总数（左栏头的「M 首」，与右栏口径同源）。 */
  songCount: number;
}

defineProps<Props>();

defineEmits<{
  select: [id: string];
  toggle: [id: string];
  /** 批量操作：只改展开态，不动选中目录（选中归路由 query，由父级持有）。 */
  expandAll: [];
  collapseAll: [];
}>();

const treeScrollRef = ref<HTMLElement | null>(null);
useScrollRestore(treeScrollRef);
</script>
