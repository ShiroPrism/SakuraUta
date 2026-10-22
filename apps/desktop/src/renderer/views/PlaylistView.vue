<template>
  <!-- 顶层拓扑与「文件夹」页 FoldersView **同构**：`flex h-full min-h-0 gap-4 p-4` + 左侧面板壳
       + 右侧 section。容器自身不出滚动条 —— 只有左右两块**内部**滚动，页面级永远没有空白滚动区。
       页面身份与账号动作收进右栏内容壳的顶行，不再占一整条全宽页头。 -->
  <div class="flex h-full min-h-0 gap-4 p-4">
    <PlaylistListPanel
      :playlists="playlists"
      :selected-id="selectedId"
      :is-loading="isLoadingList"
      :error="error"
      :total-tracks="totalTracks"
      @select="onSelect"
      @refresh="onRefresh"
    />

    <section
      class="playlist-detail-shell flex min-h-0 min-w-0 flex-1 flex-col rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]"
    >
      <OnlinePlaylistPageHeader
        class="h-10 shrink-0 border-b border-[var(--ok-divider)] px-3"
        :account-state="accountState"
        :avatar-src="avatarSrc"
        @open-login="onOpenLoginDialog"
        @open-import="onOpenImportDialog"
      />

      <div
        v-if="playlists.length === 0"
        class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"
      >
        <span
          class="flex size-12 items-center justify-center rounded-[10px] bg-[var(--ok-surface-2)] text-[var(--ok-text-muted)]"
        >
          <ListMusic class="h-6 w-6" aria-hidden="true" />
        </span>
        <div class="space-y-1">
          <p class="text-sm font-medium text-[var(--ok-text-primary)]">还没有在线歌单</p>
          <p class="max-w-[360px] text-sm leading-6 text-[var(--ok-text-muted)]">
            点击右上角「添加在线歌单」，粘贴网易云歌单链接即可建立，歌词会进入搜索。
          </p>
        </div>
      </div>

      <template v-else-if="detail">
        <div
          class="playlist-detail-header flex flex-shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--ok-divider)] px-3 py-2.5"
        >
          <div class="min-w-0 flex flex-1 items-center gap-4">
            <img
              v-if="detail.playlist.coverUrl"
              :src="getPlaylistCoverUrl(detail.playlist.rowId)"
              alt=""
              class="h-16 w-16 shrink-0 rounded-[8px] border border-[var(--ok-border)] object-cover"
            />
            <span
              v-else
              class="flex h-16 w-16 shrink-0 items-center justify-center rounded-[8px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)]"
            >
              <ListMusic class="h-6 w-6 text-[var(--ok-text-muted)]" aria-hidden="true" />
            </span>

            <div class="min-w-0 flex-1">
              <h2 class="truncate text-2xl font-semibold text-[var(--ok-text-primary)]">
                {{ detail.playlist.name }}
              </h2>
              <p class="mt-1 text-sm tabular-nums text-[var(--ok-text-muted)]">
                {{ platformLabel(detail.playlist.provider) }} · {{ detail.playlist.trackCount }} 首 · 上次同步
                {{ formatSyncedAt(detail.playlist.lastSyncedAt) }}
              </p>
              <p v-if="detail.playlist.description" class="mt-1 line-clamp-1 text-sm text-[var(--ok-text-secondary)]">
                {{ detail.playlist.description }}
              </p>
            </div>
          </div>

          <div class="playlist-detail-actions flex shrink-0 items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              :disabled="actionBusy"
              title="重新拉取歌单信息与曲目列表；已有歌词不覆盖"
              @click="onSync"
            >
              <RefreshCw :class="{ 'animate-spin': isSyncing }" />
              {{ isSyncing ? '同步中…' : '同步' }}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              :disabled="actionBusy"
              title="把歌词已收的曲目下载为本地音乐库文件（音频 + .lrc）"
              @click="onDownloadAll"
            >
              <Download />
              下载全部
            </Button>
            <Button
              variant="secondary"
              size="sm"
              class="text-[var(--ok-danger)]"
              :disabled="actionBusy"
              :aria-label="`删除歌单 ${detail.playlist.name}`"
              @click="openDeleteDialog"
            >
              <Trash2 />
              {{ isDeleting ? '删除中…' : '删除' }}
            </Button>
          </div>
        </div>

        <div
          v-if="deleteError && !deleteDialogOpen"
          class="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--ok-divider)] px-4 py-2"
          role="alert"
        >
          <span class="min-w-0 truncate text-xs text-[var(--ok-danger)]">{{ deleteError }}</span>
          <button
            type="button"
            class="shrink-0 text-xs text-[var(--ok-text-muted)] hover:text-[var(--ok-text-primary)]"
            @click="onClearDeleteError"
          >
            关闭
          </button>
        </div>

        <div
          v-if="downloadRunning || downloadStatus?.state === 'failed'"
          class="flex shrink-0 items-center gap-2 border-b border-[var(--ok-divider)] px-4 py-2"
        >
          <span v-if="downloadRunning" class="truncate text-xs tabular-nums text-[var(--ok-text-muted)]">
            下载中 {{ downloadStatus?.completed ?? 0 }}/{{ downloadStatus?.total ?? 0 }}
            <template v-if="(downloadStatus?.failed ?? 0) > 0">（失败 {{ downloadStatus?.failed }}）</template>
            <template v-if="downloadStatus?.currentTitle"> · {{ downloadStatus.currentTitle }}</template>
          </span>
          <span v-else class="truncate text-xs text-[var(--ok-danger)]">
            {{ downloadStatus?.error || '下载失败' }}
          </span>
        </div>

        <SongListPanel
          variant="remote"
          class="min-h-0 flex-1"
          :songs="rows"
          :total-file-size="0"
          :is-loading="isLoadingDetail"
          error=""
          :playing-song-id="playingSongId"
          :empty-hint="'这个歌单还没有曲目。试试右上角的「同步」，或稍后重试。'"
          :context-key="String(selectedId ?? '')"
          @play="onPlaySong($event)"
          @refresh="onRefresh"
        >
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

      <div v-else class="flex flex-1 items-center justify-center text-sm text-[var(--ok-text-muted)]">
        {{ error || '加载中…' }}
      </div>
    </section>

    <AddOnlinePlaylistDialog
      :open="importDialogOpen"
      :account="account"
      :url="importUrl"
      :preview="importPreview"
      :online-progress="dialogProgress"
      :link-error="linkError"
      :is-loading-preview="isLoadingPreview"
      :is-starting="isStarting"
      :is-running="isImportRunning"
      :request-started="requestStarted"
      @update:open="onImportDialogOpenChange"
      @update:url="onImportUrlChange"
      @submit-link="onSubmitLink"
      @request-login="onSwitchToLoginDialog"
      @cancel="onCancelImport"
    />

    <NeteaseLoginDialog
      :open="loginDialogOpen"
      :account="account"
      :online-progress="dialogProgress"
      :is-running="isImportRunning"
      @import-started="onAccountImportStarted"
      @update:open="onLoginDialogOpenChange"
      @cancel="onCancelImport"
    />

    <DeleteOnlinePlaylistDialog
      :open="deleteDialogOpen"
      :playlist-name="deleteTarget?.name ?? ''"
      :is-deleting="isDeleting"
      :error="deleteError"
      @update:open="onDeleteDialogOpenChange"
      @confirm="confirmDelete"
    />

    <OnlinePlaylistTaskStatus
      :progress="onlineProgress"
      :error="importError"
      @cancel="onCancelImport"
      @dismiss="onDismissTask"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Download, ListMusic, RefreshCw, Trash2 } from '@lucide/vue';
