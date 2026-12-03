<template>
  <!-- 左栏形制与「文件夹」页的 `FolderTreePanel` **同构**（面板壳 / 计数行 / 内部滚动 / 选中洗层）：
       w-[280px]、圆角边框面板、p-3、计数行右侧一枚 icon 动作、`ok-scroll` 内部滚动。
       顶部文案是「N 个歌单 · M 首」，动作是「刷新列表」（在线歌单需手动/进入重取）。 -->
  <aside
    class="playlist-rail flex h-full shrink-0 flex-col gap-2 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-2.5"
  >
    <div class="flex flex-shrink-0 items-center gap-2">
      <span class="text-xs tabular-nums text-[var(--ok-text-muted)]">
        {{ t('playlists.rail.summary', { playlists: playlists.length, tracks: totalTracks }) }}
      </span>
      <div class="ml-auto flex items-center gap-1">
        <button
          type="button"
          class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
          :disabled="isLoading"
          :title="t('playlists.rail.refreshList')"
          :aria-label="t('playlists.rail.refreshList')"
          @click="$emit('refresh')"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': isLoading }" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div v-if="error" class="text-xs text-[var(--ok-danger)]">{{ error }}</div>
    <div v-else-if="isLoading && playlists.length === 0" class="text-xs text-[var(--ok-text-muted)]">
      {{ t('common.loading') }}
    </div>
    <div v-else-if="playlists.length === 0" class="px-1 text-xs text-[var(--ok-text-muted)]">
      {{ t('playlists.rail.empty') }}
    </div>

    <!-- 行 = 封面缩略图 + 歌名（16px，继承 body 基准）+ 平台·曲目数·同步时间（14px）。
         封面是真实内容（ADR-0014 允许真实图片），据此与「文件夹」的纯图标行区分。 -->
    <ul v-else class="ok-scroll min-h-0 flex-1 overflow-y-auto">
      <li v-for="item in playlists" :key="item.rowId">
        <button
          type="button"
          class="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
          :class="item.rowId === selectedId ? 'bg-[var(--ok-brand-subtle)]' : 'hover:bg-[var(--ok-control-hover)]'"
          :aria-current="item.rowId === selectedId ? 'true' : undefined"
          @click="$emit('select', item.rowId)"
        >
          <img
            v-if="item.coverUrl"
            :src="getPlaylistCoverUrl(item.rowId)"
            alt=""
            loading="lazy"
            class="h-10 w-10 shrink-0 rounded-md border border-[var(--ok-border)] object-cover"
          />
          <span
            v-else
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[var(--ok-border)] bg-[var(--ok-surface-2)]"
          >
            <ListMusic class="h-4 w-4 text-[var(--ok-text-muted)]" aria-hidden="true" />
          </span>
          <span class="min-w-0 flex-1">
            <span
              class="block truncate"
              :class="item.rowId === selectedId ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-primary)]'"
            >
              {{ item.name }}
            </span>
            <span class="mt-px block truncate text-xs text-[var(--ok-text-muted)]">
              {{
                t('playlists.rail.rowMeta', {
                  platform: platformLabel(item.provider),
                  count: item.trackCount,
                  time: formatSyncedAt(item.lastSyncedAt)
                })
              }}
            </span>
          </span>
        </button>
      </li>
    </ul>
  </aside>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { ListMusic, RefreshCw } from '@lucide/vue';

const { t } = useI18n();
import { getPlaylistCoverUrl } from '../utils/coverUrl.js';
import { formatSyncedAt, platformLabel } from '../utils/remotePlaylistDisplay.js';
import type { RemotePlaylistSummary } from '@shared/types/remote.js';

interface Props {
  playlists: RemotePlaylistSummary[];
  selectedId: number | null;
  isLoading: boolean;
  error: string;
  /** 全部歌单的曲目总数（左栏头「M 首」；各歌单 `trackCount` 之和，与右栏口径同源）。 */
  totalTracks: number;
}

defineProps<Props>();

defineEmits<{
  select: [id: number];
  refresh: [];
}>();
</script>

<style scoped>
/* 最小窗口（900px）下把左栏从 280px 收到 220px，给右侧详情保留可读宽度；
   宽屏仍维持与「文件夹」页同构的 280px 面板。 */
.playlist-rail {
  width: clamp(220px, 24vw, 280px);
}
</style>
