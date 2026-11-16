<template>
  <div class="space-y-6">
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
          empty-text="尚未添加歌词文件夹，目录中需至少包含一个 .lrc 文件。"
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
          仅入库带同目录树外挂字幕（.ass / .srt）的 .mkv / .mp4。
        </p>
      </header>
      <div class="px-5 pt-4 pb-5">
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
      </div>
    </section>

    <WebDavSourcesPanel
      v-if="onUpdateWebdavSources && onRemoveWebdavSource"
      :sources="webdavSources ?? []"
      :persisted-sources="persistedWebdavSources ?? []"
      :is-rebuilding="isRebuilding"
      :on-update-sources="onUpdateWebdavSources"
      :on-remove-source="onRemoveWebdavSource"
    />

    <LibrarySaveBar :summary="librarySummary" :is-rebuilding="isRebuilding" :on-apply="onApplyLibraryPath" />

    <!-- ═══════════════════ 释义词典 ═══════════════════ -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">释义词典</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          导入 Yomitan .zip 词典后，点击歌词或统计里的单词即可查看释义。
        </p>
      </header>
      <div class="px-5 pt-4 pb-5">
        <DictionaryManager />
      </div>
    </section>

    <!-- ═══════════════════ 分词词典 ═══════════════════ -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">分词词典</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          决定歌词如何被切分。切换日语 / 中文词典后需重建一次索引，重建前查询仍按当前生效词典工作。
        </p>
      </header>
      <div class="px-5 pt-4 pb-5">
        <TokenizerDictionaryPanel />
      </div>
    </section>

    <!-- ═══════════════════ 语音合成 ═══════════════════ -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">语音合成</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          为释义弹窗与分词面板提供单词 / 整句朗读。
        </p>
      </header>
      <div class="px-5 pt-4 pb-5">
        <TtsSettingsPanel :settings="ttsSettings" :on-save-tts-settings="onSaveTtsSettings" />
      </div>
    </section>

    <!-- ═══════════════════ 音量补偿 ═══════════════════ -->
    <!-- 三路持久化校准系数（ADR-0040），单位 dB（amplitude）：与底栏主控相乘后落到该源的媒体实例。
         实时生效（无 draft、无防抖、零按钮 —— 与主题切换同款，只写 localStorage，同步且廉价），
         持久化由 useUiPreferences 的 watcher 承担。
         三行共用同一段 markup 是刻意的：滑杆规格、读数格式、上限提示必须一致，不该靠复制粘贴维持。 -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">音量补偿</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          按媒体源微调相对电平。底栏音量是全路的共同基准，实际电平 = 底栏音量 × 补偿，上限 100%。
        </p>
      </header>

      <div class="divide-y divide-[var(--ok-divider)] px-5 pt-1 pb-4">
        <div v-for="row in volumeTrimRows" :key="row.key" class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[14px] text-[var(--ok-text-primary)]">{{ row.label }}</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">{{ row.description }}</p>
          </div>
          <div class="flex shrink-0 items-center gap-3">
            <Slider
              :model-value="[row.value]"
              :min="-12"
              :max="12"
              :step="0.5"
              class="w-40"
              :aria-label="`${row.label}音量补偿 ${formatTrimDb(row.value)} dB`"
              @update:model-value="(v) => row.onUpdate(v[0] ?? row.value)"
            />
            <div class="relative w-[68px] text-right">
              <span class="block text-xs tabular-nums text-[var(--ok-text-muted)]">
                {{ formatTrimDb(row.value) }} dB
              </span>
              <!-- 判据是「补偿确实被 1.0 截掉」，不是「元素等于 1」：主控推满 + 0.0 dB 时元素也是 1，那不该提示。
                   ⚠️ 恒渲染 + `invisible` 切换，**不要用 `v-if`**；并绝对定位出流，避免提示占位把读数顶离
                   滑杆中心线 —— 出现 / 消失都不得推动滑杆、读数或改变行高。 -->
              <span
                class="absolute top-full right-0 whitespace-nowrap text-xs text-[var(--ok-text-disabled)]"
                :class="{ invisible: !row.truncated }"
                >已到上限</span
              >
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- ═══════════════════ Anki 制卡 ═══════════════════ -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">Anki 制卡</h3>
        <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
          需要 Anki 桌面版与 AnkiConnect 插件。
        </p>
      </header>

      <div class="space-y-5 px-5 pt-4 pb-5">
        <!-- 连接 -->
        <div>
          <h4 class="mb-3 text-[13px] font-medium text-[var(--ok-text-secondary)]">连接</h4>
          <div class="max-w-[420px]">
            <label class="mb-1.5 block text-[13px] text-[var(--ok-text-muted)]" for="anki-connect-url"
              >AnkiConnect 地址</label
            >
            <div class="relative">
              <input
                id="anki-connect-url"
                :value="ankiConnectUrl"
                class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] py-1 pr-10 pl-3 text-[14px] text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-muted)] focus-visible:ring-2 focus-visible:ring-ring"
                placeholder="http://localhost:8765"
                @input="(e) => onUpdateAnkiConnectUrl((e.target as HTMLInputElement).value)"
                @change="onPersist"
              />
              <ClearInputButton
                v-if="ankiConnectUrl"
                label="清空 AnkiConnect 地址"
                @clear="clearAndPersist(onUpdateAnkiConnectUrl)"
              />
            </div>
          </div>
        </div>

        <AnkiSettingsPanel :anki="ankiProfileSettings" />
      </div>
    </section>

    <!-- ═══════════════════ 通用 ═══════════════════ -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">通用</h3>
      </header>

      <div class="divide-y divide-[var(--ok-divider)] px-5 pt-1 pb-4">
        <!-- 界面主题 -->
        <div class="flex items-center justify-between gap-6 py-3">
          <p class="min-w-0 text-[14px] text-[var(--ok-text-primary)]">界面主题</p>
          <div
            class="inline-flex shrink-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] p-0.5"
            role="group"
            aria-label="界面主题"
          >
            <button
              class="h-8 cursor-pointer rounded-[6px] px-3.5 text-[14px] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)]"
              :class="
                themeMode === 'dark'
                  ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
                  : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
              "
              :aria-pressed="themeMode === 'dark'"
              @click="onUpdateThemeMode('dark')"
            >
              暗色
            </button>
            <button
              class="h-8 cursor-pointer rounded-[6px] px-3.5 text-[14px] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)]"
              :class="
                themeMode === 'light'
                  ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
                  : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
              "
              :aria-pressed="themeMode === 'light'"
              @click="onUpdateThemeMode('light')"
            >
              亮色
            </button>
          </div>
        </div>

        <!-- 搜索历史 -->
        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[14px] text-[var(--ok-text-primary)]">搜索历史上限</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">词汇 / 原文两种搜索模式各自计数。</p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <input
              :value="searchHistoryLimit"
              type="number"
              min="1"
              max="100"
              class="h-9 w-20 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 text-[14px] tabular-nums text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="搜索历史记录上限"
              @input="(e) => onUpdateSearchHistoryLimit(Number((e.target as HTMLInputElement).value))"
            />
            <span class="text-xs text-[var(--ok-text-muted)]">条</span>
            <button
              class="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3.5 text-[13px] font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)]"
              @click="onApplySearchHistoryLimit"
            >
              应用
            </button>
          </div>
        </div>

        <div class="flex items-center justify-between gap-6 py-3">
          <p class="min-w-0 text-[14px] text-[var(--ok-text-primary)]">记录无结果的搜索</p>
          <Switch
            :model-value="recordNoResultSearchHistory"
            aria-label="记录无结果的搜索"
            @update:model-value="(v) => onUpdateRecordNoResult(Boolean(v))"
          />
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { FileText, FolderOpen, Video } from '@lucide/vue';
import AnkiSettingsPanel from './anki/AnkiSettingsPanel.vue';
import DictionaryManager from './DictionaryManager.vue';
import DirectoryRootList from './DirectoryRootList.vue';
import LibrarySaveBar from './LibrarySaveBar.vue';
import TokenizerDictionaryPanel from './TokenizerDictionaryPanel.vue';
import TtsSettingsPanel from './TtsSettingsPanel.vue';
import WebDavSourcesPanel from './WebDavSourcesPanel.vue';
import { ClearInputButton } from './ui/input';
import { Slider } from './ui/slider';
import { Switch } from './ui/switch';
import type { TtsSettings, TtsSettingsPatch } from '@shared/types/tts.js';
import type { AnkiProfileSettingsController } from '../composables/useAnkiProfileSettings.js';
import type { WebDavSourceView } from '@shared/types/webdav.js';