import PlaylistListPanel from '../components/PlaylistListPanel.vue';
import SongListPanel from '../components/SongListPanel.vue';
import OnlinePlaylistPageHeader from '../components/playlists/OnlinePlaylistPageHeader.vue';
import OnlinePlaylistTaskStatus from '../components/playlists/OnlinePlaylistTaskStatus.vue';
import AddOnlinePlaylistDialog from '../components/playlists/AddOnlinePlaylistDialog.vue';
import NeteaseLoginDialog from '../components/playlists/NeteaseLoginDialog.vue';
import DeleteOnlinePlaylistDialog from '../components/playlists/DeleteOnlinePlaylistDialog.vue';
import { Button } from '../components/ui/button';
import { getPlaylistCoverUrl } from '../utils/coverUrl.js';
import { formatSyncedAt, platformLabel } from '../utils/remotePlaylistDisplay.js';
import type { SongListRow } from '../composables/useSongList.js';
import type { SongListPlayPayload } from '../utils/playbackQueue.js';
import type { NeteaseAccountController } from '../composables/useNeteaseAccount.js';
import type { ImportPreview, OnlineImportProgress } from '../composables/useImport.js';
import type { NeteaseAccountState } from '../composables/useOnlinePlaylistEntry.js';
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
  isDeleting: boolean;
  deleteError: string;
  deleteDialogOpen: boolean;
  playingSongId: string | null;
  account: NeteaseAccountController;
  accountState: NeteaseAccountState;
  avatarSrc: string;
  loginDialogOpen: boolean;
  importDialogOpen: boolean;
  importUrl: string;
  importPreview: ImportPreview | null;
  dialogProgress: OnlineImportProgress | null;
  onlineProgress: OnlineImportProgress | null;
  importError: string;
  linkError: string;
  isLoadingPreview: boolean;
  isStarting: boolean;
  isImportRunning: boolean;
  requestStarted: boolean;
  onSelect: (playlistId: number | null) => void;
  onRefresh: () => void;
  onSync: () => void;
  onDownloadAll: () => void;
  onDownloadSong: (songId: string) => void;
  onDeletePlaylist: (playlistId: number) => Promise<boolean>;
  onClearDeleteError: () => void;
  onPlaySong: (payload: SongListPlayPayload) => void;
  onOpenLoginDialog: () => void;
  onOpenImportDialog: () => void;
  onOpenDeleteDialog: () => void;
  onSubmitLink: () => void;
  onAccountImportStarted: () => void;
  onCancelImport: () => void;
  onDismissTask: () => void;
  onLoginDialogOpenChange: (value: boolean) => void;
  onImportDialogOpenChange: (value: boolean) => void;
  onDeleteDialogOpenChange: (value: boolean) => void;
  onSwitchToLoginDialog: () => void;
  onImportUrlChange: (value: string) => void;
}

