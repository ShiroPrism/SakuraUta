<template>
  <div class="space-y-4">
    <!-- ═══════════════════ 音乐库 ═══════════════════ -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">音乐库</h3>
        <p class="mt-1 text-xs leading-relaxed text-[var(--ok-text-muted)]">
          保存后会立即在后台重建索引，进度显示在窗口顶部。
        </p>
      </header>

      <div class="space-y-5 px-5 pt-4 pb-5">
        <!-- 音频文件夹 -->
        <div>
          <div class="mb-1.5 flex items-center justify-between gap-3">
            <h4 class="text-xs font-medium text-[var(--ok-text-secondary)]">音频文件夹</h4>
            <button
              class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-xs font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:border-[var(--ok-border-emphasis)] disabled:text-[var(--ok-text-disabled)]"
              :disabled="isRebuilding"
              @click="onBrowseAudioDir"
            >
              <Plus class="size-3.5" aria-hidden="true" />
              添加
            </button>
          </div>
          <ul v-if="audioDirs.length > 0" class="divide-y divide-[var(--ok-divider)]">
            <li v-for="(dir, index) in audioDirs" :key="'audio-' + index" class="flex items-center gap-3 py-2">
              <FolderOpen class="size-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate text-[13px] text-[var(--ok-text-primary)]" :title="dir">
                {{ dir }}
              </span>
              <button
                class="shrink-0 cursor-pointer rounded-md p-1 text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-danger)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
                :disabled="isRebuilding"
                :aria-label="`移除音频文件夹 ${dir}`"
                @click="onRemoveAudioDir(index)"
              >
                <X class="size-3.5" aria-hidden="true" />
              </button>
            </li>
          </ul>
          <p v-else class="py-1 text-xs text-[var(--ok-text-muted)]">
            尚未添加音频文件夹，点击右上角「添加」选择目录。
          </p>
        </div>

        <!-- 歌词文件夹 -->
        <div>
          <div class="mb-1.5 flex items-center justify-between gap-3">
            <h4 class="text-xs font-medium text-[var(--ok-text-secondary)]">歌词文件夹</h4>
            <button
              class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-xs font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:border-[var(--ok-border-emphasis)] disabled:text-[var(--ok-text-disabled)]"
              :disabled="isRebuilding"
              @click="onBrowseLyricsDir"
            >
              <Plus class="size-3.5" aria-hidden="true" />
              添加
            </button>
          </div>
          <ul v-if="lyricsDirs.length > 0" class="divide-y divide-[var(--ok-divider)]">
            <li v-for="(dir, index) in lyricsDirs" :key="'lyrics-' + index" class="flex items-center gap-3 py-2">
              <FileText class="size-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate text-[13px] text-[var(--ok-text-primary)]" :title="dir">
                {{ dir }}
              </span>
              <button
                class="shrink-0 cursor-pointer rounded-md p-1 text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-danger)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
                :disabled="isRebuilding"
                :aria-label="`移除歌词文件夹 ${dir}`"
                @click="onRemoveLyricsDir(index)"
              >
                <X class="size-3.5" aria-hidden="true" />
              </button>
            </li>
          </ul>
          <p v-else class="py-1 text-xs text-[var(--ok-text-muted)]">
            尚未添加歌词文件夹，目录中需至少包含一个 .lrc 文件。
          </p>
        </div>

        <!-- 视频文件夹（ADR-0027 §4）：与视频同目录树的外挂字幕（.ass/.srt）由此进入曲库。
             没有配套字幕的视频不产生条目，因此目录里没有字幕时不会有任何新增。
             整块以「接线是否到位」为准渲染：回调由组合根经 useViewBindings 透传，
             在它到位前整块不出现，而不是给用户一个点了没反应的「添加」。 -->
        <div v-if="onBrowseVideoDir">
          <div class="mb-1.5 flex items-center justify-between gap-3">
            <h4 class="text-xs font-medium text-[var(--ok-text-secondary)]">视频文件夹</h4>
            <button
              class="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-2.5 text-xs font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)] disabled:cursor-not-allowed disabled:border-[var(--ok-border-emphasis)] disabled:text-[var(--ok-text-disabled)]"
              :disabled="isRebuilding"
              @click="onBrowseVideoDir?.()"
            >
              <Plus class="size-3.5" aria-hidden="true" />
              添加
            </button>
          </div>
          <ul v-if="videoDirList.length > 0" class="divide-y divide-[var(--ok-divider)]">
            <li v-for="(dir, index) in videoDirList" :key="'video-' + index" class="flex items-center gap-3 py-2">
              <Video class="size-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate text-[13px] text-[var(--ok-text-primary)]" :title="dir">
                {{ dir }}
              </span>
              <button
                class="shrink-0 cursor-pointer rounded-md p-1 text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-danger)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
                :disabled="isRebuilding"
                :aria-label="`移除视频文件夹 ${dir}`"
                @click="onRemoveVideoDir?.(index)"
              >
                <X class="size-3.5" aria-hidden="true" />
              </button>
            </li>
          </ul>
          <p v-else class="py-1 text-xs text-[var(--ok-text-muted)]">
            尚未添加视频文件夹（可留空）。目录中需有同名外挂字幕（.ass / .srt）的 .mkv / .mp4 才会入库。
          </p>
        </div>
      </div>

      <footer
        class="flex items-center justify-between gap-4 rounded-b-[10px] border-t border-[var(--ok-divider)] px-5 py-3.5"
      >
        <p
          class="min-w-0 truncate text-xs"
          :class="isRebuilding ? 'text-[var(--ok-text-secondary)]' : 'text-[var(--ok-text-muted)]'"
        >
          {{
            isRebuilding
              ? '正在后台重建索引，完成后歌曲列表会自动刷新…'
              : `${audioDirs.length} 个音频文件夹 · ${lyricsDirs.length} 个歌词文件夹${videoDirList.length > 0 ? ` · ${videoDirList.length} 个视频文件夹` : ''}`
          }}
        </p>
        <button
          class="inline-flex h-8 shrink-0 cursor-pointer items-center rounded-md bg-[var(--ok-brand)] px-3.5 text-xs font-semibold text-[var(--ok-brand-foreground)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-brand-hover)] active:bg-[var(--ok-brand-active)] disabled:cursor-not-allowed disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="isRebuilding"
          @click="onApplyLibraryPath"
        >
          保存并重建
        </button>
      </footer>
    </section>

    <!-- ═══════════════════ 释义词典 ═══════════════════ -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">释义词典</h3>
        <p class="mt-1 text-xs leading-relaxed text-[var(--ok-text-muted)]">
          导入 Yomitan .zip 词典后，点击歌词或统计里的单词即可查看释义。
          它决定「切出来的词是什么意思」；决定「怎么切」的是下面的分词词典。
        </p>
      </header>
      <div class="px-5 pt-4 pb-5">
        <DictionaryManager />
      </div>
    </section>

    <!-- ═══════════════════ 分词词典 ═══════════════════ -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">分词词典</h3>
        <p class="mt-1 text-xs leading-relaxed text-[var(--ok-text-muted)]">
          官方只提供四套日语分词词典；换词典会改变切分结果与每个词的词典形、读音，
          因此切换后需要重建一次索引；在此之前查询仍按当前词典工作。
          其他语言不做分词，请使用搜索页的「原文搜索」。已安装的非日语词典不会出现在此列表， 也不会被自动删除。
        </p>
      </header>
      <div class="px-5 pt-4 pb-5">
        <TokenizerDictionaryPanel />
      </div>
    </section>

    <!-- ═══════════════════ 语音合成 ═══════════════════ -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">语音合成</h3>
        <p class="mt-1 text-xs leading-relaxed text-[var(--ok-text-muted)]">
          由本机 VOICEVOX 引擎提供单词 / 整句朗读（释义弹窗与分词面板的朗读按钮）。
          引擎需自行安装；语音模型决定可用角色。
        </p>
      </header>
      <div class="px-5 pt-4 pb-5">
        <TtsSettingsPanel
          :engine-path="ttsEnginePath"
          :voice-id="ttsVoiceId"
          :speed="ttsSpeed"
          :on-save-tts-settings="onSaveTtsSettings"
        />
      </div>
    </section>

    <!-- ═══════════════════ 音量补偿 ═══════════════════ -->
    <!-- 三路持久化校准系数（ADR-0040），单位 dB（amplitude）：与底栏主控相乘后落到该源的媒体实例。
         实时生效（无 draft、无防抖、零按钮 —— 跟随 backgroundBlur 的模式而非 TTS 语速），
         持久化由 useUiPreferences 的 watcher 承担。
         三行共用同一段 markup 是刻意的：滑杆规格、读数格式、上限提示必须一致，不该靠复制粘贴维持。 -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">音量补偿</h3>
        <p class="mt-1 text-xs leading-relaxed text-[var(--ok-text-muted)]">
          按媒体源微调相对电平。底栏音量是全路的共同基准，实际电平 = 底栏音量 × 补偿，上限 100%。
        </p>
      </header>

      <div class="divide-y divide-[var(--ok-divider)] px-5 pt-1 pb-4">
        <div v-for="row in volumeTrimRows" :key="row.key" class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[13px] text-[var(--ok-text-primary)]">{{ row.label }}</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">{{ row.description }}</p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <input
              :value="row.value"
              type="range"
              min="-12"
              max="12"
              step="0.5"
              class="w-40 accent-[var(--ok-brand)]"
              :aria-label="`${row.label}音量补偿 ${formatTrimDb(row.value)} dB`"
              @input="(e) => row.onUpdate(Number((e.target as HTMLInputElement).value))"
            />
            <span class="w-[68px] text-right text-xs tabular-nums text-[var(--ok-text-muted)]">
              {{ formatTrimDb(row.value) }} dB
            </span>
            <!-- 判据是「补偿确实被 1.0 截掉」，不是「元素等于 1」：主控推满 + 0.0 dB 时元素也是 1，那不该提示。
                 ⚠️ 恒渲染 + `invisible` 切换，**不要用 `v-if`**：这个 span 在右对齐的 flex 簇里，v-if 插入会把滑杆
                 整体左推约 70px —— 用户正在拖动时滑杆会从指针底下溜走，越过阈值就来回抖动。 -->
            <span
              class="whitespace-nowrap text-xs text-[var(--ok-text-disabled)]"
              :class="{ invisible: !row.truncated }"
              >· 已到上限</span
            >
          </div>
        </div>
      </div>
    </section>

    <!-- ═══════════════════ 界面外观 ═══════════════════ -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">界面外观</h3>
      </header>

      <div class="divide-y divide-[var(--ok-divider)] px-5 pt-1 pb-4">
        <!-- 界面主题 -->
        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[13px] text-[var(--ok-text-primary)]">界面主题</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">暗色为默认工作模式，亮色为等价推导的日间模式。</p>
          </div>
          <div
            class="inline-flex shrink-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] p-0.5"
            role="group"
            aria-label="界面主题"
          >
            <button
              class="h-8 cursor-pointer rounded-[6px] px-3.5 text-[13px] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)]"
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
              class="h-8 cursor-pointer rounded-[6px] px-3.5 text-[13px] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)]"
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

        <!-- 背景来源 -->
        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[13px] text-[var(--ok-text-primary)]">背景来源</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">专辑封面跟随当前播放歌曲；默认底色为纯色页面背景。</p>
          </div>
          <Select
            class="shrink-0"
            :model-value="backgroundMode"
            @update:model-value="(v) => onUpdateBackgroundMode(v as BackgroundMode)"
          >
            <SelectTrigger class="w-[168px] justify-between" aria-label="背景来源">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="album-cover">专辑封面</SelectItem>
              <SelectItem value="flat">默认底色</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <!-- 背景模糊 -->
        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p
              class="text-[13px]"
              :class="blurAvailable ? 'text-[var(--ok-text-primary)]' : 'text-[var(--ok-text-secondary)]'"
            >
              背景模糊
            </p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
              {{
                blurAvailable
                  ? '只作用于专辑封面背景，数值越大越朦胧。'
                  : '默认底色模式下没有图像可模糊，切换到专辑封面后可调。'
              }}
            </p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <input
              :value="backgroundBlur"
              type="range"
              min="0"
              max="40"
              step="1"
              :disabled="!blurAvailable"
              class="w-40 accent-[var(--ok-brand)] disabled:cursor-not-allowed disabled:opacity-40"
              :aria-label="`背景模糊 ${backgroundBlur} 像素`"
              @input="(e) => onUpdateBackgroundBlur(Number((e.target as HTMLInputElement).value))"
            />
            <span
              class="w-10 text-right text-xs tabular-nums"
              :class="blurAvailable ? 'text-[var(--ok-text-muted)]' : 'text-[var(--ok-text-disabled)]'"
            >
              {{ backgroundBlur }}px
            </span>
          </div>
        </div>

        <!-- 歌词注音 -->
        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[13px] text-[var(--ok-text-primary)]">歌词注音</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">在歌词上方显示假名注音，也可在歌词区右键切换。</p>
          </div>
          <label class="flex shrink-0 cursor-pointer items-center gap-2">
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

    <!-- ═══════════════════ 搜索历史 ═══════════════════ -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">搜索历史</h3>
      </header>

      <div class="divide-y divide-[var(--ok-divider)] px-5 pt-1 pb-4">
        <div class="flex items-center justify-between gap-6 py-3">
          <div class="min-w-0">
            <p class="text-[13px] text-[var(--ok-text-primary)]">记录上限</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
              词汇 / 原文两种搜索模式各自保留；点击「应用」后，超出上限的最早记录会被立即移除。
            </p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <input
              :value="searchHistoryLimit"
              type="number"
              min="1"
              max="100"
              class="h-9 w-20 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3 text-[13px] tabular-nums text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring"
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
          <div class="min-w-0">
            <p class="text-[13px] text-[var(--ok-text-primary)]">记录无结果的搜索</p>
            <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">勾选后，没有命中任何歌曲的搜索也会进入历史记录。</p>
          </div>
          <label class="flex shrink-0 cursor-pointer items-center gap-2">
            <input
              :checked="recordNoResultSearchHistory"
              type="checkbox"
              class="h-4 w-4 accent-[var(--ok-brand)]"
              @change="(e) => onUpdateRecordNoResult((e.target as HTMLInputElement).checked)"
            />
            <span class="text-xs text-[var(--ok-text-muted)]">写入历史</span>
          </label>
        </div>
      </div>
    </section>

    <!-- ═══════════════════ Anki 制卡 ═══════════════════ -->
    <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
      <header class="px-5 pt-4">
        <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">Anki 制卡</h3>
        <p class="mt-1 text-xs leading-relaxed text-[var(--ok-text-muted)]">
          需要 Anki 桌面版 + AnkiConnect 插件；笔记类型缺失时会按 eggrolls-JLPT10k-v3
          字段自动创建，卡片模板为「日-中」。
        </p>
      </header>

      <div class="space-y-5 px-5 pt-4 pb-5">
        <!-- 连接 -->
        <div>
          <h4 class="mb-3 text-xs font-medium text-[var(--ok-text-secondary)]">连接</h4>
          <div class="max-w-[420px]">
            <label class="mb-1.5 block text-xs text-[var(--ok-text-muted)]" for="anki-connect-url"
              >AnkiConnect 地址</label
            >
            <div class="relative">
              <input
                id="anki-connect-url"
                :value="ankiConnectUrl"
                class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] py-1 pr-10 pl-3 text-[13px] text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-muted)] focus-visible:ring-2 focus-visible:ring-ring"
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

        <!-- 制卡 -->
        <div>
          <h4 class="mb-3 text-xs font-medium text-[var(--ok-text-secondary)]">制卡</h4>
          <div class="grid grid-cols-2 gap-x-4 gap-y-4">
            <div>
              <label class="mb-1.5 block text-xs text-[var(--ok-text-muted)]" for="anki-deck-name">默认牌组</label>
              <div class="relative">
                <input
                  id="anki-deck-name"
                  :value="ankiDeckName"
                  class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] py-1 pr-10 pl-3 text-[13px] text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-muted)] focus-visible:ring-2 focus-visible:ring-ring"
                  placeholder="eggrolls-JLPT10k-v3"
                  @input="(e) => onUpdateAnkiDeckName((e.target as HTMLInputElement).value)"
                  @change="onPersist"
                />
                <ClearInputButton
                  v-if="ankiDeckName"
                  label="清空默认牌组"
                  @clear="clearAndPersist(onUpdateAnkiDeckName)"
                />
              </div>
            </div>
            <div>
              <label class="mb-1.5 block text-xs text-[var(--ok-text-muted)]" for="anki-note-type">笔记类型</label>
              <div class="relative">
                <input
                  id="anki-note-type"
                  :value="ankiNoteType"
                  class="h-9 w-full rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] py-1 pr-10 pl-3 text-[13px] text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-muted)] focus-visible:ring-2 focus-visible:ring-ring"
                  placeholder="eggrolls-JLPT10k-v3"
                  @input="(e) => onUpdateAnkiNoteType((e.target as HTMLInputElement).value)"
                  @change="onPersist"
                />
                <ClearInputButton
                  v-if="ankiNoteType"
                  label="清空笔记类型"
                  @clear="clearAndPersist(onUpdateAnkiNoteType)"
                />
              </div>
            </div>
            <div class="col-span-2">
              <label class="mb-1.5 block text-xs text-[var(--ok-text-muted)]" for="anki-media-path">
                collection.media 路径
              </label>
              <div class="flex gap-2">
                <div class="relative min-w-0 flex-1">
                  <input
                    id="anki-media-path"
                    :value="ankiMediaPath"
                    class="h-9 w-full min-w-0 rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] py-1 pr-10 pl-3 text-[13px] text-[var(--ok-text-primary)] outline-hidden transition-[color,box-shadow] placeholder:text-[var(--ok-text-muted)] focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder="留空则制卡时不附带音频例句"
                    @input="(e) => onUpdateAnkiMediaPath((e.target as HTMLInputElement).value)"
                    @change="onPersist"
                  />
                  <ClearInputButton
                    v-if="ankiMediaPath"
                    label="清空 collection.media 路径"
                    @clear="clearAndPersist(onUpdateAnkiMediaPath)"
                  />
                </div>
                <button
                  class="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-md border border-[var(--ok-border-strong)] bg-[var(--ok-surface-2)] px-3.5 text-[13px] font-medium text-[var(--ok-text-primary)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-surface-3)]"
                  @click="onBrowseAnkiMediaPath"
                >
                  浏览
                </button>
              </div>
              <p class="mt-1.5 text-xs text-[var(--ok-text-muted)]">用于存放从歌曲切出的音频例句（.mp3）。</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { FileText, FolderOpen, Plus, Video, X } from '@lucide/vue';
