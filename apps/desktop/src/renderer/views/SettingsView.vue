<template>
  <div class="settings-shell h-full min-h-0 overflow-hidden" data-settings-view>
    <div class="settings-layout mx-auto flex h-full min-h-0 w-full max-w-[1120px] gap-6 px-4 py-4">
      <div ref="contentRef" class="min-h-0 min-w-0 flex-1">
        <KeepAlive>
          <SettingsLibrarySection
            v-if="activeSection === 'library'"
            :audio-dirs="audioDirs"
            :lyrics-dirs="lyricsDirs"
            :video-dirs="videoDirs"
            :subtitle-dirs="subtitleDirs"
            :webdav-connections="webdavConnections"
            :persisted-webdav-connections="persistedWebdavConnections"
            :is-rebuilding="isRebuilding"
            :is-indexing="isIndexing"
            :index-pending="indexPending"
            :index-deferred-reason="indexDeferredReason"
            :is-applying-library="isApplyingLibrary"
            :is-auto-apply-pending="isAutoApplyPending"
            :library-notice="libraryNotice"
            :last-index-error="lastIndexError"
            :library-dirty="libraryDirty"
            :on-browse-audio-dir="onBrowseAudioDir"
            :on-apply-library-path="onApplyLibraryPath"
            :on-browse-lyrics-dir="onBrowseLyricsDir"
            :on-remove-audio-dir="onRemoveAudioDir"
            :on-remove-lyrics-dir="onRemoveLyricsDir"
            :on-browse-video-dir="onBrowseVideoDir"
            :on-remove-video-dir="onRemoveVideoDir"
            :on-browse-subtitle-dir="onBrowseSubtitleDir"
            :on-remove-subtitle-dir="onRemoveSubtitleDir"
            :on-update-webdav-connection-roots="onUpdateWebdavConnectionRoots"
            :on-save-webdav-connection="onSaveWebdavConnection"
            :on-remove-webdav-connection="onRemoveWebdavConnection"
            :external-audio-preference="externalAudioPreference"
            :show-online-playlists="showOnlinePlaylists"
            :is-saving-online-services="isSavingOnlineServices"
            :netease-account="neteaseAccount"
            :on-save-online-services-settings="onSaveOnlineServicesSettings"
          />
          <SettingsDictionarySection
            v-else-if="activeSection === 'dictionary'"
            :is-rebuilding="isRebuilding"
            :is-indexing="isIndexing"
            :is-enriching="isEnriching"
            :last-index-error="lastIndexError"
            :on-rebuild-library-index="onRebuildLibraryIndex"
          />
          <SettingsVoiceSection
            v-else-if="activeSection === 'voice'"
            :tts-settings="ttsSettings"
            :on-save-tts-settings="onSaveTtsSettings"
          />
          <SettingsAnkiSection
            v-else-if="activeSection === 'anki'"
            :anki-connect-url="ankiConnectUrl"
            :anki-profile-settings="ankiProfileSettings"
            :on-persist="onPersist"
            :on-update-anki-connect-url="updateAnkiConnectUrl"
          />
          <SettingsGeneralSection
            v-else
            :search-history-limit="searchHistoryLimit"
            :record-no-result-search-history="recordNoResultSearchHistory"
            :ui-locale="uiLocale"
            :convert-simplified-content-to-traditional="convertSimplifiedContentToTraditional"
            :theme-mode="themeMode"
            :now-playing-open-animation="nowPlayingOpenAnimation"
            :song-volume-trim-db="songVolumeTrimDb"
            :video-volume-trim-db="videoVolumeTrimDb"
            :tts-volume-trim-db="ttsVolumeTrimDb"
            :song-trim-truncated="songTrimTruncated"
            :video-trim-truncated="videoTrimTruncated"
            :tts-trim-truncated="ttsTrimTruncated"
            :on-apply-search-history-limit="onApplySearchHistoryLimit"
            :on-update-search-history-limit="updateSearchHistoryLimit"
            :on-update-record-no-result="updateRecordNoResultSearchHistory"
            :on-update-ui-locale="onUpdateUiLocale"
            :on-update-convert-simplified-content-to-traditional="onUpdateConvertSimplifiedContentToTraditional"
            :on-update-theme-mode="updateThemeMode"
            :on-update-now-playing-open-animation="updateNowPlayingOpenAnimation"
            :on-update-song-volume-trim-db="updateSongVolumeTrimDb"
            :on-update-video-volume-trim-db="updateVideoVolumeTrimDb"
            :on-update-tts-volume-trim-db="updateTtsVolumeTrimDb"
          />
        </KeepAlive>
      </div>

      <SettingsSectionNav
        :active-section="activeSection"
        :library-dirty="libraryDirty"
        @select-section="selectSection"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import type { AnkiProfileSettingsController } from '../composables/useAnkiProfileSettings.js';
