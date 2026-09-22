<template>
  <aside class="flex h-full w-[260px] shrink-0 flex-col gap-3">
    <div class="flex items-baseline justify-between gap-2 px-1">
      <span class="text-sm font-medium text-[var(--ok-text-primary)]">文件夹</span>
      <span class="text-[11px] text-[var(--ok-text-muted)]">{{ directoryCount }} 个目录 · {{ songCount }} 首</span>
    </div>

    <div v-if="error" class="px-1 text-xs text-[var(--ok-danger)]">{{ error }}</div>
    <div v-else-if="isLoading && rows.length === 0" class="px-1 text-xs text-[var(--ok-text-muted)]">加载中...</div>
    <div v-else-if="rows.length === 0" class="px-1 text-xs text-[var(--ok-text-muted)]">暂无曲库目录</div>

    <ul v-else role="tree" aria-label="曲库目录树" class="ok-scroll min-h-0 flex-1 overflow-y-auto">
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
          :aria-label="`${row.isExpanded ? '折叠' : '展开'} ${row.node.name}`"
          @click="$emit('toggle', row.node.id)"
        >
          <ChevronRight class="h-3.5 w-3.5 transition-transform" :class="{ 'rotate-90': row.isExpanded }" />
        </button>
        <span v-else class="h-5 w-5 shrink-0" aria-hidden="true"></span>

        <button
          type="button"
          class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg py-1 pl-0.5 pr-1 text-left text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :class="row.node.id === selectedId ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-primary)]'"
          @click="$emit('select', row.node.id)"
        >
          <FolderOpen
            v-if="row.isExpanded"
            class="h-3.5 w-3.5 shrink-0 text-[var(--ok-text-muted)]"
            aria-hidden="true"
          />
          <Folder v-else class="h-3.5 w-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate">{{ row.node.name }}</span>
          <span class="shrink-0 tabular-nums text-[11px] text-[var(--ok-text-muted)]">{{ row.node.songCount }}</span>
        </button>
      </li>
    </ul>
  </aside>
</template>

<script setup lang="ts">
import { ChevronRight, Folder, FolderOpen } from '@lucide/vue';
import type { LibraryFolderRow } from '../composables/useLibraryFolders.js';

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
}>();
</script>
