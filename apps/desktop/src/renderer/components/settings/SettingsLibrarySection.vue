<template>
  <SettingsSectionFrame
    title="媒体库"
    description="配置本地音频、歌词、视频、字幕扫描根与 WebDAV 连接；目录修改后保存并索引。需要全量重建时前往词典页底部的重建入口。"
  >
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">音乐文件夹</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          音频与歌词按相对路径配对；两类目录可以分别配置。
        </p>
      </header>
      <div class="grid gap-5 px-5 pt-4 pb-5 lg:grid-cols-2">
        <DirectoryRootList
          title="音频文件夹"
          description="歌曲文件所在目录。"
          :dirs="audioDirs"
          empty-text="尚未添加音频文件夹。"
          :icon="FolderOpen"
          :is-rebuilding="isRebuilding"
          :on-add="onBrowseAudioDir"
          :on-remove="onRemoveAudioDir"
        />
        <DirectoryRootList
          title="歌词文件夹"
          description="歌词可与音频分开放置，但需保持相同的相对基名。"
          :dirs="lyricsDirs"
          empty-text="尚未添加歌词文件夹，目录中需至少包含一个 .lrc 或 .suta 文件。"
          :icon="FileText"
          :is-rebuilding="isRebuilding"
          :on-add="onBrowseLyricsDir"
          :on-remove="onRemoveLyricsDir"
        />
      </div>
    </section>

    <section v-if="onBrowseVideoDir" class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">本地视频文件夹</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          仅入库带外挂字幕（.ass / .srt）的 .mkv / .mp4；字幕可来自视频同目录或独立字幕文件夹。
        </p>
      </header>
      <div class="grid gap-5 px-5 pt-4 pb-5 lg:grid-cols-2">
        <DirectoryRootList
          title="视频根目录"
          description="只扫描这些目录及其子目录。"
          :dirs="videoDirList"
          empty-text="尚未添加视频文件夹。没有配套字幕的视频不会产生条目。"
          :icon="Video"
          :is-rebuilding="isRebuilding"
          :on-add="browseVideoDir"
          :on-remove="removeVideoDir"
        />
        <DirectoryRootList
          title="字幕文件夹"
          description="独立字幕根；为空时仍会读取视频根内的同目录字幕。"
          :dirs="subtitleDirList"
          empty-text="尚未添加独立字幕文件夹；视频同目录字幕仍会参与配对。"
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
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">外链音源与在线服务</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          配置双平台 `.suta` 学习包的默认音源偏好、网易云账号会话及可选在线歌单入口；修改即时生效，无需重建索引。
        </p>
      </header>

      <div class="divide-y divide-[var(--ok-divider)] px-5 pt-1 pb-4">
        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[14px] text-[var(--ok-text-primary)]">首选外链音源</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
              双源 `.suta` 曲目优先使用所选平台播放与加载封面，失败时自动回退另一平台。
            </p>
          </div>
          <div
            class="inline-flex shrink-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] p-0.5"
            role="group"
            aria-label="首选外链音源"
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
              网易云优先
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
              YouTube 优先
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
              <p class="text-[14px] text-[var(--ok-text-primary)]">网易云账号连接</p>
              <p class="mt-0.5 truncate text-xs text-[var(--ok-text-muted)]">
                <template v-if="neteaseStatus?.status === 'loggedIn' && neteaseStatus.profile">
                  {{ neteaseStatus.profile.nickname }}
                  <span v-if="neteaseVipLabel" class="ml-1 text-[var(--ok-brand-text)]">· {{ neteaseVipLabel }}</span>
                </template>
                <template v-else-if="neteaseStatus?.status === 'stale'">
                  <span class="text-[var(--ok-danger)]">登录态已失效，请重新连接</span>
                </template>
                <template v-else>登录后可使用个人会员权益播放 `.suta` 网易云外链或在线歌单</template>
              </p>
            </div>
          </div>

          <Button variant="secondary" size="sm" class="shrink-0" @click="isNeteaseDialogOpen = true">
            <QrCode />
            {{
              neteaseStatus?.status === 'loggedIn'
                ? '管理账号'
                : neteaseStatus?.status === 'stale'
                  ? '重新连接'
                  : '连接账号'
            }}
          </Button>
        </div>

        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[14px] text-[var(--ok-text-primary)]">显示在线歌单</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
              关闭时隐藏侧边栏「在线歌单」入口与检索中的远程曲目，但不删除已导入的歌单数据。
            </p>
          </div>
          <Switch
            :model-value="Boolean(showOnlinePlaylists)"
            :disabled="isSavingOnlineServices"
            aria-label="显示在线歌单"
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
          <DialogTitle class="text-[var(--ok-text-primary)]">网易云账号</DialogTitle>
          <DialogDescription class="text-sm text-[var(--ok-text-muted)]">
            扫码登录后可用于播放会员曲目；登录态仅加密保存在本机。
          </DialogDescription>
        </DialogHeader>
        <div class="ok-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-5 py-4">
          <NeteaseAccountPanel :account="neteaseAccount" />
        </div>
      </DialogScrollContent>
    </Dialog>

    <template #footer>
      <p v-if="libraryDirty" class="sr-only text-[var(--ok-text-primary)]" role="status">媒体库有未保存修改</p>
      <LibrarySaveBar
        :summary="librarySummary"
        :is-rebuilding="isRebuilding"
        :is-indexing="isIndexing"
        :index-pending="indexPending"
        :index-deferred-reason="indexDeferredReason"
        :is-applying="isApplyingLibrary"
        :notice="libraryNotice"
        :last-index-error="lastIndexError"
        :on-apply="onApplyLibraryPath"
      />
    </template>
  </SettingsSectionFrame>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { FileText, FolderOpen, QrCode, UserRound, Video } from '@lucide/vue';
import type { ExternalAudioPreference } from '@okashi/core';
import type { OnlineServicesSettingsPatch } from '@shared/types/onlineServices.js';
import type { WebDavConnectionSaveInput, WebDavConnectionView } from '@shared/types/webdav.js';
import type { NeteaseAccountController } from '../../composables/useNeteaseAccount.js';
import { Button } from '../ui/button';
import { Dialog, DialogDescription, DialogHeader, DialogScrollContent, DialogTitle } from '../ui/dialog';
import { Switch } from '../ui/switch';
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

const isNeteaseDialogOpen = ref(false);
const avatarFailed = ref(false);

const currentExternalAudioPreference = computed<ExternalAudioPreference>(() =>
  props.externalAudioPreference === 'netease' ? 'netease' : 'youtube'
);

const neteaseStatus = computed(() => props.neteaseAccount?.status.value ?? null);
const neteaseAvatarSrc = computed(() => props.neteaseAccount?.avatarSrc.value ?? '');
const neteaseVipLabel = computed(() => {
  const vipType = neteaseStatus.value?.profile?.vipType ?? 0;
  if (vipType >= 20) return '黑胶 SVIP';
  if (vipType >= 10) return '黑胶 VIP';
  return '';
});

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
    `${props.audioDirs.length} 个音频文件夹`,
    `${props.lyricsDirs.length} 个歌词文件夹`,
    `${videoDirList.value.length} 个视频文件夹`,
    `${subtitleDirList.value.length} 个字幕文件夹`
  ];
  if ((props.webdavConnections?.length ?? 0) > 0) {
    parts.push(`${props.webdavConnections?.length} 个 WebDAV 连接`);
  }
  return parts.join(' · ');
});
</script>