interface Props {
  audioDirs: string[];
  lyricsDirs: string[];
  /** 视频目录（ADR-0027 §4）。接线未到位时缺省为空列表。 */
  videoDirs?: string[];
  webdavSources?: WebDavSourceView[];
  persistedWebdavSources?: WebDavSourceView[];
  isRebuilding: boolean;
  searchHistoryLimit: number;
  recordNoResultSearchHistory: boolean;
  themeMode: 'dark' | 'light';
  ankiConnectUrl: string;
  /** Anki profile 状态控制器（设置页与制卡 payload 共用同一份生效映射）。 */
  ankiProfileSettings: AnkiProfileSettingsController;
  /** TTS 设置本体（归 useSettings 所有）；引擎/声音的运行时状态由子面板自持。 */
  ttsSettings: TtsSettings;
  /** 音量补偿（ADR-0040）：三路的持久化校准系数，单位 dB（0 = 恒等）；Truncated = 补偿被 1.0 实际截掉。 */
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
  onRemoveAudioDir: (index: number) => void;
  onRemoveLyricsDir: (index: number) => void;
  onBrowseVideoDir?: () => void;
  onRemoveVideoDir?: (index: number) => void;
  onUpdateWebdavSources?: (sources: WebDavSourceView[], passwordUpdates: Record<string, string | null>) => void;
  onRemoveWebdavSource?: (sourceId: string) => void;
  onApplySearchHistoryLimit: () => void;
  onPersist: () => void;
  onUpdateSearchHistoryLimit: (v: number) => void;
  onUpdateRecordNoResult: (v: boolean) => void;
  onUpdateThemeMode: (v: 'dark' | 'light') => void;
  onUpdateSongVolumeTrimDb: (v: number) => void;
  onUpdateVideoVolumeTrimDb: (v: number) => void;
  onUpdateTtsVolumeTrimDb: (v: number) => void;
  onUpdateAnkiConnectUrl: (v: string) => void;
}

