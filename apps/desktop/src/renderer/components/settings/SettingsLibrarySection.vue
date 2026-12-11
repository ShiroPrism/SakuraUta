<template>
  <SettingsSectionFrame :title="t('settings.library.title')" :description="t('settings.library.description')">
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">{{ t('settings.library.musicTitle') }}</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          {{ t('settings.library.musicDesc') }}
        </p>
      </header>
      <div class="grid gap-5 px-5 pt-4 pb-5 lg:grid-cols-2">
        <DirectoryRootList
          :title="t('settings.library.audioDirsTitle')"
          :description="t('settings.library.audioDirsDesc')"
          :dirs="audioDirs"
          :empty-text="t('settings.library.audioDirsEmpty')"
          :icon="FolderOpen"
          :is-rebuilding="isRebuilding"
          :on-add="onBrowseAudioDir"
          :on-remove="onRemoveAudioDir"
        />
        <DirectoryRootList
          :title="t('settings.library.lyricsDirsTitle')"
          :description="t('settings.library.lyricsDirsDesc')"
          :dirs="lyricsDirs"
          :empty-text="t('settings.library.lyricsDirsEmpty')"
          :icon="FileText"
          :is-rebuilding="isRebuilding"
          :on-add="onBrowseLyricsDir"
          :on-remove="onRemoveLyricsDir"
        />
      </div>
    </section>

    <section v-if="onBrowseVideoDir" class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">{{ t('settings.library.videoTitle') }}</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          {{ t('settings.library.videoDesc') }}
        </p>
      </header>
      <div class="grid gap-5 px-5 pt-4 pb-5 lg:grid-cols-2">
        <DirectoryRootList
          :title="t('settings.library.videoDirsTitle')"
          :description="t('settings.library.videoDirsDesc')"
          :dirs="videoDirList"
          :empty-text="t('settings.library.videoDirsEmpty')"
          :icon="Video"
          :is-rebuilding="isRebuilding"
          :on-add="browseVideoDir"
          :on-remove="removeVideoDir"
        />
        <DirectoryRootList
          :title="t('settings.library.subtitleDirsTitle')"
          :description="t('settings.library.subtitleDirsDesc')"
          :dirs="subtitleDirList"
          :empty-text="t('settings.library.subtitleDirsEmpty')"
          :icon="FileText"
          :is-rebuilding="isRebuilding"
          :on-add="browseSubtitleDir"
          :on-remove="removeSubtitleDir"
        />
      </div>
    </section>

    <WebDavConnectionsPanel
      v-if="onUpdateWebdavConnectionRoots && onSaveWebdavConnection && onRemoveWebdavConnection"
      :connections="webdavConnections ?? []"
      :persisted-connections="persistedWebdavConnections ?? []"
      :is-rebuilding="isRebuilding"
      :on-update-connection-roots="onUpdateWebdavConnectionRoots"
      :on-save-connection="onSaveWebdavConnection"
      :on-remove-connection="onRemoveWebdavConnection"
    />

    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">
          {{ t('settings.library.onlineServicesTitle') }}
        </h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          {{ t('settings.library.onlineServicesDesc') }}
        </p>
      </header>

      <div class="divide-y divide-[var(--ok-divider)] px-5 pt-1 pb-4">
        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[14px] text-[var(--ok-text-primary)]">{{ t('settings.library.externalAudioTitle') }}</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
              {{ t('settings.library.externalAudioDesc') }}
            </p>
          </div>
          <div
            class="inline-flex shrink-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] p-0.5"
            role="group"
            :aria-label="t('settings.library.externalAudioTitle')"
          >
            <button
              type="button"
              :disabled="isSavingOnlineServices"
              class="h-8 cursor-pointer rounded-[6px] px-3.5 text-[14px] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] disabled:opacity-50"
              :class="
                currentExternalAudioPreference === 'netease'
                  ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
                  : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
              "
              :aria-pressed="currentExternalAudioPreference === 'netease'"
              @click="onSelectExternalAudioPreference('netease')"
            >
              {{ t('settings.library.preferNetease') }}
            </button>
            <button
              type="button"
              :disabled="isSavingOnlineServices"
              class="h-8 cursor-pointer rounded-[6px] px-3.5 text-[14px] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] disabled:opacity-50"
              :class="
                currentExternalAudioPreference === 'youtube'
                  ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
                  : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
              "
              :aria-pressed="currentExternalAudioPreference === 'youtube'"
              @click="onSelectExternalAudioPreference('youtube')"
            >
              {{ t('settings.library.preferYoutube') }}
            </button>
          </div>
        </div>

        <div v-if="neteaseAccount" class="flex items-center justify-between gap-6 py-3">
          <div class="flex min-w-0 items-center gap-3">
            <img
              v-if="neteaseStatus?.status === 'loggedIn' && neteaseStatus.profile && !avatarFailed"
              :src="neteaseAvatarSrc"
              alt=""
              class="size-8 shrink-0 rounded-full border border-[var(--ok-border)] object-cover"
              @error="avatarFailed = true"
            />
            <span
              v-else
              class="flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--ok-surface-3)] text-[var(--ok-text-secondary)]"
              aria-hidden="true"
            >
              <UserRound class="size-4" />
            </span>
            <div class="min-w-0">
              <p class="text-[14px] text-[var(--ok-text-primary)]">{{ t('settings.library.neteaseAccountTitle') }}</p>
              <p class="mt-0.5 truncate text-xs text-[var(--ok-text-muted)]">
                <template v-if="neteaseStatus?.status === 'loggedIn' && neteaseStatus.profile">
                  {{ neteaseStatus.profile.nickname }}
                  <span v-if="neteaseVipLabel" class="ml-1 text-[var(--ok-brand-text)]">· {{ neteaseVipLabel }}</span>
                </template>
                <template v-else-if="neteaseStatus?.status === 'stale'">
                  <span class="text-[var(--ok-danger)]">{{ t('settings.library.neteaseStaleHint') }}</span>
                </template>
                <template v-else>{{ t('settings.library.neteaseConnectHint') }}</template>
              </p>
            </div>
          </div>

          <Button variant="secondary" size="sm" class="shrink-0" @click="isNeteaseDialogOpen = true">
            <QrCode />
            {{
              neteaseStatus?.status === 'loggedIn'
                ? t('settings.library.manageAccount')
                : neteaseStatus?.status === 'stale'
                  ? t('settings.library.reconnectAccount')
                  : t('settings.library.connectAccount')
            }}
          </Button>
        </div>

        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[14px] text-[var(--ok-text-primary)]">
              {{ t('settings.library.showOnlinePlaylistsTitle') }}
            </p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
              {{ t('settings.library.showOnlinePlaylistsDesc') }}
            </p>
          </div>
          <Switch
            :model-value="Boolean(showOnlinePlaylists)"
            :disabled="isSavingOnlineServices"
            :aria-label="t('settings.library.showOnlinePlaylistsTitle')"
            @update:model-value="(v) => onToggleShowOnlinePlaylists(Boolean(v))"
          />
        </div>
      </div>
    </section>

    <Dialog v-if="neteaseAccount" :open="isNeteaseDialogOpen" @update:open="isNeteaseDialogOpen = $event">
      <DialogScrollContent
        class="my-0 flex max-h-[calc(100vh-2rem)] min-h-0 flex-col overflow-hidden p-0 sm:max-w-[560px]"
        :aria-describedby="undefined"
      >
        <DialogHeader class="shrink-0 border-b border-[var(--ok-divider)] px-5 py-4 pr-14">
          <DialogTitle class="text-[var(--ok-text-primary)]">{{
            t('settings.library.neteaseDialogTitle')
          }}</DialogTitle>
          <DialogDescription class="text-sm text-[var(--ok-text-muted)]">
            {{ t('settings.library.neteaseDialogDesc') }}
          </DialogDescription>
        </DialogHeader>
        <div class="ok-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-5 py-4">
          <NeteaseAccountPanel :account="neteaseAccount" />
        </div>
      </DialogScrollContent>
    </Dialog>

    <template #footer>
      <p v-if="libraryDirty" class="sr-only text-[var(--ok-text-primary)]" role="status">
        {{ t('settings.library.dirtyStatus') }}
      </p>
      <LibrarySaveBar
        :summary="librarySummary"
        :is-rebuilding="isRebuilding"
        :is-indexing="isIndexing"
        :index-pending="indexPending"
        :index-deferred-reason="indexDeferredReason"
        :is-applying="isApplyingLibrary"
        :is-auto-apply-pending="isAutoApplyPending"
        :notice="libraryNotice"
        :last-index-error="lastIndexError"
        :on-apply="onApplyLibraryPath"
      />
    </template>
  </SettingsSectionFrame>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { FileText, FolderOpen, QrCode, UserRound, Video } from '@lucide/vue';