import DictionaryManager from './DictionaryManager.vue';
import TokenizerDictionaryPanel from './TokenizerDictionaryPanel.vue';
import TtsSettingsPanel from './TtsSettingsPanel.vue';
import { ClearInputButton } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import type { TtsSettingsPatch } from '@shared/types/tts.js';

export type BackgroundMode = 'album-cover' | 'flat';

interface Props {
  audioDirs: string[];
  lyricsDirs: string[];
  /** 视频目录（ADR-0027 §4）。接线未到位时缺省为空列表。 */
  videoDirs?: string[];
  isRebuilding: boolean;
  searchHistoryLimit: number;
  recordNoResultSearchHistory: boolean;
  themeMode: 'dark' | 'light';
  backgroundMode: BackgroundMode;
  backgroundBlur: number;
  furiganaEnabled: boolean;
  ankiConnectUrl: string;
  ankiDeckName: string;
  ankiNoteType: string;
  ankiMediaPath: string;
  /** TTS 设置本体（归 useSettings 所有）；引擎/模型的运行时状态由子面板自持。 */
  ttsEnginePath: string;
  ttsVoiceId: string;
  ttsSpeed: number;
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
  onBrowseAnkiMediaPath: () => void;
  onApplySearchHistoryLimit: () => void;
  onPersist: () => void;
  onUpdateSearchHistoryLimit: (v: number) => void;
  onUpdateRecordNoResult: (v: boolean) => void;
  onUpdateThemeMode: (v: 'dark' | 'light') => void;
  onUpdateBackgroundMode: (v: BackgroundMode) => void;
  onUpdateBackgroundBlur: (v: number) => void;
  onUpdateFuriganaEnabled: (v: boolean) => void;
  onUpdateSongVolumeTrimDb: (v: number) => void;
  onUpdateVideoVolumeTrimDb: (v: number) => void;
  onUpdateTtsVolumeTrimDb: (v: number) => void;
  onUpdateAnkiConnectUrl: (v: string) => void;
  onUpdateAnkiDeckName: (v: string) => void;
  onUpdateAnkiNoteType: (v: string) => void;
  onUpdateAnkiMediaPath: (v: string) => void;
}

const props = defineProps<Props>();

const clearAndPersist = (update: (value: string) => void) => {
  update('');
  props.onPersist();
};

/**
 * ADR-0012 移除装饰渐变后，「默认底色」分支渲染的是 background-image: none 的空图层，
 * blur 作用不到任何像素——这是仅存的失效分支，用禁用 + 原因文案把它显式表达出来，
 * 而不是留给用户一个拖了没反应的滑杆。
 */
const blurAvailable = computed(() => props.backgroundMode === 'album-cover');

/** 视频目录列表：prop 缺省（接线未完成）时按空列表渲染，避免模板里到处判空。 */
const videoDirList = computed(() => props.videoDirs ?? []);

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
