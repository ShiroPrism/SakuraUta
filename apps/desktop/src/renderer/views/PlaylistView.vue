<template>
  <!-- 顶层拓扑与「文件夹」页 FoldersView **同构**：`flex h-full min-h-0 gap-4 p-4` + 左侧面板壳
       + 右侧 section。容器自身不出滚动条 —— 只有左右两块**内部**滚动，页面级永远没有空白滚动区。 -->
  <div class="flex h-full min-h-0 gap-4 p-4">
    <!-- 左：在线歌单列表（面板壳 / 内部滚动，形制对齐 FolderTreePanel） -->
    <PlaylistListPanel
      :playlists="playlists"
      :selected-id="selectedId"
      :is-loading="isLoadingList"
      :error="error"
      :total-tracks="totalTracks"
      @select="onSelect"
      @refresh="onRefresh"
    />

    <!-- 右：当前歌单（hero 头部固定 + 曲目虚拟列表复用 SongListPanel 的远程变体） -->
    <section class="flex min-h-0 min-w-0 flex-1 flex-col">
      <!-- 一个在线歌单都没有：整块给引导（左侧同步显示短提示）。 -->
      <div
        v-if="playlists.length === 0"
        class="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-[var(--ok-text-muted)]"
      >
        <ListMusic class="h-8 w-8" aria-hidden="true" />
        <p class="text-sm leading-6">
          还没有在线歌单。去「导入」粘贴歌单链接，选择「仅保存在线」即可建立，歌词会进入搜索。
        </p>
      </div>

      <template v-else-if="detail">
        <!-- hero 头部：封面 128px + 歌名 24px（展示档）+ 平台/曲目数/同步时间 + 描述 + 同步/下载动作。
             固定不滚动（列表只在自己的滚动区里滚）。 -->
        <header class="mb-4 flex flex-shrink-0 items-start gap-5 px-1">
          <img
            v-if="detail.playlist.coverUrl"
            :src="getPlaylistCoverUrl(detail.playlist.rowId)"
            alt=""
            class="h-32 w-32 shrink-0 rounded-[10px] border border-[var(--ok-border)] object-cover"
          />
          <span
            v-else
            class="flex h-32 w-32 shrink-0 items-center justify-center rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)]"
          >
            <ListMusic class="h-8 w-8 text-[var(--ok-text-muted)]" aria-hidden="true" />
          </span>

          <div class="min-w-0 flex-1 py-1">
            <h2 class="truncate text-2xl font-semibold text-[var(--ok-text-primary)]">
              {{ detail.playlist.name }}
            </h2>
            <p class="mt-1.5 text-sm tabular-nums text-[var(--ok-text-muted)]">
              {{ platformLabel(detail.playlist.provider) }} · {{ detail.playlist.trackCount }} 首 · 上次同步
              {{ formatSyncedAt(detail.playlist.lastSyncedAt) }}
            </p>
            <p v-if="detail.playlist.description" class="mt-2 line-clamp-2 text-sm text-[var(--ok-text-secondary)]">
              {{ detail.playlist.description }}
            </p>

            <!-- 同步 / 下载（ADR-0042）：手动触发；进度复用导入/下载两条状态源。 -->
            <div class="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ok-border-strong)] bg-[var(--ok-surface-3)] px-3.5 py-1.5 text-sm font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-active)] disabled:cursor-not-allowed disabled:bg-transparent disabled:text-[var(--ok-text-disabled)]"
                :disabled="isSyncing"
                title="重新拉取歌单信息与曲目列表；已有歌词不覆盖"
                @click="onSync"
              >
                <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': isSyncing }" />
                {{ isSyncing ? '同步中…' : '同步' }}
              </button>
              <button
                type="button"
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ok-border-strong)] bg-[var(--ok-surface-3)] px-3.5 py-1.5 text-sm font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-active)] disabled:cursor-not-allowed disabled:bg-transparent disabled:text-[var(--ok-text-disabled)]"
                :disabled="downloadRunning"
                title="把歌词已收的曲目下载为本地音乐库文件（音频 + .lrc）"
                @click="onDownloadAll"
              >
                <Download class="h-4 w-4" />
                下载全部
              </button>
              <span v-if="downloadRunning" class="text-xs tabular-nums text-[var(--ok-text-muted)]">
                下载中 {{ downloadStatus?.completed ?? 0 }}/{{ downloadStatus?.total ?? 0 }}
                <template v-if="(downloadStatus?.failed ?? 0) > 0">（失败 {{ downloadStatus?.failed }}）</template>
                <template v-if="downloadStatus?.currentTitle"> · {{ downloadStatus.currentTitle }}</template>
              </span>
              <span v-else-if="downloadStatus?.state === 'failed'" class="text-xs text-[var(--ok-danger)]">
                {{ downloadStatus.error || '下载失败' }}
              </span>
            </div>
          </div>
        </header>

        <!-- 曲目表：复用「歌曲」/「文件夹」的虚拟列表组件（远程变体）。
             `context-key` 传选中歌单 id ⇒ 切歌单显式回顶（不依赖数据换引用，见 change-log/0.41.2）。 -->
        <SongListPanel
          variant="remote"
          class="min-h-0"
          :songs="rows"
          :total-file-size="0"
          :is-loading="isLoadingDetail"
          error=""
          :playing-song-id="playingSongId"
          :empty-hint="'这个歌单还没有曲目。试试右上角的「同步」，或稍后重试。'"
          :context-key="String(selectedId ?? '')"
          @play="onPlaySong($event.songId)"
          @refresh="onRefresh"
        >
          <!-- 行尾逐曲「下载」：SongListPanel 只给格子，动作由本视图注入。
               禁用口径沿用旧详情：已下载为本地 / 无时间轴歌词 / 下载任务进行中。 -->
          <template #row-action="{ song }">
            <button
              type="button"
              class="inline-flex cursor-pointer items-center justify-center rounded-lg border border-[var(--ok-border)] p-1.5 text-[var(--ok-text-secondary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-brand-subtle)] hover:text-[var(--ok-brand-text)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
              :disabled="isDownloadDisabled(song.songId)"
              :title="downloadTitle(song.songId)"
              :aria-label="`下载 ${song.title} 到本地`"
              @click="onDownloadSong(song.songId)"
            >
              <Download class="h-3.5 w-3.5" />
            </button>
          </template>
        </SongListPanel>
      </template>

      <!-- 有歌单但详情尚未就绪（首次自动选中 / 详情失败）：给一句状态，不留空白。 -->
      <div v-else class="flex flex-1 items-center justify-center text-sm text-[var(--ok-text-muted)]">
        {{ error || '加载中…' }}
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Download, ListMusic, RefreshCw } from '@lucide/vue';
import PlaylistListPanel from '../components/PlaylistListPanel.vue';
import SongListPanel from '../components/SongListPanel.vue';
import { getPlaylistCoverUrl } from '../utils/coverUrl.js';
import { formatSyncedAt, platformLabel } from '../utils/remotePlaylistDisplay.js';
import type { SongListRow } from '../composables/useSongList.js';
import type {
  RemoteDownloadStatus,
  RemotePlaylistDetail,
  RemotePlaylistDetailTrack,
  RemotePlaylistSummary
} from '@shared/types/remote.js';