import type { ExternalAudioPreference } from '@okashi/core';
import type { OnlineServicesSettingsPatch } from '@shared/types/onlineServices.js';
import type { WebDavConnectionSaveInput, WebDavConnectionView } from '@shared/types/webdav.js';
import type { NeteaseAccountController } from '../../composables/useNeteaseAccount.js';
import { Button } from '../ui/button';
import { Dialog, DialogDescription, DialogHeader, DialogScrollContent, DialogTitle } from '../ui/dialog';
import { Switch } from '../ui/switch';
import { neteaseVipBadgeLabel } from '../../utils/displayLabels.js';
import DirectoryRootList from '../DirectoryRootList.vue';
import LibrarySaveBar from '../LibrarySaveBar.vue';
import NeteaseAccountPanel from '../NeteaseAccountPanel.vue';
import WebDavConnectionsPanel from '../WebDavConnectionsPanel.vue';
import SettingsSectionFrame from './SettingsSectionFrame.vue';

interface Props {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs?: string[];
  subtitleDirs?: string[];
  webdavConnections?: WebDavConnectionView[];
  persistedWebdavConnections?: WebDavConnectionView[];
  externalAudioPreference?: ExternalAudioPreference;
  showOnlinePlaylists?: boolean;
  isSavingOnlineServices?: boolean;
  neteaseAccount?: NeteaseAccountController;
  isRebuilding: boolean;
  isIndexing: boolean;
  indexPending: boolean;
  indexDeferredReason: '' | 'dictionary-rebuild-required';
  isApplyingLibrary: boolean;
  isAutoApplyPending?: boolean;
  libraryNotice: string;
  lastIndexError: string;
  libraryDirty: boolean;
  onBrowseAudioDir: () => void;
  onApplyLibraryPath: () => void;
  onBrowseLyricsDir: () => void;
  onRemoveAudioDir: (index: number) => void;
  onRemoveLyricsDir: (index: number) => void;
  onBrowseVideoDir?: () => void;
  onRemoveVideoDir?: (index: number) => void;
  onBrowseSubtitleDir?: () => void;
  onRemoveSubtitleDir?: (index: number) => void;
  onUpdateWebdavConnectionRoots?: (connections: WebDavConnectionView[]) => void;
  onSaveWebdavConnection?: (input: WebDavConnectionSaveInput) => Promise<WebDavConnectionView>;
  onRemoveWebdavConnection?: (connectionId: string) => Promise<void>;
  onSaveOnlineServicesSettings?: (patch: OnlineServicesSettingsPatch) => Promise<boolean>;
}

