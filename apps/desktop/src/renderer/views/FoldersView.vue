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
      <!-- 头部三段的**空间归属是显式契约**，别随手改 class ——
           ① 标题：`shrink-0` + `max-w-[40%]`，宽度只取决于自己的文案，**永不被路径挤压**，
              并给自己封顶，防止超长名字把路径挤没；
           ② 绝对路径：`min-w-0 flex-1`，专职**吸收剩余空间**并以省略号收尾（完整值在 title 里），
              所以它的起点只随标题长度变化，不随自己文案变化；
           ③ 计数：`shrink-0 max-w-[45%]` + 右锚定，自己不让位也不溢出。
           三者上限合计 ≤85%，⇒ 路径永远拿得到一份最小宽度，整行不会溢出、也不会把谁压到 0 宽。
           ⚠️ `truncate` 只负责"超出显示省略号"，**不负责阻止自己被 flex 收缩**；缺了 `min-w-0`
           或 `shrink-0`，两个 truncate 兄弟就会按比例互相压缩 —— 表现是"别人的文案一变，
           自己的省略号位置就跟着跳"。 -->
      <header class="flex flex-shrink-0 items-baseline justify-between gap-3">
        <div class="flex min-w-0 flex-1 items-baseline gap-2">
          <!-- 16px 由继承得到（html/body 基准就是 16px），**不要**补 `text-base`：
               0.33.4 前它会被 `--color-base` 撞名成 `color: var(--ok-base)`（= 页面底色），
               把标题涂成与背景同色。撞名已在本轮修掉，但这里没必要再去踩那个名字。 -->
          <span class="max-w-[40%] shrink-0 truncate font-semibold text-[var(--ok-text-primary)]">{{
            breadcrumbLabel
          }}</span>
          <span
            v-if="breadcrumbAbsolutePath"
            class="min-w-0 flex-1 truncate text-xs text-[var(--ok-text-muted)]"
            :title="breadcrumbAbsolutePath"
          >
            {{ breadcrumbAbsolutePath }}
          </span>
        </div>
        <span v-if="selectedNode" class="max-w-[45%] shrink-0 truncate text-xs text-[var(--ok-text-muted)]">
          {{ t('library.folders.selectedCount', { direct: selectedNode.directCount, total: selectedNode.songCount }) }}
        </span>
      </header>

      <!-- 复用「音乐库」页的列表组件（虚拟滚动 / 筛选 / 封面懒加载全沿用）。
           排序不传 `initial-sort-field` ⇒ 用缺省的「默认排序」（列表原始顺序 = 首次入库顺序），与「音乐库」页一致。
           `context-key` 传选中目录 id：**切目录回顶由它显式驱动** —— 不能再依赖"数据数组换引用"
           （后台刷新也会换引用，会把滚动弹回顶部，见 change-log/0.41.2）。
           本视图**没有**品牌填充主操作（「播放全部」明确不做）。 -->
      <SongListPanel
        :songs="selectedSongs"
        :total-file-size="selectedTotalSize"
        :is-loading="isLoading"
        :error="error"
        :playing-song-id="playingSongId"
        :empty-hint="emptyHint"
        :context-key="selectedId ?? ''"
        @play="$emit('play', $event)"
        @refresh="$emit('refresh')"
      />
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import FolderTreePanel from '../components/FolderTreePanel.vue';
import SongListPanel from '../components/SongListPanel.vue';
import type { LibraryFolderNode, LibraryFolderRow } from '../composables/useLibraryFolders.js';
import type { SongMeta } from '../composables/useSongList.js';
import type { SongListPlayPayload } from '../utils/playbackQueue.js';

const { t } = useI18n();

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
  play: [payload: SongListPlayPayload];
  refresh: [];
}>();

/** 面包屑主文案 = 相对路径（根与未归属只有名字）。绝对路径作次级 / hover 提示。 */
const breadcrumbLabel = computed(() => {
  const node = props.selectedNode;
  if (!node) {
    return t('library.folders.noSelection');
  }
  return node.relativePath || node.name;
});

const breadcrumbAbsolutePath = computed(() => props.selectedNode?.absolutePath ?? '');
</script>