interface Props {
  playlists: RemotePlaylistSummary[];
  detail: RemotePlaylistDetail | null;
  selectedId: number | null;
  isLoadingList: boolean;
  isLoadingDetail: boolean;
  error: string;
  downloadStatus: RemoteDownloadStatus | null;
  isSyncing: boolean;
  playingSongId: string | null;
  onSelect: (playlistId: number | null) => void;
  onRefresh: () => void;
  onSync: () => void;
  onDownloadAll: () => void;
  onDownloadSong: (songId: string) => void;
  onPlaySong: (songId: string) => void;
}

const props = defineProps<Props>();

const downloadRunning = computed(() => props.downloadStatus?.state === 'running');

/** 左栏头的「M 首」：全部歌单 `trackCount` 之和（列表口径，与头「N 个歌单」同行）。 */
const totalTracks = computed(() =>
  props.playlists.reduce((sum, item) => sum + (Number.isFinite(item.trackCount) ? item.trackCount : 0), 0)
);

/**
 * 远程曲目 → `SongListPanel` 行：**展示态映射只在这里一份**。
 * 曲库专属字段（fileSize / modifiedAt / 路径）在远程变体不显示，给零值即可；
 * 歌词/音频/缓存三列读 `remote`（面板不引入远程领域类型）。
 */
const rows = computed<SongListRow[]>(() =>
  (props.detail?.tracks ?? []).map((track) => ({
    songId: track.songId,
    title: track.title,
    artist: track.artists.join('、') || '未知艺人',
    album: track.album ?? '',
    hasCover: Boolean(track.coverPicId),
    fileSize: 0,
    modifiedAt: 0,
    duration: Number.isFinite(track.durationMs) ? Math.round(track.durationMs / 1000) : 0,
    rootPath: null,
    relativeDir: null,
    dirPath: '',
    remote: {
      lyric: track.lyricState === 'ok' ? 'ok' : track.lyricState === 'untimed' ? 'untimed' : 'missing',
      audio: track.localSongId ? 'local' : track.playable ? 'online' : 'unavailable',
      cache: track.cacheState
    }
  }))
);

/** 行尾下载按钮的状态判据回查原曲目（`rows` 已丢弃 localSongId/lyricState 的原始语义）。 */
const trackBySongId = computed(() => {
  const map = new Map<string, RemotePlaylistDetailTrack>();
  for (const track of props.detail?.tracks ?? []) {
    map.set(track.songId, track);
  }
  return map;
});

const isDownloadDisabled = (songId: string): boolean => {
  const track = trackBySongId.value.get(songId);
  if (!track) {
    return true;
  }
  return Boolean(track.localSongId) || track.lyricState !== 'ok' || downloadRunning.value;
};

const downloadTitle = (songId: string): string => {
  const track = trackBySongId.value.get(songId);
  if (!track) {
    return '下载到本地';
  }
  if (track.localSongId) {
    return '已下载为本地';
  }
  if (track.lyricState !== 'ok') {
    return '无歌词的曲目不会下载（落盘后不入库）';
  }
  return '下载到本地';
};
</script>
