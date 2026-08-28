<template>
  <div
    class="ok-scroll min-h-0 flex-1 overflow-y-auto rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] text-[var(--ok-text-primary)]"
  >
    <!-- 音乐库 -->
    <section class="border-b border-[var(--ok-border)] px-5 py-4">
      <h4 class="mb-3 text-[10px] font-semibold uppercase tracking-widest text-[var(--ok-text-muted)]">音乐库</h4>
      <p class="mb-2 text-xs text-[var(--ok-text-muted)]">保存后会在后台触发 rebuild，可在顶部查看进度。</p>

      <!-- 音频文件夹列表 -->
      <div class="mb-1.5 flex items-center justify-between">
        <span class="text-xs font-medium text-[var(--ok-text-secondary)]">音频文件夹</span>
        <button
          class="shrink-0 cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-2.5 py-1 text-xs font-medium text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="isRebuilding"
          @click="onBrowseAudioDir"
        >
          + 添加文件夹
        </button>
      </div>
      <div v-if="audioDirs.length > 0" class="mb-3 space-y-1.5">
        <div
          v-for="(dir, index) in audioDirs"
          :key="'audio-' + index"
          class="flex items-center gap-2 rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-sm"
        >
          <svg class="h-4 w-4 shrink-0 text-[var(--ok-brand-text)]" viewBox="0 0 20 20" fill="currentColor">
            <path
              fill-rule="evenodd"
              d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
              clip-rule="evenodd"
            />
          </svg>
          <span class="min-w-0 flex-1 truncate text-[var(--ok-text-primary)]">{{ dir }}</span>
          <button
            class="shrink-0 cursor-pointer text-[var(--ok-text-muted)] transition-colors hover:text-[var(--ok-danger)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
            :disabled="isRebuilding"
            @click="onRemoveAudioDir(index)"
          >
            <svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
              <path
                d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"
              />
            </svg>
          </button>
        </div>
      </div>
      <p v-else class="mb-3 text-xs text-[var(--ok-text-muted)]">暂无音频文件夹，点击上方按钮添加。</p>

      <!-- 歌词文件夹列表 -->
      <div class="mb-1.5 flex items-center justify-between">
        <span class="text-xs font-medium text-[var(--ok-text-secondary)]">歌词文件夹</span>
        <button
          class="shrink-0 cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-2.5 py-1 text-xs font-medium text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="isRebuilding"
          @click="onBrowseLyricsDir"
        >
          + 添加文件夹
        </button>
      </div>
      <div v-if="lyricsDirs.length > 0" class="mb-3 space-y-1.5">
        <div
          v-for="(dir, index) in lyricsDirs"
          :key="'lyrics-' + index"
          class="flex items-center gap-2 rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-sm"
        >
          <svg class="h-4 w-4 shrink-0 text-[var(--ok-brand-text)]" viewBox="0 0 20 20" fill="currentColor">
            <path
              fill-rule="evenodd"
              d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
              clip-rule="evenodd"
            />
          </svg>
          <span class="min-w-0 flex-1 truncate text-[var(--ok-text-primary)]">{{ dir }}</span>
          <button
            class="shrink-0 cursor-pointer text-[var(--ok-text-muted)] transition-colors hover:text-[var(--ok-danger)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
            :disabled="isRebuilding"
            @click="onRemoveLyricsDir(index)"
          >
            <svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
              <path
                d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"
              />
            </svg>
          </button>
        </div>
      </div>
      <p v-else class="mb-3 text-xs text-[var(--ok-text-muted)]">暂无歌词文件夹，点击上方按钮添加。</p>

      <button
        class="w-full cursor-pointer rounded-lg bg-[var(--ok-brand)] px-3 py-2 text-xs font-semibold text-[var(--ok-brand-foreground)] transition-colors hover:bg-[var(--ok-brand-hover)] active:bg-[var(--ok-brand-active)] disabled:cursor-not-allowed disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
        :disabled="isRebuilding"
        @click="onApplyLibraryPath"
      >
        保存并重建
      </button>
    </section>

    <!-- 词典数据库 -->
    <section class="border-b border-[var(--ok-border)] px-5 py-4">
      <h4 class="mb-3 text-[10px] font-semibold uppercase tracking-widest text-[var(--ok-text-muted)]">词典数据库</h4>
      <p class="mb-2 text-xs leading-relaxed text-[var(--ok-text-muted)]">
        切换用于查词和释义补全的 SQLite 词典库。数据库需包含 `jmdict` 或 `jmdict_examples` 表，以及词条列和释义列。
      </p>
      <div class="flex gap-1.5">
        <input
          :value="dictionaryDbPath"
          class="min-w-0 flex-1 rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-sm outline-none transition focus:border-[var(--ok-brand-text)]"
          placeholder="例如：F:\okashi\data\shogakukan-jc.db"
          @input="(e) => onUpdateDictionaryDbPath((e.target as HTMLInputElement).value)"
        />
        <button
          class="shrink-0 cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-xs font-medium text-[var(--ok-text-primary)] transition hover:bg-[var(--ok-control-hover)]"
          @click="onBrowseDictionaryDbPath"
        >
          浏览
        </button>
        <button
          class="shrink-0 cursor-pointer rounded-lg bg-[var(--ok-brand)] px-3 py-2 text-xs font-semibold text-[var(--ok-brand-foreground)] transition-colors hover:bg-[var(--ok-brand-hover)] active:bg-[var(--ok-brand-active)]"
          @click="onApplyDictionaryDbPath"
        >
          应用
        </button>
      </div>
    </section>

    <!-- 界面外观 -->
    <section class="border-b border-[var(--ok-border)] px-5 py-4">
      <h4 class="mb-3 text-[10px] font-semibold uppercase tracking-widest text-[var(--ok-text-muted)]">界面外观</h4>
      <div class="space-y-2.5 text-sm">
        <div class="flex items-center justify-between gap-3">
          <span class="text-[var(--ok-text-secondary)]">界面主题</span>
          <div class="inline-flex rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] p-0.5 text-xs">
            <button
              class="cursor-pointer rounded-md px-3 py-1.5 transition-colors"
              :class="
                themeMode === 'dark'
                  ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
                  : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
              "
              @click="onUpdateThemeMode('dark')"
            >
              暗色
            </button>
            <button
              class="cursor-pointer rounded-md px-3 py-1.5 transition-colors"
              :class="
                themeMode === 'light'
                  ? 'bg-[var(--ok-brand-subtle)] font-medium text-[var(--ok-brand-text)]'
                  : 'text-[var(--ok-text-secondary)] hover:text-[var(--ok-text-primary)]'
              "
              @click="onUpdateThemeMode('light')"
            >
              亮色
            </button>
          </div>
        </div>

        <div class="flex items-center justify-between">
          <span class="text-[var(--ok-text-secondary)]">背景来源</span>
          <select
            :value="backgroundMode"
            class="cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-2.5 py-1.5 text-sm text-[var(--ok-text-primary)] outline-none transition-colors focus:border-[var(--ok-brand-text)]"
            @change="(e) => onUpdateBackgroundMode((e.target as HTMLSelectElement).value as 'album-cover' | 'gradient')"
          >
            <option value="album-cover">专辑封面</option>
            <option value="gradient">默认底色</option>
          </select>
        </div>

        <div class="flex items-center justify-between gap-3">
          <span class="text-[var(--ok-text-secondary)]">背景模糊</span>
          <div class="flex items-center gap-2">
            <input
              :value="backgroundBlur"
              type="range"
              min="0"
              max="40"
              step="1"
              class="w-40 accent-[var(--ok-brand)]"
              @input="(e) => onUpdateBackgroundBlur(Number((e.target as HTMLInputElement).value))"
            />
            <span class="w-9 text-right text-xs tabular-nums text-[var(--ok-text-muted)]">{{ backgroundBlur }}px</span>
          </div>
        </div>

        <div class="flex items-center justify-between">
          <span class="text-[var(--ok-text-secondary)]">歌词注音</span>
          <label class="flex cursor-pointer items-center gap-2">
            <input
              :checked="furiganaEnabled"
              type="checkbox"
              class="h-4 w-4 accent-[var(--ok-brand)]"
              @change="(e) => onUpdateFuriganaEnabled((e.target as HTMLInputElement).checked)"
            />
            <span class="text-xs text-[var(--ok-text-muted)]">显示假名注音</span>
          </label>
        </div>
      </div>
    </section>

    <!-- 搜索历史 -->
    <section class="border-b border-[var(--ok-border)] px-5 py-4">
      <h4 class="mb-3 text-[10px] font-semibold uppercase tracking-widest text-[var(--ok-text-muted)]">搜索历史</h4>
      <div class="flex items-center gap-2">
        <input
          :value="searchHistoryLimit"
          type="number"
          min="1"
          max="100"
          class="w-20 rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-sm tabular-nums outline-none transition-colors focus:border-[var(--ok-brand-text)]"
          @input="(e) => onUpdateSearchHistoryLimit(Number((e.target as HTMLInputElement).value))"
        />
        <span class="text-xs text-[var(--ok-text-muted)]">条上限</span>
        <button
          class="ml-auto cursor-pointer rounded-lg bg-[var(--ok-brand)] px-3 py-1.5 text-xs font-semibold text-[var(--ok-brand-foreground)] transition-colors hover:bg-[var(--ok-brand-hover)] active:bg-[var(--ok-brand-active)]"
          @click="onApplySearchHistoryLimit"
        >
          应用
        </button>
      </div>
      <label class="mt-2.5 flex cursor-pointer items-center gap-2 text-sm text-[var(--ok-text-primary)]">
        <input
          :checked="recordNoResultSearchHistory"
          type="checkbox"
          class="h-4 w-4 accent-[var(--ok-brand)]"
          @change="(e) => onUpdateRecordNoResult((e.target as HTMLInputElement).checked)"
        />
        <span>将无结果的搜索写入历史记录</span>
      </label>
    </section>

    <!-- Anki 制卡 -->
    <section class="px-5 py-4">
      <h4 class="mb-1 text-[10px] font-semibold uppercase tracking-widest text-[var(--ok-text-muted)]">Anki 制卡</h4>
      <p class="mb-3 text-xs leading-relaxed text-[var(--ok-text-muted)]">
        需要 Anki 桌面版 + AnkiConnect 插件。默认笔记类型为 eggrolls-JLPT10k-v3，卡片模板为"日-中"。
      </p>
      <div class="grid grid-cols-2 gap-x-3 gap-y-3">
        <div>
          <label class="mb-1 block text-[10px] font-medium text-[var(--ok-text-muted)]">AnkiConnect 地址</label>
          <input
            :value="ankiConnectUrl"
            class="w-full rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-sm outline-none transition focus:border-[var(--ok-brand-text)]"
            placeholder="http://localhost:8765"
            @input="(e) => onUpdateAnkiConnectUrl((e.target as HTMLInputElement).value)"
            @change="onPersist"
          />
        </div>
        <div>
          <label class="mb-1 block text-[10px] font-medium text-[var(--ok-text-muted)]">默认牌组</label>
          <input
            :value="ankiDeckName"
            class="w-full rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-sm outline-none transition focus:border-[var(--ok-brand-text)]"
            placeholder="eggrolls-JLPT10k-v3"
            @input="(e) => onUpdateAnkiDeckName((e.target as HTMLInputElement).value)"
            @change="onPersist"
          />
        </div>
        <div>
          <label class="mb-1 block text-[10px] font-medium text-[var(--ok-text-muted)]">笔记类型</label>
          <input
            :value="ankiNoteType"
            class="w-full rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-sm outline-none transition focus:border-[var(--ok-brand-text)]"
            placeholder="eggrolls-JLPT10k-v3"
            @input="(e) => onUpdateAnkiNoteType((e.target as HTMLInputElement).value)"
            @change="onPersist"
          />
        </div>
        <div class="col-span-2">
          <label class="mb-1 block text-[10px] font-medium text-[var(--ok-text-muted)]">collection.media 路径</label>
          <div class="flex gap-1.5">
            <input
              :value="ankiMediaPath"
              class="min-w-0 flex-1 rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-sm outline-none transition focus:border-[var(--ok-brand-text)]"
              placeholder="C:\Users\you\AppData\Roaming\Anki2\User 1\collection.media"
              @input="(e) => onUpdateAnkiMediaPath((e.target as HTMLInputElement).value)"
              @change="onPersist"
            />
            <button
              class="shrink-0 cursor-pointer rounded-lg border border-[var(--ok-border)] bg-[var(--ok-control-bg)] px-3 py-2 text-xs font-medium text-[var(--ok-text-primary)] transition hover:bg-[var(--ok-control-hover)]"
              @click="onBrowseAnkiMediaPath"
            >
              浏览
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
interface Props {
  audioDirs: string[];
  lyricsDirs: string[];
  dictionaryDbPath: string;
  isRebuilding: boolean;
  searchHistoryLimit: number;
  recordNoResultSearchHistory: boolean;
  themeMode: 'dark' | 'light';
  backgroundMode: 'album-cover' | 'gradient';
  backgroundBlur: number;
  furiganaEnabled: boolean;
  ankiConnectUrl: string;
  ankiDeckName: string;
  ankiNoteType: string;
  ankiMediaPath: string;
  onBrowseAudioDir: () => void;
  onApplyLibraryPath: () => void;
  onBrowseLyricsDir: () => void;
  onRemoveAudioDir: (index: number) => void;
  onRemoveLyricsDir: (index: number) => void;
  onBrowseDictionaryDbPath: () => void;
  onBrowseAnkiMediaPath: () => void;
  onApplyDictionaryDbPath: () => void;
  onApplySearchHistoryLimit: () => void;
  onPersist: () => void;
  onUpdateDictionaryDbPath: (v: string) => void;
  onUpdateSearchHistoryLimit: (v: number) => void;
  onUpdateRecordNoResult: (v: boolean) => void;
  onUpdateThemeMode: (v: 'dark' | 'light') => void;
  onUpdateBackgroundMode: (v: 'album-cover' | 'gradient') => void;
  onUpdateBackgroundBlur: (v: number) => void;
  onUpdateFuriganaEnabled: (v: boolean) => void;
  onUpdateAnkiConnectUrl: (v: string) => void;
  onUpdateAnkiDeckName: (v: string) => void;
  onUpdateAnkiNoteType: (v: string) => void;
  onUpdateAnkiMediaPath: (v: string) => void;
}

defineProps<Props>();
</script>
