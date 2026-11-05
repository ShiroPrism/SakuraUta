<template>
  <div class="flex h-full flex-col overflow-hidden">
    <!-- 设置页内容列：限宽居中，避免满宽布局把行内控件拉到视口两端 -->
    <div ref="scrollRef" class="ok-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4">
      <div class="mx-auto w-full max-w-[1080px]">
        <SettingsPanel
          :audio-dirs="audioDirs"
          :lyrics-dirs="lyricsDirs"
          :video-dirs="videoDirs"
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
          :tts-engine-path="ttsEnginePath"
          :tts-voice-id="ttsVoiceId"
          :tts-speed="ttsSpeed"
          :song-volume-trim-db="songVolumeTrimDb"
          :video-volume-trim-db="videoVolumeTrimDb"
          :tts-volume-trim-db="ttsVolumeTrimDb"
          :song-trim-truncated="songTrimTruncated"
          :video-trim-truncated="videoTrimTruncated"
          :tts-trim-truncated="ttsTrimTruncated"
          :on-save-tts-settings="onSaveTtsSettings"
          :on-browse-audio-dir="onBrowseAudioDir"
          :on-apply-library-path="onApplyLibraryPath"
          :on-browse-lyrics-dir="onBrowseLyricsDir"
          :on-remove-audio-dir="onRemoveAudioDir"
          :on-remove-lyrics-dir="onRemoveLyricsDir"
          :on-browse-video-dir="onBrowseVideoDir"
          :on-remove-video-dir="onRemoveVideoDir"
          :on-browse-anki-media-path="onBrowseAnkiMediaPath"
          :on-apply-search-history-limit="onApplySearchHistoryLimit"
          :on-persist="onPersist"
          :on-update-search-history-limit="(v) => $emit('update:searchHistoryLimit', v)"
          :on-update-record-no-result="(v) => $emit('update:recordNoResultSearchHistory', v)"
          :on-update-theme-mode="(v) => $emit('update:themeMode', v)"
          :on-update-background-mode="(v) => $emit('update:backgroundMode', v)"
          :on-update-background-blur="(v) => $emit('update:backgroundBlur', v)"
          :on-update-furigana-enabled="(v) => $emit('update:furiganaEnabled', v)"
          :on-update-song-volume-trim-db="(v) => $emit('update:songVolumeTrimDb', v)"
          :on-update-video-volume-trim-db="(v) => $emit('update:videoVolumeTrimDb', v)"
          :on-update-tts-volume-trim-db="(v) => $emit('update:ttsVolumeTrimDb', v)"
          :on-update-anki-connect-url="(v) => $emit('update:ankiConnectUrl', v)"
          :on-update-anki-deck-name="(v) => $emit('update:ankiDeckName', v)"
          :on-update-anki-note-type="(v) => $emit('update:ankiNoteType', v)"
          :on-update-anki-media-path="(v) => $emit('update:ankiMediaPath', v)"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import SettingsPanel from '../components/SettingsPanel.vue';
import { useScrollRestore } from '../composables/useScrollRestore.js';
import type { TtsSettingsPatch } from '@shared/types/tts.js';

type ThemeMode = 'dark' | 'light';
type BackgroundMode = 'album-cover' | 'flat';

interface Props {
  audioDirs: string[];
  lyricsDirs: string[];
  /**
   * 视频目录（ADR-0027 §4）。它与两个回调一起由组合根经 `useViewBindings` 透传；
   * 在这条接线到位前保持可选（缺省即「不扫视频」），避免出现缺 prop 的运行时告警。
   */
  videoDirs?: string[];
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
  ttsEnginePath: string;
  ttsVoiceId: string;
  ttsSpeed: number;
  /** 音量补偿（ADR-0040）：三路校准系数，单位 dB（0 = 恒等）；Truncated = 补偿被 1.0 实际截掉。 */
  songVolumeTrimDb: number;
  videoVolumeTrimDb: number;
  ttsVolumeTrimDb: number;
  songTrimTruncated: boolean;
  videoTrimTruncated: boolean;
  ttsTrimTruncated: boolean;
  onSaveTtsSettings: (patch: TtsSettingsPatch) => Promise<boolean>;
  onBrowseAudioDir: () => void;
  onApplyLibraryPath: () => void;
  onBrowseLyricsDir: () => void;
  onRemoveAudioDir: (dir: string) => void;
  onRemoveLyricsDir: (dir: string) => void;
  onBrowseVideoDir?: () => void;
  onRemoveVideoDir?: (index: number) => void;
  onBrowseAnkiMediaPath: () => void;
  onApplySearchHistoryLimit: () => void;
  onPersist: () => void;
}

defineProps<Props>();

const scrollRef = ref<HTMLElement | null>(null);
useScrollRestore(scrollRef);

defineEmits<{
  'update:searchHistoryLimit': [value: number];
  'update:recordNoResultSearchHistory': [value: boolean];
  'update:themeMode': [value: ThemeMode];
  'update:backgroundMode': [value: BackgroundMode];
  'update:backgroundBlur': [value: number];
  'update:furiganaEnabled': [value: boolean];
  'update:songVolumeTrimDb': [value: number];
  'update:videoVolumeTrimDb': [value: number];
  'update:ttsVolumeTrimDb': [value: number];
  'update:ankiConnectUrl': [value: string];
  'update:ankiDeckName': [value: string];
  'update:ankiNoteType': [value: string];
  'update:ankiMediaPath': [value: string];
}>();
</script>