const props = defineProps<Props>();

const onLoginDialogOpenChange = (value: boolean) => props.onLoginDialogOpenChange(value);
const onImportDialogOpenChange = (value: boolean) => props.onImportDialogOpenChange(value);
const onSwitchToLoginDialog = () => props.onSwitchToLoginDialog();
const onImportUrlChange = (value: string) => props.onImportUrlChange(value);
const onSubmitLink = () => props.onSubmitLink();
const onAccountImportStarted = () => props.onAccountImportStarted();
const onCancelImport = () => props.onCancelImport();
const onDismissTask = () => props.onDismissTask();
const onOpenLoginDialog = () => props.onOpenLoginDialog();
const onOpenImportDialog = () => props.onOpenImportDialog();
const onDeleteDialogOpenChange = (value: boolean) => props.onDeleteDialogOpenChange(value);

const downloadRunning = computed(() => props.downloadStatus?.state === 'running');
const actionBusy = computed(() => props.isDeleting || props.isSyncing || downloadRunning.value);
const deleteTarget = ref<{ rowId: number; name: string } | null>(null);

const openDeleteDialog = () => {
  deleteTarget.value = props.detail ? { rowId: props.detail.playlist.rowId, name: props.detail.playlist.name } : null;
  props.onOpenDeleteDialog();
};

const confirmDelete = async () => {
  const target = deleteTarget.value;
  if (!target || props.isDeleting) {
    return;
  }
  const deleted = await props.onDeletePlaylist(target.rowId);
  if (deleted) {
    props.onDeleteDialogOpenChange(false);
  }
};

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
  return Boolean(track.localSongId) || track.lyricState !== 'ok' || actionBusy.value;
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

<style scoped>
/* 详情壳自己判断可用宽度：视口断点会被 72px 侧栏与左栏偏差放大。
   容器窄到放不下标题 + 三个动作时，让动作整行换到第二行，标题不再被挤成省略号。 */
.playlist-detail-shell {
  container-type: inline-size;
}

@container (max-width: 620px) {
  .playlist-detail-header .playlist-detail-actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>
