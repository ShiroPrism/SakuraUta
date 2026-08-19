<template>
  <div class="flex h-full flex-col overflow-hidden">
    <PageHeader title="设置" subtitle="音乐库路径、主题与偏好" class="px-6 pt-6" />

    <div class="mt-5 min-h-0 flex-1 overflow-y-auto px-6 pb-6">
      <SettingsPanel
        :audio-dirs="audioDirs"
        :lyrics-dirs="lyricsDirs"
        :dictionary-db-path="dictionaryDbPath"
        :is-rebuilding="isRebuilding"
        :search-history-limit="searchHistoryLimit"
        :record-no-result-search-history="recordNoResultSearchHistory"
        :theme-mode="themeMode"
        :background-mode="backgroundMode"
        :background-blur="backgroundBlur"
        :furigana-enabled="furiganaEnabled"
        :anki-connect-url="ankiConnectUrl"
        :anki-deck-name="ankiDeckName"
        :anki-note-type="ankiNoteType"
        :anki-media-path="ankiMediaPath"
        :on-browse-audio-dir="onBrowseAudioDir"
        :on-apply-library-path="onApplyLibraryPath"
        :on-browse-lyrics-dir="onBrowseLyricsDir"
        :on-remove-audio-dir="onRemoveAudioDir"
        :on-remove-lyrics-dir="onRemoveLyricsDir"
        :on-browse-dictionary-db-path="onBrowseDictionaryDbPath"
        :on-browse-anki-media-path="onBrowseAnkiMediaPath"
        :on-apply-dictionary-db-path="onApplyDictionaryDbPath"
        :on-apply-search-history-limit="onApplySearchHistoryLimit"
        :on-persist="onPersist"
        :on-update-dictionary-db-path="(v) => $emit('update:dictionaryDbPath', v)"
        :on-update-search-history-limit="(v) => $emit('update:searchHistoryLimit', v)"
        :on-update-record-no-result="(v) => $emit('update:recordNoResultSearchHistory', v)"
        :on-update-theme-mode="(v) => $emit('update:themeMode', v)"
        :on-update-background-mode="(v) => $emit('update:backgroundMode', v)"
        :on-update-background-blur="(v) => $emit('update:backgroundBlur', v)"
        :on-update-furigana-enabled="(v) => $emit('update:furiganaEnabled', v)"
        :on-update-anki-connect-url="(v) => $emit('update:ankiConnectUrl', v)"
        :on-update-anki-deck-name="(v) => $emit('update:ankiDeckName', v)"
        :on-update-anki-note-type="(v) => $emit('update:ankiNoteType', v)"
        :on-update-anki-media-path="(v) => $emit('update:ankiMediaPath', v)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import PageHeader from '../components/common/PageHeader.vue';
import SettingsPanel from '../components/SettingsPanel.vue';

type ThemeMode = 'dark' | 'light';
type BackgroundMode = 'album-cover' | 'gradient';

interface Props {
  audioDirs: string[];
  lyricsDirs: string[];
  dictionaryDbPath: string;
  isRebuilding: boolean;
  searchHistoryLimit: number;
  recordNoResultSearchHistory: boolean;
  themeMode: ThemeMode;
  backgroundMode: BackgroundMode;
  backgroundBlur: number;
  furiganaEnabled: boolean;
  ankiConnectUrl: string;
  ankiDeckName: string;
  ankiNoteType: string;
  ankiMediaPath: string;
  onBrowseAudioDir: () => void;
  onApplyLibraryPath: () => void;
  onBrowseLyricsDir: () => void;
  onRemoveAudioDir: (dir: string) => void;
  onRemoveLyricsDir: (dir: string) => void;
  onBrowseDictionaryDbPath: () => void;
  onBrowseAnkiMediaPath: () => void;
  onApplyDictionaryDbPath: () => void;
  onApplySearchHistoryLimit: () => void;
  onPersist: () => void;
}

defineProps<Props>();

defineEmits<{
  'update:dictionaryDbPath': [value: string];
  'update:searchHistoryLimit': [value: number];
  'update:recordNoResultSearchHistory': [value: boolean];
  'update:themeMode': [value: ThemeMode];
  'update:backgroundMode': [value: BackgroundMode];
  'update:backgroundBlur': [value: number];
  'update:furiganaEnabled': [value: boolean];
  'update:ankiConnectUrl': [value: string];
  'update:ankiDeckName': [value: string];
  'update:ankiNoteType': [value: string];
  'update:ankiMediaPath': [value: string];
}>();
</script>
