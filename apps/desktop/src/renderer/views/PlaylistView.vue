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
          <p class="text-sm font-medium text-[var(--ok-text-primary)]">{{ t('playlists.emptyTitle') }}</p>
          <p class="max-w-[360px] text-sm leading-6 text-[var(--ok-text-muted)]">
            {{ t('playlists.emptyHint') }}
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
                {{
                  t('playlists.detailSummary', {
                    platform: platformLabel(detail.playlist.provider),
                    count: detail.playlist.trackCount,
                    time: formatSyncedAt(detail.playlist.lastSyncedAt)
                  })
                }}
              </p>
              <p v-if="detail.playlist.description" class="mt-1 line-clamp-1 text-sm text-[var(--ok-text-secondary)]">
                {{ detail.playlist.description }}
              </p>
            </div>
          </div>

          <div class="playlist-detail-actions flex shrink-0 items-center gap-2">
            <Button variant="secondary" :disabled="actionBusy" :title="t('playlists.syncTitle')" @click="onSync">
              <RefreshCw :class="{ 'animate-spin': isSyncing }" />
              {{ isSyncing ? t('playlists.syncing') : t('playlists.syncAction') }}
            </Button>
            <Button
              variant="quiet"
              class="text-[var(--ok-danger)] hover:text-[var(--ok-danger)]"
              :disabled="actionBusy"
              :aria-label="t('playlists.deletePlaylistAria', { name: detail.playlist.name })"
              @click="openDeleteDialog"
            >
              <Trash2 />
              {{ isDeleting ? t('playlists.deleting') : t('playlists.deleteAction') }}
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
            class="shrink-0 cursor-pointer text-xs text-[var(--ok-text-muted)] hover:text-[var(--ok-text-primary)]"
            @click="onClearDeleteError"
          >
            {{ t('common.close') }}
          </button>
        </div>

        <SongListPanel
          variant="remote"
          class="min-h-0 flex-1"
          :songs="rows"
          :total-file-size="0"
          :is-loading="isLoadingDetail"
          error=""
          :playing-song-id="playingSongId"
          :empty-hint="t('playlists.detailEmptyHint')"
          :context-key="String(selectedId ?? '')"
          @play="onPlaySong($event)"
          @refresh="onRefresh"
        />
      </template>

      <div v-else class="flex flex-1 items-center justify-center text-sm text-[var(--ok-text-muted)]">
        {{ error || t('common.loading') }}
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
import { useI18n } from 'vue-i18n';
import { ListMusic, RefreshCw, Trash2 } from '@lucide/vue';

const { t } = useI18n();
import PlaylistListPanel from '../components/PlaylistListPanel.vue';
import SongListPanel from '../components/SongListPanel.vue';
import OnlinePlaylistPageHeader from '../components/playlists/OnlinePlaylistPageHeader.vue';
import OnlinePlaylistTaskStatus from '../components/playlists/OnlinePlaylistTaskStatus.vue';
import AddOnlinePlaylistDialog from '../components/playlists/AddOnlinePlaylistDialog.vue';
import NeteaseLoginDialog from '../components/playlists/NeteaseLoginDialog.vue';
import DeleteOnlinePlaylistDialog from '../components/playlists/DeleteOnlinePlaylistDialog.vue';
import { Button } from '../components/ui/button';
import { getPlaylistCoverUrl } from '../utils/coverUrl.js';
import { formatSyncedAt, platformLabel, remoteTrackAudioState } from '../utils/remotePlaylistDisplay.js';
import type { SongListRow } from '../composables/useSongList.js';
import type { SongListPlayPayload } from '../utils/playbackQueue.js';
import type { NeteaseAccountController } from '../composables/useNeteaseAccount.js';
import type { ImportPreview, OnlineImportProgress } from '../composables/useImport.js';
import type { NeteaseAccountState } from '../composables/useOnlinePlaylistEntry.js';
import type { RemotePlaylistDetail, RemotePlaylistSummary } from '@shared/types/remote.js';

interface Props {
  playlists: RemotePlaylistSummary[];
  detail: RemotePlaylistDetail | null;
  selectedId: number | null;
  isLoadingList: boolean;
  isLoadingDetail: boolean;
  error: string;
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

const actionBusy = computed(() => props.isDeleting || props.isSyncing);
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
 * 歌词列与 VIP 标识读 `remote`（面板不引入远程领域类型）；缓存不单列。
 */
const rows = computed<SongListRow[]>(() =>
  (props.detail?.tracks ?? []).map((track) => ({
    songId: track.songId,
    title: track.title,
    artist: track.artists.join('、') || t('playlists.unknownArtist'),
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
      audio: remoteTrackAudioState(track),
      cache: track.cacheState
    }
  }))
);
</script>

<style scoped>
/* 详情壳自己判断可用宽度：视口断点会被 72px 侧栏与左栏偏差放大。
   容器窄到放不下标题 + 两个动作时，让动作整行换到第二行，标题不再被挤成省略号。 */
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
