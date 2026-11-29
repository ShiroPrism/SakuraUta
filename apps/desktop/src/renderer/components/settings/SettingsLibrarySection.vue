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
import { computed } from 'vue';
import { FileText, FolderOpen, Video } from '@lucide/vue';
import type { WebDavConnectionSaveInput, WebDavConnectionView } from '@shared/types/webdav.js';
import DirectoryRootList from '../DirectoryRootList.vue';
import LibrarySaveBar from '../LibrarySaveBar.vue';
import WebDavConnectionsPanel from '../WebDavConnectionsPanel.vue';
import SettingsSectionFrame from './SettingsSectionFrame.vue';

interface Props {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs?: string[];
  subtitleDirs?: string[];
  webdavConnections?: WebDavConnectionView[];
  persistedWebdavConnections?: WebDavConnectionView[];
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
}

const props = defineProps<Props>();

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