const props = defineProps<Props>();

const { t } = useI18n();

const isNeteaseDialogOpen = ref(false);
const avatarFailed = ref(false);

const currentExternalAudioPreference = computed<ExternalAudioPreference>(() =>
  props.externalAudioPreference === 'netease' ? 'netease' : 'youtube'
);

const neteaseStatus = computed(() => props.neteaseAccount?.status.value ?? null);
const neteaseAvatarSrc = computed(() => props.neteaseAccount?.avatarSrc.value ?? '');
const neteaseVipLabel = computed(() => neteaseVipBadgeLabel(neteaseStatus.value?.profile?.vipType));

watch(neteaseAvatarSrc, () => {
  avatarFailed.value = false;
});

onMounted(() => {
  if (props.neteaseAccount && props.neteaseAccount.status.value === null) {
    void props.neteaseAccount.refreshStatus({ loadPlaylists: false });
  }
});

const onSelectExternalAudioPreference = (preference: ExternalAudioPreference) => {
  if (preference === currentExternalAudioPreference.value) {
    return;
  }
  void props.onSaveOnlineServicesSettings?.({ externalAudioPreference: preference });
};

const onToggleShowOnlinePlaylists = (visible: boolean) => {
  void props.onSaveOnlineServicesSettings?.({ showOnlinePlaylists: visible });
};

const videoDirList = computed(() => props.videoDirs ?? []);
const subtitleDirList = computed(() => props.subtitleDirs ?? []);
const browseVideoDir = () => props.onBrowseVideoDir?.();
const removeVideoDir = (index: number) => props.onRemoveVideoDir?.(index);
const browseSubtitleDir = () => props.onBrowseSubtitleDir?.();
const removeSubtitleDir = (index: number) => props.onRemoveSubtitleDir?.(index);

const librarySummary = computed(() => {
  const parts = [
    t('settings.library.summaryAudio', { count: props.audioDirs.length }),
    t('settings.library.summaryLyrics', { count: props.lyricsDirs.length }),
    t('settings.library.summaryVideo', { count: videoDirList.value.length }),
    t('settings.library.summarySubtitle', { count: subtitleDirList.value.length })
  ];
  if ((props.webdavConnections?.length ?? 0) > 0) {
    parts.push(t('settings.library.summaryWebDav', { count: props.webdavConnections?.length ?? 0 }));
  }
  return parts.join(' · ');
});
</script>