const props = defineProps<Props>();

const clearAndPersist = (update: (value: string) => void) => {
  update('');
  props.onPersist();
};

/** 视频目录列表：prop 缺省（接线未完成）时按空列表渲染，避免模板里到处判空。 */
const videoDirList = computed(() => props.videoDirs ?? []);
const browseVideoDir = () => props.onBrowseVideoDir?.();
const removeVideoDir = (index: number) => props.onRemoveVideoDir?.(index);

const librarySummary = computed(() => {
  const parts = [
    `${props.audioDirs.length} 个音频文件夹`,
    `${props.lyricsDirs.length} 个歌词文件夹`,
    `${videoDirList.value.length} 个视频文件夹`
  ];
  if ((props.webdavSources?.length ?? 0) > 0) {
    parts.push(`${props.webdavSources?.length} 个 WebDAV 来源`);
  }
  return parts.join(' · ');
});

/** dB 读数：正数带 `+`，零与负数不带（`0.0 dB` / `+2.5 dB` / `-6.0 dB`）。一位小数 = 0.5 dB 步进的真实精度。 */
const formatTrimDb = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)}`;

/**
 * 音量补偿三行（ADR-0040）。顺序是「基准 → 偏差」，与组合根的扇出顺序一致。
 * 行标签用「朗读」而不是分区名「语音合成」（那指引擎/声线/模型）；「歌曲」也不写成「歌曲与跟读」——
 * 单句播放的影子没有独立旋钮，它共享 owner 的同一个 songVolume。
 */
const volumeTrimRows = computed(() => [
  {
    key: 'song',
    label: '歌曲',
    description: '歌曲文件与跟读试听（单句播放）的电平。',
    value: props.songVolumeTrimDb,
    truncated: props.songTrimTruncated,
    onUpdate: props.onUpdateSongVolumeTrimDb
  },
  {
    key: 'video',
    label: '视频',
    description: '视频条目的播放电平。',
    value: props.videoVolumeTrimDb,
    truncated: props.videoTrimTruncated,
    onUpdate: props.onUpdateVideoVolumeTrimDb
  },
  {
    key: 'tts',
    label: '朗读',
    description: '词典与分词面板的 TTS 朗读电平。',
    value: props.ttsVolumeTrimDb,
    truncated: props.ttsTrimTruncated,
    onUpdate: props.onUpdateTtsVolumeTrimDb
  }
]);
</script>
