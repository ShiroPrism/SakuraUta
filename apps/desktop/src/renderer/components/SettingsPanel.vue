<template>
  <div
    class="ok-scroll min-h-0 flex-1 overflow-y-auto rounded-[14px] border border-[var(--ok-paper-border)] bg-[var(--ok-paper)] text-[var(--ok-paper-text)]"
  >
    <!-- 音乐库 -->
    <section class="border-b border-[var(--ok-paper-border)] px-5 py-4">
      <h4 class="mb-3 text-[10px] font-semibold uppercase tracking-widest text-[var(--ok-paper-subtle)]">音乐库</h4>
      <p class="mb-2 text-xs text-[var(--ok-paper-subtle)]">保存后会在后台触发 rebuild，可在顶部查看进度。</p>
      <div class="flex gap-1.5">
        <input
          :value="audioPath"
          class="min-w-0 flex-1 rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-3 py-2 text-sm outline-none transition focus:border-[var(--colorCurewink)] disabled:opacity-50"
          placeholder="例如：F:\Music\jp"
          :disabled="isRebuilding"
          @input="(e) => onUpdateAudioPath((e.target as HTMLInputElement).value)"
        />
        <button
          class="shrink-0 cursor-pointer rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-3 py-2 text-xs font-medium text-[var(--ok-paper-text)] transition hover:bg-[rgba(64,96,239,0.08)] disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isRebuilding"
          @click="onBrowseAudioPath"
        >
          浏览
        </button>
        <button
          class="shrink-0 cursor-pointer rounded-lg bg-[var(--colorCureidol)] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#d92a70] disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isRebuilding"
          @click="onApplyAudioPath"
        >
          保存并重建
        </button>
      </div>

      <div
        class="mt-3 inline-flex rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] p-0.5 text-xs"
      >
        <button
          class="rounded-md px-3 py-1.5 transition"
          :class="
            useSameLyricsPath
              ? 'bg-[var(--colorCureidol)] font-medium text-white'
              : 'text-[var(--ok-paper-muted)] hover:text-[var(--ok-paper-text)]'
          "
          :disabled="isRebuilding"
          @click="onUpdateUseSameLyricsPath(true)"
        >
          歌词同音乐路径
        </button>
        <button
          class="rounded-md px-3 py-1.5 transition"
          :class="
            !useSameLyricsPath
              ? 'bg-[var(--colorCureidol)] font-medium text-white'
              : 'text-[var(--ok-paper-muted)] hover:text-[var(--ok-paper-text)]'
          "
          :disabled="isRebuilding"
          @click="onUpdateUseSameLyricsPath(false)"
        >
          单独歌词路径
        </button>
      </div>

      <div v-if="!useSameLyricsPath" class="mt-2.5 flex gap-1.5">
        <input
          :value="lyricsPath"
          class="min-w-0 flex-1 rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-3 py-2 text-sm outline-none transition focus:border-[var(--colorCurewink)] disabled:opacity-50"
          placeholder="例如：F:\Music\jp\lyrics"
          :disabled="isRebuilding"
          @input="(e) => onUpdateLyricsPath((e.target as HTMLInputElement).value)"
        />
        <button
          class="shrink-0 cursor-pointer rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-3 py-2 text-xs font-medium text-[var(--ok-paper-text)] transition hover:bg-[rgba(64,96,239,0.08)] disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="isRebuilding"
          @click="onBrowseLyricsPath"
        >
          浏览
        </button>
      </div>
    </section>

    <!-- 词典数据库 -->
    <section class="border-b border-[var(--ok-paper-border)] px-5 py-4">
      <h4 class="mb-3 text-[10px] font-semibold uppercase tracking-widest text-[var(--ok-paper-subtle)]">词典数据库</h4>
      <p class="mb-2 text-xs leading-relaxed text-[var(--ok-paper-subtle)]">
        切换用于查词和释义补全的 SQLite 词典库。数据库需包含 `jmdict` 或 `jmdict_examples` 表，以及词条列和释义列。
      </p>
      <div class="flex gap-1.5">
        <input
          :value="dictionaryDbPath"
          class="min-w-0 flex-1 rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-3 py-2 text-sm outline-none transition focus:border-[var(--colorCurewink)]"
          placeholder="例如：F:\okashi\data\shogakukan-jc.db"
          @input="(e) => onUpdateDictionaryDbPath((e.target as HTMLInputElement).value)"
        />
        <button
          class="shrink-0 cursor-pointer rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-3 py-2 text-xs font-medium text-[var(--ok-paper-text)] transition hover:bg-[rgba(64,96,239,0.08)]"
          @click="onBrowseDictionaryDbPath"
        >
          浏览
        </button>
        <button
          class="shrink-0 cursor-pointer rounded-lg bg-[var(--colorCurewink)] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#3550d2]"
          @click="onApplyDictionaryDbPath"
        >
          应用
        </button>
      </div>
    </section>

    <!-- 界面外观 -->
    <section class="border-b border-[var(--ok-paper-border)] px-5 py-4">
      <h4 class="mb-3 text-[10px] font-semibold uppercase tracking-widest text-[var(--ok-paper-subtle)]">界面外观</h4>
      <div class="space-y-2.5 text-sm">
        <div class="flex items-center justify-between gap-3">
          <span class="text-[var(--ok-paper-muted)]">界面主题</span>
          <div
            class="inline-flex rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] p-0.5 text-xs"
          >
            <button
              class="rounded-md px-3 py-1.5 transition"
              :class="
                themeMode === 'dark'
                  ? 'bg-[var(--colorCurekyunkyun)] font-medium text-white'
                  : 'text-[var(--ok-paper-muted)] hover:text-[var(--ok-paper-text)]'
              "
              @click="onUpdateThemeMode('dark')"
            >
              暗色
            </button>
            <button
              class="rounded-md px-3 py-1.5 transition"
              :class="
                themeMode === 'light'
                  ? 'bg-[var(--colorCurewink)] font-medium text-white'
                  : 'text-[var(--ok-paper-muted)] hover:text-[var(--ok-paper-text)]'
              "
              @click="onUpdateThemeMode('light')"
            >
              亮色
            </button>
          </div>
        </div>

        <div class="flex items-center justify-between">
          <span class="text-[var(--ok-paper-muted)]">背景来源</span>
          <select
            :value="backgroundMode"
            class="rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-2.5 py-1.5 text-sm text-[var(--ok-paper-text)] outline-none"
            @change="(e) => onUpdateBackgroundMode((e.target as HTMLSelectElement).value as 'album-cover' | 'gradient')"
          >
            <option value="album-cover">专辑封面</option>
            <option value="gradient">默认渐变</option>
          </select>
        </div>

        <div class="flex items-center justify-between gap-3">
          <span class="text-[var(--ok-paper-muted)]">背景模糊</span>
          <div class="flex items-center gap-2">
            <input
              :value="backgroundBlur"
              type="range"
              min="0"
              max="40"
              step="1"
              class="w-40 accent-[#4060ef]"
              @input="(e) => onUpdateBackgroundBlur(Number((e.target as HTMLInputElement).value))"
            />
            <span class="w-9 text-right text-xs tabular-nums text-[var(--ok-paper-subtle)]"
              >{{ backgroundBlur }}px</span
            >
          </div>
        </div>

        <div class="flex items-center justify-between">
          <span class="text-[var(--ok-paper-muted)]">歌词注音</span>
          <label class="flex cursor-pointer items-center gap-2">
            <input
              :checked="furiganaEnabled"
              type="checkbox"
              class="h-4 w-4 accent-[#4060ef]"
              @change="(e) => onUpdateFuriganaEnabled((e.target as HTMLInputElement).checked)"
            />
            <span class="text-xs text-[var(--ok-paper-subtle)]">显示假名注音</span>
          </label>
        </div>
      </div>
    </section>

    <!-- 搜索历史 -->
    <section class="border-b border-[var(--ok-paper-border)] px-5 py-4">
      <h4 class="mb-3 text-[10px] font-semibold uppercase tracking-widest text-[var(--ok-paper-subtle)]">搜索历史</h4>
      <div class="flex items-center gap-2">
        <input
          :value="searchHistoryLimit"
          type="number"
          min="1"
          max="100"
          class="w-20 rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-3 py-1.5 text-sm tabular-nums outline-none"
          @input="(e) => onUpdateSearchHistoryLimit(Number((e.target as HTMLInputElement).value))"
        />
        <span class="text-xs text-[var(--ok-paper-subtle)]">条上限</span>
        <button
          class="ml-auto cursor-pointer rounded-lg bg-[var(--colorCurewink)] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#3550d2]"
          @click="onApplySearchHistoryLimit"
        >
          应用
        </button>
      </div>
      <label class="mt-2.5 flex cursor-pointer items-center gap-2 text-sm text-[var(--ok-paper-text)]">
        <input
          :checked="recordNoResultSearchHistory"
          type="checkbox"
          class="h-4 w-4 accent-[#4060ef]"
          @change="(e) => onUpdateRecordNoResult((e.target as HTMLInputElement).checked)"
        />
        <span>将无结果的搜索写入历史记录</span>
      </label>
    </section>

    <!-- Anki 制卡 -->
    <section class="px-5 py-4">
      <h4 class="mb-1 text-[10px] font-semibold uppercase tracking-widest text-[var(--ok-paper-subtle)]">Anki 制卡</h4>
      <p class="mb-3 text-xs leading-relaxed text-[var(--ok-paper-subtle)]">
        需要 Anki 桌面版 + AnkiConnect 插件。默认笔记类型为 eggrolls-JLPT10k-v3，卡片模板为"日-中"。
      </p>
      <div class="grid grid-cols-2 gap-x-3 gap-y-3">
        <div>
          <label class="mb-1 block text-[10px] font-medium text-[var(--ok-paper-subtle)]">AnkiConnect 地址</label>
          <input
            :value="ankiConnectUrl"
            class="w-full rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-3 py-2 text-sm outline-none transition focus:border-[var(--colorCurewink)]"
            placeholder="http://localhost:8765"
            @input="(e) => onUpdateAnkiConnectUrl((e.target as HTMLInputElement).value)"
            @change="onPersist"
          />
        </div>
        <div>
          <label class="mb-1 block text-[10px] font-medium text-[var(--ok-paper-subtle)]">默认牌组</label>
          <input
            :value="ankiDeckName"
            class="w-full rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-3 py-2 text-sm outline-none transition focus:border-[var(--colorCurewink)]"
            placeholder="eggrolls-JLPT10k-v3"
            @input="(e) => onUpdateAnkiDeckName((e.target as HTMLInputElement).value)"
            @change="onPersist"
          />
        </div>
        <div>
          <label class="mb-1 block text-[10px] font-medium text-[var(--ok-paper-subtle)]">笔记类型</label>
          <input
            :value="ankiNoteType"
            class="w-full rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-3 py-2 text-sm outline-none transition focus:border-[var(--colorCurewink)]"
            placeholder="eggrolls-JLPT10k-v3"
            @input="(e) => onUpdateAnkiNoteType((e.target as HTMLInputElement).value)"
            @change="onPersist"
          />
        </div>
        <div class="col-span-2">
          <label class="mb-1 block text-[10px] font-medium text-[var(--ok-paper-subtle)]">collection.media 路径</label>
          <div class="flex gap-1.5">
            <input
              :value="ankiMediaPath"
              class="min-w-0 flex-1 rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-3 py-2 text-sm outline-none transition focus:border-[var(--colorCurewink)]"
              placeholder="C:\Users\you\AppData\Roaming\Anki2\User 1\collection.media"
              @input="(e) => onUpdateAnkiMediaPath((e.target as HTMLInputElement).value)"
              @change="onPersist"
            />
            <button
              class="shrink-0 cursor-pointer rounded-lg border border-[var(--ok-paper-border)] bg-[rgba(255,255,255,0.88)] px-3 py-2 text-xs font-medium text-[var(--ok-paper-text)] transition hover:bg-[rgba(64,96,239,0.08)]"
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
  audioPath: string;
  lyricsPath: string;
  useSameLyricsPath: boolean;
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
  onBrowseAudioPath: () => void;
  onApplyAudioPath: () => void;
  onBrowseLyricsPath: () => void;
  onBrowseDictionaryDbPath: () => void;
  onBrowseAnkiMediaPath: () => void;
  onApplyDictionaryDbPath: () => void;
  onApplySearchHistoryLimit: () => void;
  onPersist: () => void;
  onUpdateAudioPath: (v: string) => void;
  onUpdateLyricsPath: (v: string) => void;
  onUpdateUseSameLyricsPath: (v: boolean) => void;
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