import { useSettingsSectionScroll } from '../composables/useSettingsSectionScroll.js';
import type { ExternalAudioPreference } from '@okashi/core';
import type { OnlineServicesSettingsPatch } from '@shared/types/onlineServices.js';
import type { UiLocale } from '@shared/types/locale.js';
import type { TtsSettings, TtsSettingsPatch } from '@shared/types/tts.js';
import type { WebDavConnectionSaveInput, WebDavConnectionView } from '@shared/types/webdav.js';
import type { NeteaseAccountController } from '../composables/useNeteaseAccount.js';
import SettingsAnkiSection from '../components/settings/SettingsAnkiSection.vue';
import SettingsDictionarySection from '../components/settings/SettingsDictionarySection.vue';
import SettingsGeneralSection from '../components/settings/SettingsGeneralSection.vue';
import SettingsLibrarySection from '../components/settings/SettingsLibrarySection.vue';
import SettingsSectionNav from '../components/settings/SettingsSectionNav.vue';
import SettingsVoiceSection from '../components/settings/SettingsVoiceSection.vue';
import type { NowPlayingOpenAnimation } from '../composables/useAppearance.js';
import type { SettingsSectionId } from '../components/settings/settingsSections';

type ThemeMode = 'dark' | 'light';

interface Props {
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs?: string[];
  subtitleDirs?: string[];
  webdavConnections?: WebDavConnectionView[];
  persistedWebdavConnections?: WebDavConnectionView[];
  isRebuilding: boolean;
  isIndexing: boolean;
  isEnriching?: boolean;
  indexPending: boolean;
  indexDeferredReason: '' | 'dictionary-rebuild-required';
  isApplyingLibrary: boolean;
  isAutoApplyPending?: boolean;
  libraryNotice: string;
  lastIndexError: string;
  libraryDirty: boolean;
  searchHistoryLimit: number;
  recordNoResultSearchHistory: boolean;
  uiLocale: UiLocale;
  convertSimplifiedContentToTraditional: boolean;
  themeMode: ThemeMode;
  nowPlayingOpenAnimation: NowPlayingOpenAnimation;
  ankiConnectUrl: string;
  ankiProfileSettings: AnkiProfileSettingsController;
  ttsSettings: TtsSettings;
  externalAudioPreference?: ExternalAudioPreference;
  showOnlinePlaylists?: boolean;
  isSavingOnlineServices?: boolean;
  neteaseAccount?: NeteaseAccountController;
  songVolumeTrimDb: number;
  videoVolumeTrimDb: number;
  ttsVolumeTrimDb: number;
  songTrimTruncated: boolean;
  videoTrimTruncated: boolean;
  ttsTrimTruncated: boolean;
  onSaveTtsSettings: (patch: TtsSettingsPatch) => Promise<boolean>;
  onSaveOnlineServicesSettings?: (patch: OnlineServicesSettingsPatch) => Promise<boolean>;
  onUpdateUiLocale: (value: UiLocale) => Promise<boolean> | void;
  onUpdateConvertSimplifiedContentToTraditional: (value: boolean) => Promise<boolean> | void;
  onBrowseAudioDir: () => void;
  onApplyLibraryPath: () => void;
  onRebuildLibraryIndex: () => void;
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
  onApplySearchHistoryLimit: () => void;
  onPersist: () => void;
}

defineProps<Props>();

const emit = defineEmits<{
  'update:searchHistoryLimit': [value: number];
  'update:recordNoResultSearchHistory': [value: boolean];
  'update:themeMode': [value: ThemeMode];
  'update:nowPlayingOpenAnimation': [value: NowPlayingOpenAnimation];
  'update:songVolumeTrimDb': [value: number];
  'update:videoVolumeTrimDb': [value: number];
  'update:ttsVolumeTrimDb': [value: number];
  'update:ankiConnectUrl': [value: string];
}>();

const activeSection = ref<SettingsSectionId>('library');
const contentRef = ref<HTMLElement | null>(null);
const { selectSection } = useSettingsSectionScroll({ activeSection, containerRef: contentRef });

const updateSearchHistoryLimit = (value: number) => emit('update:searchHistoryLimit', value);
const updateRecordNoResultSearchHistory = (value: boolean) => emit('update:recordNoResultSearchHistory', value);
const updateThemeMode = (value: ThemeMode) => emit('update:themeMode', value);
const updateNowPlayingOpenAnimation = (value: NowPlayingOpenAnimation) => emit('update:nowPlayingOpenAnimation', value);
const updateSongVolumeTrimDb = (value: number) => emit('update:songVolumeTrimDb', value);
const updateVideoVolumeTrimDb = (value: number) => emit('update:videoVolumeTrimDb', value);
const updateTtsVolumeTrimDb = (value: number) => emit('update:ttsVolumeTrimDb', value);
const updateAnkiConnectUrl = (value: string) => emit('update:ankiConnectUrl', value);
</script>

<style scoped>
.settings-shell {
  /*
   * Keep padding-left on the main layout thread with the exact same easing/duration
   * as SidebarNav's width transition, and gate on viewport @media (not container queries)
   * so mid-transition container width never crosses a breakpoint and triggers jitter.
   */
  padding-left: 0;
  transition: padding-left var(--ok-motion-base) var(--ok-ease);
}

@media (min-width: 1490px) {
  .settings-shell {
    padding-left: calc(var(--ok-sidebar-collapse-shift, 0px) * 2);
  }
}

@media (prefers-reduced-motion: reduce) {
  .settings-shell {
    transition: none;
  }
}
</style>
