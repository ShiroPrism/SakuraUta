<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <div
      class="mb-3 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-3 text-xs text-[var(--ok-text-secondary)]"
    >
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-[11px] uppercase tracking-[0.14em] text-[var(--ok-text-muted)]">显示</span>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 transition disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :class="
            effectiveShowMetadataTranslation
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          :disabled="isTimelineEditMode"
          @click="toggleMetadataTranslation"
        >
          翻译
        </button>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 transition disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :class="
            effectiveShowMetadataRomaji
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          :disabled="isTimelineEditMode"
          @click="toggleMetadataRomaji"
        >
          罗马音
        </button>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 transition disabled:cursor-not-allowed"
          :class="
            effectiveShowMetadataTimeline
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          :disabled="isTimelineEditMode"
          @click="toggleMetadataTimeline"
        >
          时间轴
        </button>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 transition disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :class="
            effectiveShowMetadataTokens
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          :disabled="isTimelineEditMode || (!metadataHasTokens && !effectiveShowMetadataTokens)"
          :title="metadataTokensTitle"
          @click="toggleMetadataTokens"
        >
          分词
        </button>

        <span
          class="ml-2 text-[11px] uppercase tracking-[0.14em]"
          :class="isTimelineEditMode ? 'text-[var(--ok-text-disabled)]' : 'text-[var(--ok-text-muted)]'"
        >
          选择
        </span>
        <button
          class="cursor-pointer rounded-full border px-3 py-1.5 transition disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :class="
            isMultiSelectEnabled
              ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
              : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
          "
          :disabled="isTimelineEditMode"
          @click="toggleMultiSelect"
        >
          多选
        </button>

        <template v-if="canEditTimeline">
          <span class="ml-2 text-[11px] uppercase tracking-[0.14em] text-[var(--ok-text-muted)]">编辑</span>
          <button
            class="cursor-pointer rounded-full border px-3 py-1.5 transition"
            :class="
              isTimelineEditMode
                ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
                : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
            "
            :aria-pressed="isTimelineEditMode"
            :title="isTimelineEditMode ? '退出编辑并放弃未保存修改' : '编辑时间轴'"
            @click="toggleTimelineEditMode"
          >
            {{ isTimelineEditMode ? '退出编辑' : '编辑时间轴' }}
          </button>
        </template>
        <span
          v-if="isMultiSelectEnabled"
          class="rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2.5 py-1 text-[11px] text-[var(--ok-text-muted)]"
        >
          已选 {{ selectedLineKeys.size }} 行
        </span>

        <button
          class="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)]"
          @click="copyDisplayedMetadata"
        >
          <Copy class="h-3.5 w-3.5" />
          {{ metadataCopyLabel }}
        </button>
      </div>

      <div v-if="isTimelineEditMode" class="mt-3 border-t border-[var(--ok-divider)] pt-3">
        <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div class="min-w-0 flex-1 space-y-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[11px] uppercase tracking-[0.14em] text-[var(--ok-text-muted)]">整体偏移</span>
              <div
                class="inline-flex h-8 items-stretch overflow-hidden rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--ok-brand)]"
              >
                <button
                  type="button"
                  class="grid w-7 cursor-pointer place-items-center border-r border-[var(--ok-control-border)] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ok-brand)]"
                  aria-label="整体偏移减少 0.1 秒"
                  title="减少 0.1 秒"
                  @mousedown.prevent
                  @click="stepGlobalOffset(-100)"
                >
                  <Minus class="h-3 w-3" aria-hidden="true" />
                </button>
                <input
                  v-model="globalOffsetInput"
                  type="text"
                  inputmode="decimal"
                  role="spinbutton"
                  autocomplete="off"
                  spellcheck="false"
                  class="h-full w-[78px] min-w-0 bg-transparent px-1 text-center font-mono text-xs tabular-nums text-[var(--ok-text-primary)] outline-none"
                  placeholder="0.000"
                  aria-label="整体偏移秒数"
                  :aria-valuemin="-MAX_TIMELINE_MS / 1000"
                  :aria-valuemax="MAX_TIMELINE_MS / 1000"
                  :aria-valuenow="pendingGlobalDeltaMs / 1000"
                  :aria-valuetext="formatDeltaMs(pendingGlobalDeltaMs)"
                  @focus="selectInputText"
                  @keydown.up.prevent="stepGlobalOffset(100)"
                  @keydown.down.prevent="stepGlobalOffset(-100)"
                  @keydown.enter.prevent="commitGlobalOffsetInput()"
                  @keydown.esc.prevent="resetGlobalOffsetInput"
                  @blur="commitGlobalOffsetInput()"
                />
                <button
                  type="button"
                  class="grid w-7 cursor-pointer place-items-center border-l border-[var(--ok-control-border)] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ok-brand)]"
                  aria-label="整体偏移增加 0.1 秒"
                  title="增加 0.1 秒"
                  @mousedown.prevent
                  @click="stepGlobalOffset(100)"
                >
                  <Plus class="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <span class="text-xs text-[var(--ok-text-secondary)]">秒</span>
              <span class="text-[11px] text-[var(--ok-text-muted)]">↑↓ 每步 0.1 秒</span>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-[11px] uppercase tracking-[0.14em] text-[var(--ok-text-muted)]">快捷</span>
              <button
                v-for="delta in [-1000, -500, -300, 300, 500, 1000]"
                :key="delta"
                type="button"
                class="h-7 cursor-pointer rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2.5 text-[11px] tabular-nums text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
                @mousedown.prevent
                @click="stepGlobalOffset(delta)"
              >
                {{ delta > 0 ? '+' : '' }}{{ (delta / 1000).toFixed(1) }}s
              </button>
            </div>
          </div>

          <div class="flex min-w-[220px] shrink-0 flex-col items-end gap-2">
            <div class="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                class="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 text-[11px] text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
                title="还原到进入编辑时的状态"
                :disabled="!hasTimelineDraft || isSavingTimeline"
                @mousedown.prevent
                @click="revertTimelineDraft"
              >
                <RotateCcw class="h-3.5 w-3.5" aria-hidden="true" />
                还原
              </button>
              <button
                type="button"
                class="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-[var(--ok-brand)] px-3.5 text-[11px] font-semibold text-[var(--ok-brand-foreground)] transition hover:bg-[var(--ok-brand-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
                :disabled="!hasTimelineDraft || isSavingTimeline"
                @mousedown.prevent
                @click="saveTimelineDraft"
              >
                <LoaderCircle v-if="isSavingTimeline" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {{ isSavingTimeline ? '保存中…' : '保存更改' }}
              </button>
            </div>
            <p class="min-h-[17px] max-w-[240px] text-right text-[11px] leading-4 text-[var(--ok-text-muted)]">
              <span v-if="timelineDraftSummary" class="text-[var(--ok-brand-text)]">{{ timelineDraftSummary }}</span>
              <span v-else>尚未修改；保存后会写回歌词源文件。</span>
            </p>
          </div>
        </div>
      </div>

      <div
        v-if="timelineNotice || canUndoTimelineSave"
        class="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--ok-text-secondary)]"
      >
        <span v-if="timelineNotice">{{ timelineNotice }}</span>
        <button
          v-if="canUndoTimelineSave"
          type="button"
          class="cursor-pointer rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1 text-[11px] text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
          :disabled="isSavingTimeline"
          @mousedown.prevent
          @click="undoTimelineSave"
        >
          撤销本次保存
        </button>
      </div>

      <p v-if="timelineEditError" class="mt-2 text-xs text-[var(--ok-danger)]" role="alert">
        {{ timelineEditError }}
      </p>

      <div
        v-if="isMultiSelectEnabled"
        class="mt-2 flex flex-wrap items-center gap-2 border-t border-[var(--ok-divider)] pt-2"
      >
        <button
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="selectedLineKeys.size === 0"
          @click="playSelected"
        >
          <Square v-if="isShadowActiveForSelected && !shadowIsLooping" class="h-3.5 w-3.5" />
          <Play v-else class="h-3.5 w-3.5" />
          {{ isShadowActiveForSelected && !shadowIsLooping ? '停止' : '播放所选' }}
        </button>
        <button
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="selectedLineKeys.size === 0"
          @click="loopSelected"
        >
          <Square v-if="isShadowActiveForSelected && shadowIsLooping" class="h-3.5 w-3.5" />
          <Repeat2 v-else class="h-3.5 w-3.5" />
          {{ isShadowActiveForSelected && shadowIsLooping ? '停止循环' : '循环所选' }}
        </button>
        <!-- 朗读（TTS）与上面的原曲动作分组：文案用「朗读」，播放中变「停止朗读」。 -->
        <span class="mx-0.5 h-4 w-px bg-[var(--ok-divider)]" aria-hidden="true"></span>
        <button
          v-if="selectedReadLanguage"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="readingSelectedDisabled"
          :aria-pressed="isReadingSelected"
          :title="readingSelectedTitle"
          @click="speakSelected"
        >
          <LoaderCircle v-if="isReadingSelectedSynthesizing" class="h-3.5 w-3.5 animate-spin" />
          <Square v-else-if="isReadingSelected" class="h-3.5 w-3.5" />
          <Volume2 v-else class="h-3.5 w-3.5" />
          {{ isReadingSelected ? '停止朗读' : '朗读所选' }}
        </button>
        <button
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="selectedLineKeys.size === 0"
          @click="copySelectedLines"
        >
          <Copy class="h-3.5 w-3.5" />
          {{ selectedCopyLabel }}
        </button>
      </div>
    </div>

    <div
      ref="scrollerRef"
      class="ok-scroll min-h-0 flex-1 overflow-y-auto rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-4 text-[var(--ok-text-primary)]"
      @wheel="markManualScrollIntent"
      @pointerdown="markManualScrollIntent"
      @touchstart="markManualScrollIntent"
    >
      <div v-if="isLoading" class="grid h-full place-items-center text-sm text-[var(--ok-text-secondary)]">
        歌词元信息加载中...
      </div>

      <div
        v-else-if="error"
        class="rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-3)] px-4 py-3 text-sm text-[var(--ok-danger)]"
      >
        {{ error }}
      </div>

      <div v-else-if="!metadata" class="grid h-full place-items-center text-sm text-[var(--ok-text-secondary)]">
        当前歌曲没有可显示的歌词文件元信息。
      </div>

      <div v-else class="select-text">
        <header class="border-b border-[var(--ok-divider)] pb-4">
          <div class="flex items-center justify-between gap-3">
            <p class="text-xs font-medium text-[var(--ok-text-secondary)]">歌词来源</p>
            <span class="text-[11px] text-[var(--ok-text-muted)]">{{ metadataHeaderNote }}</span>
          </div>
          <p class="mt-1.5 break-all text-xs leading-5 text-[var(--ok-text-muted)]">{{ metadata.sourcePath }}</p>

          <div v-if="metadata.tags.length > 0" class="mt-4 grid gap-1.5">
            <div
              v-for="tag in metadata.tags"
              :key="`${tag.key}-${tag.rawText}`"
              class="grid grid-cols-[80px_1fr] items-baseline gap-3"
            >
              <span class="text-[11px] text-[var(--ok-text-muted)]">{{ tag.label }}</span>
              <span class="min-w-0 break-words text-sm leading-6 text-[var(--ok-text-primary)]">{{ tag.value }}</span>
            </div>
          </div>
          <p v-else class="mt-3 text-xs text-[var(--ok-text-muted)]">未发现标签元信息。</p>
        </header>

        <section class="mt-5" aria-labelledby="timed-lyrics-heading">
          <div class="mb-3 flex items-end justify-between gap-3">
            <p id="timed-lyrics-heading" class="text-sm font-semibold text-[var(--ok-text-primary)]">时间轴歌词</p>
            <span class="text-[11px] tabular-nums text-[var(--ok-text-muted)]">{{ metadata.entries.length }} 行</span>
          </div>

          <div v-if="metadata.entries.length > 0" class="space-y-2">
            <div
              v-for="(entry, entryIndex) in metadata.entries"
              :key="buildEntryKey(entry, entryIndex)"
              :data-located-entry="isLocatedEntry(entry) ? 'true' : undefined"
              :data-current-entry="isCurrentEntry(entry) ? 'true' : undefined"
              :data-read-entry="isEntryReadActive(entry, entryIndex) ? 'true' : undefined"
              :data-timeline-dirty="isEntryTimeDirty(entry) ? 'true' : undefined"
              :aria-current="isCurrentEntry(entry) || isLocatedEntry(entry) ? 'true' : undefined"
              class="group rounded-[10px] border px-3 py-2 transition-colors"
              :class="[entryRowClass(entry, entryIndex), isMultiSelectEnabled ? 'cursor-pointer' : '']"
              @click="toggleLineSelection(buildEntryKey(entry, entryIndex))"
            >
              <div class="flex items-start gap-3">
                <label v-if="isMultiSelectEnabled" class="mt-1 flex-shrink-0">
                  <input
                    type="checkbox"
                    class="h-4 w-4 cursor-pointer accent-[var(--ok-brand)]"
                    :checked="selectedLineKeys.has(buildEntryKey(entry, entryIndex))"
                    @click.stop
                    @change="toggleLineSelection(buildEntryKey(entry, entryIndex))"
                  />
                </label>
                <div
                  v-if="effectiveShowMetadataTimeline"
                  class="flex-shrink-0"
                  :class="isEditingEntry(entry) ? 'w-[104px]' : 'w-[72px]'"
                >
                  <template v-if="isTimelineEditMode">
                    <div v-if="isEditingEntry(entry)" class="space-y-1">
                      <div
                        class="inline-flex h-8 w-[104px] items-stretch overflow-hidden rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--ok-brand)]"
                      >
                        <input
                          :ref="focusLineTimeInput"
                          v-model="lineTimeInput"
                          type="text"
                          inputmode="decimal"
                          role="spinbutton"
                          autocomplete="off"
                          spellcheck="false"
                          class="h-full min-w-0 flex-1 bg-transparent px-2 font-mono text-xs tracking-[0.08em] tabular-nums outline-none"
                          :class="
                            isEntryTimeDirty(entry) ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-primary)]'
                          "
                          :aria-label="`${isEntryTimeDirty(entry) ? '已修改，' : ''}行时间（mm:ss.xxx）`"
                          :aria-valuemin="0"
                          :aria-valuemax="MAX_TIMELINE_MS"
                          :aria-valuenow="parseTimelineInput(lineTimeInput) ?? undefined"
                          :aria-valuetext="lineTimeInput"
                          @focus="selectInputText"
                          @click.stop
                          @keydown.up.prevent.stop="stepLineTime(entry, 100)"
                          @keydown.down.prevent.stop="stepLineTime(entry, -100)"
                          @keydown.enter.prevent="commitLineTimeEdit(entry)"
                          @keydown.esc.prevent="cancelLineTimeEdit"
                          @blur="commitLineTimeOnBlur(entry)"
                        />
                        <div
                          class="flex w-5 flex-col border-l border-[var(--ok-control-border)] bg-[var(--ok-control-bg)]"
                        >
                          <button
                            type="button"
                            class="grid flex-1 cursor-pointer place-items-center text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ok-brand)]"
                            aria-label="行时间增加 0.1 秒"
                            title="增加 0.1 秒"
                            @mousedown.prevent
                            @click.stop="stepLineTime(entry, 100)"
                          >
                            <ChevronUp class="h-3 w-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            class="grid flex-1 cursor-pointer place-items-center border-t border-[var(--ok-control-border)] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ok-brand)]"
                            aria-label="行时间减少 0.1 秒"
                            title="减少 0.1 秒"
                            @mousedown.prevent
                            @click.stop="stepLineTime(entry, -100)"
                          >
                            <ChevronDown class="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                      <div class="flex items-center gap-1" aria-label="行时间编辑操作">
                        <button
                          type="button"
                          class="cursor-pointer rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-1.5 py-0.5 text-[10px] text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
                          title="取当前播放时间"
                          @mousedown.prevent
                          @click.stop="setLineTimeToCurrent(entry)"
                        >
                          当前
                        </button>
                        <button
                          type="button"
                          class="cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
                          title="取消这一行的编辑"
                          @mousedown.prevent
                          @click.stop="cancelLineTimeEdit"
                        >
                          取消
                        </button>
                      </div>
                    </div>
                    <template v-else>
                      <button
                        type="button"
                        class="inline-flex h-8 w-full cursor-pointer items-center rounded-md border border-transparent px-0 font-mono text-xs tracking-[0.08em] tabular-nums transition-colors hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
                        :class="isEntryTimeDirty(entry) ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-muted)]'"
                        :title="
                          isEntryTimeDirty(entry)
                            ? `已修改；点击编辑：${formatTimelineMs(entryDisplayMs(entry))}`
                            : `编辑行时间：${formatTimelineMs(entryDisplayMs(entry))}`
                        "
                        :aria-label="`${isEntryTimeDirty(entry) ? '已修改，' : ''}编辑行时间 ${formatTimelineMs(entryDisplayMs(entry))}`"
                        @click.stop="beginLineTimeEdit(entry)"
                      >
                        {{ formatTimelineMs(entryDisplayMs(entry)) }}
                      </button>
                    </template>
                  </template>
                  <span
                    v-else
                    class="font-mono text-xs tracking-[0.08em]"
                    :class="
                      isCurrentEntry(entry) || isLocatedEntry(entry)
                        ? 'text-[var(--ok-brand-text)]'
                        : 'text-[var(--ok-text-muted)]'
                    "
                  >
                    {{ entry.timestampLabel }}
                  </span>
                </div>
                <div class="min-w-0 flex-1">
                  <!-- 分词模式：按入库词元渲染原文，词元可点开词典；无词元的行走下面的纯文本分支。 -->
                  <TokenPillFlow
                    v-if="renderTokensFor(entry)"
                    :tokens="entry.tokens ?? []"
                    @select="(token, event) => openTokenPopup(entry, token, event)"
                  >
                    <span
                      v-if="isCurrentEntry(entry)"
                      class="inline-flex items-center gap-1 self-center rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      <Volume2 :size="12" aria-hidden="true" />
                      当前句
                    </span>
                    <span
                      v-if="isEntryReadActive(entry, entryIndex)"
                      class="self-center rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      朗读中
                    </span>
                    <span
                      v-else-if="isLocatedEntry(entry)"
                      class="self-center rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      {{ selectedEntryLabel ?? '命中' }}
                    </span>
                  </TokenPillFlow>
                  <p
                    v-else
                    class="whitespace-pre-wrap break-words leading-[26px] font-medium"
                    :class="
                      isCurrentEntry(entry) || isLocatedEntry(entry)
                        ? 'text-[var(--ok-brand-text)]'
                        : 'text-[var(--ok-text-primary)]'
                    "
                  >
                    {{ entry.rawText || ' ' }}
                    <span
                      v-if="isCurrentEntry(entry)"
                      class="ml-2 inline-flex items-center gap-1 align-middle rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      <Volume2 :size="12" aria-hidden="true" />
                      当前句
                    </span>
                    <span
                      v-else-if="isLocatedEntry(entry)"
                      class="ml-2 inline-block rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 align-middle text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      {{ selectedEntryLabel ?? '命中' }}
                    </span>
                    <span
                      v-if="isEntryReadActive(entry, entryIndex)"
                      class="ml-2 inline-block rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 align-middle text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      朗读中
                    </span>
                  </p>
                  <p
                    v-if="effectiveShowMetadataRomaji && entry.romajiText"
                    class="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[var(--ok-text-secondary)]"
                  >
                    {{ entry.romajiText }}
                  </p>
                  <p
                    v-if="effectiveShowMetadataTranslation && entry.translationText"
                    class="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-[var(--ok-text-secondary)]"
                  >
                    {{ entry.translationText }}
                  </p>
                </div>
                <div class="ml-2 flex flex-shrink-0 items-center gap-1 opacity-60 transition group-hover:opacity-100">
                  <button
                    class="grid h-7 w-7 cursor-pointer place-items-center rounded-md border text-[var(--ok-text-primary)] transition"
                    :class="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && !shadowIsLooping
                        ? 'border-[color-mix(in_srgb,var(--ok-brand-text)_58%,transparent)] bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]'
                        : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] hover:bg-[var(--ok-control-hover)]'
                    "
                    :title="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && !shadowIsLooping ? '停止播放' : '播放此句'
                    "
                    :aria-label="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && !shadowIsLooping ? '停止播放' : '播放此句'
                    "
                    @click.stop="playSingleLineForEntry(entry, entryIndex)"
                  >
                    <Square
                      v-if="shadowActiveKey === buildEntryKey(entry, entryIndex) && !shadowIsLooping"
                      class="h-3.5 w-3.5"
                    />
                    <Play v-else class="h-3.5 w-3.5" />
                  </button>
                  <button
                    class="grid h-7 w-7 cursor-pointer place-items-center rounded-md border text-[var(--ok-text-primary)] transition"
                    :class="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && shadowIsLooping
                        ? 'border-[color-mix(in_srgb,var(--ok-brand-text)_58%,transparent)] bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]'
                        : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] hover:bg-[var(--ok-control-hover)]'
                    "
                    :title="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && shadowIsLooping ? '停止循环' : '循环此句'
                    "
                    :aria-label="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && shadowIsLooping ? '停止循环' : '循环此句'
                    "
                    @click.stop="loopSingleLineForEntry(entry, entryIndex)"
                  >
                    <Square
                      v-if="shadowActiveKey === buildEntryKey(entry, entryIndex) && shadowIsLooping"
                      class="h-3.5 w-3.5"
                    />
                    <Repeat2 v-else class="h-3.5 w-3.5" />
                  </button>
                  <!-- 朗读（TTS）与原曲动作用分隔线分组：图标（Volume2 vs Play）、文案（朗读 vs 播放）双重区分。 -->
                  <span class="mx-0.5 h-4 w-px bg-[var(--ok-divider)]" aria-hidden="true"></span>
                  <button
                    v-if="entryLanguage(entry)"
                    class="grid h-7 w-7 cursor-pointer place-items-center rounded-md border transition disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
                    :class="readButtonClass(entry, entryIndex)"
                    :disabled="entryReadDisabled(entry, entryIndex)"
                    :title="readButtonTitle(entry, entryIndex)"
                    :aria-label="readButtonTitle(entry, entryIndex)"
                    @click.stop="toggleEntrySpeak(entry, entryIndex)"
                  >
                    <LoaderCircle v-if="isEntryReadSynthesizing(entry, entryIndex)" class="h-3.5 w-3.5 animate-spin" />
                    <Square v-else-if="isEntryReadActive(entry, entryIndex)" class="h-3.5 w-3.5" />
                    <Volume2 v-else class="h-3.5 w-3.5" />
                  </button>
                  <button
                    class="grid h-7 w-7 cursor-pointer place-items-center rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)]"
                    :title="perLineCopyLabel[buildEntryKey(entry, entryIndex)] ?? '复制此句'"
                    :aria-label="perLineCopyLabel[buildEntryKey(entry, entryIndex)] ?? '复制此句'"
                    @click.stop="copyLine(entry, entryIndex)"
                  >
                    <Check v-if="perLineCopyLabel[buildEntryKey(entry, entryIndex)] === '已复制'" class="h-3.5 w-3.5" />
                    <Copy v-else class="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
          <p v-else class="text-sm text-[var(--ok-text-secondary)]">未发现带时间轴的歌词内容。</p>
        </section>
      </div>
    </div>

    <WordDetailPopup
      v-if="isWordPopupVisible"
      :selected-token="selectedWordToken"
      :word-detail="wordDetail"
      :is-loading="isLoadingWordDetail"
      :position="wordPopupPosition"
      :can-create-card="canCreateCard"
      @close="closeWordPopup"
      @create-card="createCard"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed, nextTick, onBeforeUnmount, onDeactivated, onMounted } from 'vue';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  LoaderCircle,
  Minus,
  Play,
  Plus,
  Repeat2,
  RotateCcw,
  Square,
  Volume2
} from '@lucide/vue';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import { isTtsLanguage, type TtsLanguage } from '@shared/types/tts.js';
import type { TokenDetail } from '@shared/types/tokenization.js';
import type { LyricsTimelineLineEdit } from '@shared/types/lyrics.js';
import { useScrollRestore } from '../composables/useScrollRestore.js';
import { useCorpusRevision } from '../composables/useLibraryRevision.js';
import { useTimelineEditGuard } from '../composables/useTimelineEditGuard.js';
import { useTtsPlayer, type TtsSpeechLine } from '../composables/useTtsPlayer.js';
import { useWordDetailPopup } from '../composables/useWordDetailPopup.js';
import { ApiError, apiClient, apiErrorMessage } from '../utils/apiClient.js';
import { cancelSmoothScroll, smoothScrollTo } from '../utils/smoothScroll.js';
import { buildSelectedLineSegments } from '../utils/lyricLines.js';
import TokenPillFlow from './tokenizer/TokenPillFlow.vue';
import WordDetailPopup from './WordDetailPopup.vue';
import type { LyricsFileMetadata, LyricsMetadataEntry } from '../composables/useLyricsMetadata.js';

interface Props {
  metadata: LyricsFileMetadata | null;
  isLoading: boolean;
  error: string;
  showMetadataTranslation: boolean;
  showMetadataRomaji: boolean;
  showMetadataTimeline: boolean;
  showMetadataTokens: boolean;
  toggleMetadataTranslation: () => void;
  toggleMetadataRomaji: () => void;
  toggleMetadataTimeline: () => void;
  toggleMetadataTokens: () => void;
  // shadow reading
  isShadowPlaying: boolean;
  shadowActiveKey: string;
  shadowIsLooping: boolean;
  playSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  loopSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  playMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  loopMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  stopShadowReading: () => void;
  /**
   * 词卡（释义弹窗）的插曲回调（ADR-0034）。面板不自己暂停播放 —— 这三个动作由组合根从
   * 唯一的 `usePlaybackInterlude` 实例派生，与分词页签的词卡共用同一条释义暂停。
   */
  onWordPopupOpen: () => void;
  onWordPopupClose: () => void;
  onWordPopupDismiss: () => void;
  /** 词卡里的「制卡」：交给组合根的单实例 Anki 弹窗。 */
  openAnkiModal: (target: AnkiModalTarget) => void;
  /** 播放面板右栏切到别的页签时为 false；SearchView 恒为 active（不传）。 */
  isActive?: boolean;
  /**
   * 当前媒体是否在播。播放跟随只在**播放中**生效：暂停时进入本面板要保持原滚动位置
   * （静态阅读面与「滚动歌词」实时跟随面的功能差异）。
   */
  isPlaying?: boolean;
  /**
   * 需要定位并高亮的条目时间。搜索上下文传入命中句时间；不传（全屏播放面板的用法）时不定位。
   */
  selectedEntryTime?: number | null;
  /** 定位条目的标记文本 —— a11y 要求不能只靠颜色表达，故给一个文字/位置线索。 */
  selectedEntryLabel?: string;
  /**
   * 播放上下文的当前行时间。只有全屏播放面板传入；搜索页必须保持 undefined（ADR-0023）。
   */
  currentLineTime?: number | null;
  /** 只有全屏播放上下文传 true；搜索页保持只读。 */
  canEdit?: boolean;
  /** 全局播放器当前时间（秒），供「取当前播放时间」使用。 */
  currentPlaybackTime?: number | null;
  /** 保存成功后把新元信息送回组合根，更新按 songId 归属的唯一缓存。 */
  onTimelineSaved?: (metadata: LyricsFileMetadata | null) => void;
}

const props = defineProps<Props>();
const timelineEditGuard = useTimelineEditGuard();
const corpusRevision = useCorpusRevision();
const metadataCopyLabel = ref('复制');
const selectedCopyLabel = ref('复制所选');
const isMultiSelectEnabled = ref(false);
const selectedLineKeys = ref<Set<string>>(new Set());
const perLineCopyLabel = ref<Record<string, string>>({});
const isTimelineEditMode = ref(false);
const globalOffsetInput = ref('0.000');
const pendingGlobalDeltaMs = ref(0);
const lineTimeEdits = ref<Record<string, number>>({});
const editingEntryKey = ref<string | null>(null);
const lineTimeInput = ref('');
const timelineEditError = ref('');
const timelineNotice = ref('');
const isSavingTimeline = ref(false);
let registeredTimelineDraft = false;
/** 本面板刚保存后回填的指纹：不得被「外部变化」watch 当成外部编辑。 */
let selfSavedFingerprint: string | null = null;
/** 上一次非空 songId：索引刷新会短暂把 metadata 置空，不能因此清掉「已保存」提示。 */
let lastSongId = '';

const MAX_TIMELINE_MS = 99 * 60 * 1000 + 59 * 1000 + 999;

const canEditTimeline = computed(
  () =>
    props.canEdit === true &&
    props.metadata?.editable === true &&
    typeof props.metadata.sourceFingerprint === 'string' &&
    props.metadata.entries.some((entry) => (entry.editGroup?.length ?? 0) > 0)
);
// 编辑期临时覆盖显示偏好：只保留时间轴，但不永久改写用户的显示设置。
const effectiveShowMetadataTranslation = computed(() => !isTimelineEditMode.value && props.showMetadataTranslation);
const effectiveShowMetadataRomaji = computed(() => !isTimelineEditMode.value && props.showMetadataRomaji);
const effectiveShowMetadataTimeline = computed(() => isTimelineEditMode.value || props.showMetadataTimeline);
const effectiveShowMetadataTokens = computed(() => !isTimelineEditMode.value && props.showMetadataTokens);
/** 正在内联编辑的条目；输入框里的值在 Enter / 保存 / 离开编辑前都还没进草稿。 */
const editingEntry = computed<LyricsMetadataEntry | null>(() => {
  const key = editingEntryKey.value;
  if (!key) {
    return null;
  }
  return props.metadata?.entries.find((entry) => editGroupKey(entry) === key) ?? null;
});
/** 输入框内容是否已与当前生效时间不同；无效格式也算脏，保存时会给出格式错误。 */
const hasPendingLineInput = computed(() => {
  const entry = editingEntry.value;
  if (!entry) {
    return false;
  }
  const raw = lineTimeInput.value.trim();
  if (!raw) {
    return false;
  }
  const parsed = parseTimelineInput(raw);
  // 非法格式同样算脏：保存时会明确报格式错误，而不是静默丢弃用户输入。
  return parsed === null ? raw !== formatTimelineMs(effectiveEntryMs(entry)) : parsed !== effectiveEntryMs(entry);
});
const hasPendingGlobalOffsetInput = computed(() => {
  const raw = globalOffsetInput.value.trim();
  if (!raw) {
    return false;
  }
  const parsed = parseGlobalOffsetInputMs(raw);
  return parsed === null
    ? raw !== formatOffsetSeconds(pendingGlobalDeltaMs.value)
    : parsed !== pendingGlobalDeltaMs.value;
});
const hasTimelineDraft = computed(
  () =>
    pendingGlobalDeltaMs.value !== 0 ||
    hasPendingGlobalOffsetInput.value ||
    Object.keys(lineTimeEdits.value).length > 0 ||
    hasPendingLineInput.value
);
const dirtyLineCount = computed(() => {
  const entry = editingEntry.value;
  const key = entry ? editGroupKey(entry) : '';
  const pendingUncommitted = hasPendingLineInput.value && (!key || lineTimeEdits.value[key] === undefined);
  return Object.keys(lineTimeEdits.value).length + (pendingUncommitted ? 1 : 0);
});
const timelineDraftSummary = computed(() => {
  const parts: string[] = [];
  if (pendingGlobalDeltaMs.value !== 0) {
    parts.push(`整体偏移 ${formatDeltaMs(pendingGlobalDeltaMs.value)}`);
  }
  if (dirtyLineCount.value > 0) {
    parts.push(`${dirtyLineCount.value} 行单独调整`);
  }
  if (hasPendingGlobalOffsetInput.value) {
    parts.push('偏移输入待确认');
  }
  return parts.join(' · ');
});
const canUndoTimelineSave = computed(
  () =>
    props.canEdit === true &&
    Boolean(props.metadata?.songId) &&
    timelineEditGuard.undoAvailableSongId.value === props.metadata?.songId
);
const metadataHeaderNote = computed(() =>
  isTimelineEditMode.value ? '编辑模式，保存后写入源文件' : '只读，可选择复制'
);

function editGroupKey(entry: LyricsMetadataEntry): string {
  return entry.editGroup?.map((ref) => `${ref.lineIndex}:${ref.tokenIndex}`).join('|') ?? '';
}

function originalEntryMs(entry: LyricsMetadataEntry): number {
  return Math.round(entry.time * 1000);
}

function effectiveEntryMs(entry: LyricsMetadataEntry): number {
  const key = editGroupKey(entry);
  const override = key ? lineTimeEdits.value[key] : undefined;
  return override ?? originalEntryMs(entry) + pendingGlobalDeltaMs.value;
}

function isEntryTimeDirty(entry: LyricsMetadataEntry): boolean {
  if (isEditingEntry(entry) && hasPendingLineInput.value) {
    return true;
  }
  return effectiveEntryMs(entry) !== originalEntryMs(entry);
}

/** 行时间显示的单一口径：正在输入时优先显示输入值，避免「输完还没回显」。 */
function entryDisplayMs(entry: LyricsMetadataEntry): number {
  if (isEditingEntry(entry) && hasPendingLineInput.value) {
    const parsed = parseTimelineInput(lineTimeInput.value);
    if (parsed !== null) {
      return parsed;
    }
  }
  return effectiveEntryMs(entry);
}

function formatTimelineMs(timeMs: number): string {
  const safe = Math.max(0, Math.round(timeMs));
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  const milliseconds = String(safe % 1000).padStart(3, '0');
  return `${minutes}:${seconds}.${milliseconds}`;
}

function parseTimelineInput(value: string): number | null {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/);
  if (!match) {
    return null;
  }
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  if (seconds > 59) {
    return null;
  }
  const milliseconds = Number((match[3] ?? '0').padEnd(3, '0').slice(0, 3));
  return (minutes * 60 + seconds) * 1000 + milliseconds;
}

function formatDeltaMs(deltaMs: number): string {
  const sign = deltaMs >= 0 ? '+' : '-';
  return `${sign}${(Math.abs(deltaMs) / 1000).toFixed(3)} 秒`;
}

function formatOffsetSeconds(deltaMs: number): string {
  return (Math.round(deltaMs) / 1000).toFixed(3);
}

function parseGlobalOffsetInputMs(value: string): number | null {
  const raw = value.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) {
    return null;
  }
  const seconds = Number(raw);
  return Number.isFinite(seconds) ? Math.round(seconds * 1000) : null;
}

function selectInputText(event: FocusEvent): void {
  if (event.target instanceof HTMLInputElement) {
    event.target.select();
  }
}

function resetDraftState(): void {
  pendingGlobalDeltaMs.value = 0;
  lineTimeEdits.value = {};
  editingEntryKey.value = null;
  lineTimeInput.value = '';
  globalOffsetInput.value = formatOffsetSeconds(0);
}

function discardTimelineDraft(): void {
  resetDraftState();
  timelineEditError.value = '';
}

/** 还原草稿到加载时的时间轴；不动「撤销本次保存」。 */
function revertTimelineDraft(): void {
  resetDraftState();
  timelineEditError.value = '';
}

function setGlobalOffset(nextGlobalMs: number): boolean {
  if (!Number.isInteger(nextGlobalMs)) {
    timelineEditError.value = '整体偏移必须是整数毫秒';
    return false;
  }
  const deltaMs = nextGlobalMs - pendingGlobalDeltaMs.value;
  if (deltaMs === 0) {
    globalOffsetInput.value = formatOffsetSeconds(nextGlobalMs);
    timelineEditError.value = '';
    return true;
  }
  const entries = props.metadata?.entries ?? [];
  const freeEntries = entries.filter((entry) => lineTimeEdits.value[editGroupKey(entry)] === undefined);
  if (freeEntries.length > 0) {
    const minimum = Math.min(...freeEntries.map(originalEntryMs));
    if (nextGlobalMs < -minimum) {
      timelineEditError.value = `整体偏移最多可减 ${(minimum / 1000).toFixed(3)} 秒`;
      return false;
    }
    const maximum = Math.max(...freeEntries.map(originalEntryMs));
    if (maximum + nextGlobalMs > MAX_TIMELINE_MS) {
      timelineEditError.value = '整体偏移超过 LRC 可解析上限 99:59.999';
      return false;
    }
  }
  if (Object.values(lineTimeEdits.value).some((target) => target + deltaMs < 0 || target + deltaMs > MAX_TIMELINE_MS)) {
    timelineEditError.value = '整体偏移会使已有行时间超出 LRC 可解析范围';
    return false;
  }
  if (Object.keys(lineTimeEdits.value).length > 0) {
    const shifted: Record<string, number> = {};
    for (const [key, target] of Object.entries(lineTimeEdits.value)) {
      shifted[key] = target + deltaMs;
    }
    lineTimeEdits.value = shifted;
  }
  pendingGlobalDeltaMs.value = nextGlobalMs;
  globalOffsetInput.value = formatOffsetSeconds(nextGlobalMs);
  timelineEditError.value = '';
  return true;
}

function commitGlobalOffsetInput(): boolean {
  const raw = globalOffsetInput.value.trim();
  if (!raw) {
    globalOffsetInput.value = formatOffsetSeconds(pendingGlobalDeltaMs.value);
    return true;
  }
  const nextGlobalMs = parseGlobalOffsetInputMs(raw);
  if (nextGlobalMs === null) {
    timelineEditError.value = '请输入有效的秒数';
    return false;
  }
  return setGlobalOffset(nextGlobalMs);
}

function resetGlobalOffsetInput(): void {
  globalOffsetInput.value = formatOffsetSeconds(pendingGlobalDeltaMs.value);
  timelineEditError.value = '';
}

function stepGlobalOffset(deltaMs: number): boolean {
  const raw = globalOffsetInput.value.trim();
  const baseMs = raw ? parseGlobalOffsetInputMs(raw) : pendingGlobalDeltaMs.value;
  if (baseMs === null) {
    timelineEditError.value = '请输入有效的秒数';
    return false;
  }
  return setGlobalOffset(baseMs + deltaMs);
}

function isEditingEntry(entry: LyricsMetadataEntry): boolean {
  return editingEntryKey.value === editGroupKey(entry);
}

/** 行时间输入框只在正在编辑的那一行挂载；挂载即聚焦，随后可直接用键盘步进。 */
function focusLineTimeInput(element: Element | null): void {
  if (element instanceof HTMLInputElement) {
    void nextTick(() => element.focus());
  }
}

function beginLineTimeEdit(entry: LyricsMetadataEntry): void {
  if (!canEditTimeline.value || !entry.editGroup?.length) {
    return;
  }
  // 从另一行切过来时先把上一行的输入并进草稿，避免「点了下一行，上一行输入丢了」。
  if (!isEditingEntry(entry) && !flushPendingLineEdit()) {
    return;
  }
  editingEntryKey.value = editGroupKey(entry);
  lineTimeInput.value = formatTimelineMs(effectiveEntryMs(entry));
  timelineEditError.value = '';
}

function cancelLineTimeEdit(): void {
  editingEntryKey.value = null;
  lineTimeInput.value = '';
}

/** 失焦即收起当前行的输入框；有效值先提交，无效值直接放弃本次输入。 */
function commitLineTimeOnBlur(entry: LyricsMetadataEntry): void {
  if (!commitLineTimeEdit(entry)) {
    cancelLineTimeEdit();
  }
}

function commitLineTimeEdit(entry: LyricsMetadataEntry): boolean {
  if (!isEditingEntry(entry)) {
    return true;
  }
  const target = parseTimelineInput(lineTimeInput.value);
  if (target === null) {
    timelineEditError.value = '时间格式应为 mm:ss.xxx';
    return false;
  }
  if (target < 0 || target > MAX_TIMELINE_MS) {
    timelineEditError.value = '时间必须在 00:00.000 到 99:59.999 之间';
    return false;
  }
  const key = editGroupKey(entry);
  if (!key) {
    timelineEditError.value = '该行没有可编辑的源文件时间戳';
    return false;
  }
  const next = { ...lineTimeEdits.value };
  if (target === originalEntryMs(entry) + pendingGlobalDeltaMs.value) {
    delete next[key];
  } else {
    next[key] = target;
  }
  lineTimeEdits.value = next;
  cancelLineTimeEdit();
  timelineEditError.value = '';
  return true;
}

function setLineTimeToCurrent(entry: LyricsMetadataEntry): void {
  const current = props.currentPlaybackTime;
  if (current === null || current === undefined || !Number.isFinite(current)) {
    timelineEditError.value = '当前没有可用的播放时间';
    return;
  }
  // 点「当前」会先让输入框 blur 并提交，从而退出编辑态；这里重新进入同一行的编辑态，
  // 否则随后的 commitLineTimeEdit 会因为「已不在编辑」直接返回、按钮看起来没反应。
  if (!entry.editGroup?.length) {
    timelineEditError.value = '该行没有可编辑的源文件时间戳';
    return;
  }
  editingEntryKey.value = editGroupKey(entry);
  lineTimeInput.value = formatTimelineMs(Math.max(0, Math.round(current * 1000)));
  commitLineTimeEdit(entry);
}

function stepLineTime(entry: LyricsMetadataEntry, deltaMs: number): void {
  if (!isEditingEntry(entry)) {
    return;
  }
  const current = parseTimelineInput(lineTimeInput.value);
  if (current === null) {
    timelineEditError.value = '时间格式应为 mm:ss.xxx';
    return;
  }
  lineTimeInput.value = formatTimelineMs(Math.min(MAX_TIMELINE_MS, Math.max(0, current + deltaMs)));
  timelineEditError.value = '';
}

/** 保存 / 离开编辑前把输入框里的值并进草稿；格式非法则中止。 */
function flushPendingLineEdit(): boolean {
  const entry = editingEntry.value;
  if (!entry || !hasPendingLineInput.value) {
    return true;
  }
  return commitLineTimeEdit(entry);
}

async function saveTimelineDraft(): Promise<boolean> {
  if (isSavingTimeline.value) {
    return false;
  }
  if (!commitGlobalOffsetInput()) {
    return false;
  }
  if (!flushPendingLineEdit()) {
    return false;
  }
  const metadata = props.metadata;
  if (!metadata?.sourceFingerprint || !metadata.songId) {
    timelineEditError.value = '当前歌词没有可保存的源文件';
    return false;
  }
  const lineEdits: LyricsTimelineLineEdit[] = [];
  for (const [key, targetTimeMs] of Object.entries(lineTimeEdits.value)) {
    const entry = metadata.entries.find((candidate) => editGroupKey(candidate) === key);
    if (!entry?.editGroup?.length) {
      timelineEditError.value = '歌词条目已变化，请刷新后重试';
      return false;
    }
    lineEdits.push({ group: entry.editGroup, targetTimeMs });
  }
  if (pendingGlobalDeltaMs.value === 0 && lineEdits.length === 0) {
    return true;
  }

  isSavingTimeline.value = true;
  timelineEditError.value = '';
  timelineNotice.value = '';
  try {
    const result = await apiClient.editLyricsTimeline({
      songId: metadata.songId,
      sourceFingerprint: metadata.sourceFingerprint,
      globalDeltaMs: pendingGlobalDeltaMs.value !== 0 ? pendingGlobalDeltaMs.value : undefined,
      lineEdits: lineEdits.length > 0 ? lineEdits : undefined
    });
    timelineEditGuard.undoAvailableSongId.value = result.undoAvailable ? result.songId : '';
    timelineNotice.value =
      result.sidecar.status === 'retimed'
        ? '已保存；段落解析时间轴已同步，索引更新中。'
        : result.sidecar.status === 'skipped'
          ? result.sidecar.reason === 'missing'
            ? '已保存；当前没有段落解析文件，索引更新中。'
            : `已保存；段落解析未同步（${result.sidecar.reason ?? '条件不满足'}），将显示过期。`
          : `已保存；段落解析同步失败（${result.sidecar.message ?? '未知错误'}），将显示过期。`;
    selfSavedFingerprint = result.metadata?.sourceFingerprint ?? null;
    props.onTimelineSaved?.(result.metadata);
    resetDraftState();
    isTimelineEditMode.value = false;
    return true;
  } catch (error) {
    timelineEditError.value = apiErrorMessage(error, '保存歌词时间轴失败');
    return false;
  } finally {
    isSavingTimeline.value = false;
  }
}

async function undoTimelineSave(): Promise<void> {
  const metadata = props.metadata;
  if (!metadata?.songId || isSavingTimeline.value) {
    return;
  }
  isSavingTimeline.value = true;
  timelineEditError.value = '';
  try {
    const result = await apiClient.undoLyricsTimeline(metadata.songId);
    timelineEditGuard.undoAvailableSongId.value = '';
    timelineNotice.value = '已撤销本次保存，索引更新中。';
    props.onTimelineSaved?.(result.metadata);
  } catch (error) {
    // 409 = 快照已消失 / 已被外部修改；再留着按钮只会反复失败。
    if (error instanceof ApiError && error.status === 409) {
      timelineEditGuard.undoAvailableSongId.value = '';
    }
    timelineEditError.value = apiErrorMessage(error, '撤销歌词时间轴保存失败');
  } finally {
    isSavingTimeline.value = false;
  }
}

function toggleTimelineEditMode(): void {
  if (isTimelineEditMode.value) {
    discardTimelineDraft();
    timelineEditGuard.setDraft(null);
    registeredTimelineDraft = false;
    isTimelineEditMode.value = false;
    return;
  }
  if (!canEditTimeline.value) {
    return;
  }
  isMultiSelectEnabled.value = false;
  selectedLineKeys.value = new Set();
  isTimelineEditMode.value = true;
  timelineEditError.value = '';
  timelineNotice.value = '';
}

watch(hasTimelineDraft, (dirty) => {
  registeredTimelineDraft = dirty;
  timelineEditGuard.setDraft(
    dirty
      ? {
          save: saveTimelineDraft,
          discard: discardTimelineDraft
        }
      : null
  );
});

// 保存 / 撤销后主进程会调度增量索引；索引完成推进曲库版本，此时收起“索引更新中”提示。
watch(corpusRevision, () => {
  if (timelineNotice.value) {
    timelineNotice.value = '';
  }
});

watch(
  () => props.metadata?.songId,
  (songId) => {
    if (!songId) {
      return;
    }
    if (songId === lastSongId) {
      return;
    }
    lastSongId = songId;
    isTimelineEditMode.value = false;
    resetDraftState();
    timelineEditError.value = '';
    timelineNotice.value = '';
  },
  // 必须 immediate：否则首帧不记 lastSongId，保存后索引刷新（X → null → X）会被误判成换歌，
  // 把刚写好的「已保存」提示清掉。
  { immediate: true }
);

watch(
  () => props.metadata?.sourceFingerprint,
  (next, previous) => {
    if (next && next === selfSavedFingerprint) {
      selfSavedFingerprint = null;
      return;
    }
    if (!previous || !next || next === previous || !hasTimelineDraft.value) {
      return;
    }
    resetDraftState();
    timelineNotice.value = '歌词源文件已在外部变化，未保存的草稿已清空。';
  }
);

onBeforeUnmount(() => {
  if (registeredTimelineDraft) {
    timelineEditGuard.setDraft(null);
  }
});

/**
 * 「分词」开关的可用性：整首至少要有一行带入库词元，否则按纯文本降级
 * （远程曲目 / 非日语 / 未建索引都落在这里）。
 */
const metadataHasTokens = computed(() => props.metadata?.entries.some((entry) => entry.tokens?.length) ?? false);

const metadataTokensTitle = computed(() =>
  isTimelineEditMode.value
    ? '编辑时间轴时已关闭分词'
    : metadataHasTokens.value
      ? '按词元显示原文，点击词元查词典'
      : '当前歌曲没有可用的学习分词（仅日语支持）'
);

/** 只有开关打开且该行确有词元时才走词块渲染，其余行保持纯文本。 */
const renderTokensFor = (entry: LyricsMetadataEntry): boolean =>
  effectiveShowMetadataTokens.value && (entry.tokens?.length ?? 0) > 0;

// 面板自己的词卡实例：弹窗状态属于这一面的消费方，但释义暂停不在这里实现 ——
// 回调一律用箭头包装（props 是响应式的，不要在 setup 时把父级函数值捕获下来）。
const {
  selectedToken: selectedWordToken,
  wordDetail,
  isLoadingWordDetail,
  isWordPopupVisible,
  wordPopupPosition,
  canCreateCard,
  openWordPopup,
  closeWordPopup,
  dismissWordPopup,
  createCard
} = useWordDetailPopup({
  onBeforeOpen: () => props.onWordPopupOpen(),
  onAfterClose: () => props.onWordPopupClose(),
  onAfterDismiss: () => props.onWordPopupDismiss(),
  onCreateCard: (target) => props.openAnkiModal(target)
});

const openTokenPopup = (entry: LyricsMetadataEntry, token: TokenDetail, event: MouseEvent) => {
  // 点词元只开词卡，不得顺带切换整行多选 —— 行上的点击才是多选。
  event.stopPropagation();
  if (!props.metadata) {
    return;
  }
  void openWordPopup(token, event, { songId: props.metadata.songId, lineTime: entry.time });
};

const SELECTED_MULTI_KEY = '__selected__';

const buildEntryKey = (entry: { time: number; rawText: string }, index: number) =>
  `${entry.time.toFixed(3)}:${index}:${entry.rawText}`;

/* ── 定位条目（搜索上下文）───────────────────────────────────────────────────
 * 命中句与元信息条目的时间同源，正常情况下逐位相等；容差只为避免最后一位往返差异
 * 让高亮静默消失（与 utils/lyricLines.ts 的匹配容差同值）。
 */
const LOCATED_TIME_EPSILON = 0.005;

const isLocatedEntry = (entry: { time: number }): boolean =>
  props.selectedEntryTime !== null &&
  props.selectedEntryTime !== undefined &&
  Math.abs(entry.time - props.selectedEntryTime) <= LOCATED_TIME_EPSILON;

const isCurrentEntry = (entry: { time: number }): boolean =>
  props.currentLineTime !== null &&
  props.currentLineTime !== undefined &&
  Math.abs(entry.time - props.currentLineTime) <= LOCATED_TIME_EPSILON;

/**
 * 行容器的状态样式。
 *
 * 四种互不相同的含义，不能只靠颜色区分（PRODUCT.md 的无障碍要求）：
 * - **定位条目 / 当前播放行**：`--ok-brand-subtle` 洗层 + 1px `--ok-brand-muted` 边 + 品牌色文本；
 *   定位条目带「命中」标记，当前播放行带 Volume2 +「当前句」标记。
 * - **多选选中**：同一洗层但无边，靠复选框作非颜色线索
 * - 其余：1px `--ok-divider` 边、透明底
 * 依据 DESIGN.md「选中/激活 = brand-subtle 底 + brand-text 文本 + 可选 1px brand-muted 边，不用彩色侧边竖条」。
 */
const entryRowClass = (entry: { time: number; rawText: string }, index: number) => {
  // 朗读（TTS）活动行的优先级最高：此刻听到的就是它，不能与「原曲当前句」混淆。
  if (isEntryReadActive(entry, index)) {
    return 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]';
  }
  if (isCurrentEntry(entry) || isLocatedEntry(entry)) {
    return 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]';
  }
  if (selectedLineKeys.value.has(buildEntryKey(entry, index))) {
    return 'border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] bg-[var(--ok-brand-subtle)]';
  }
  return 'border-[var(--ok-divider)] bg-transparent';
};

const scrollerRef = ref<HTMLDivElement | null>(null);
useScrollRestore(scrollerRef);
/** 用户自己滚动过就不再自动定位，避免和用户抢滚动（定位 / 朗读跟随共用）。 */
let hasManualScrollIntent = false;
/**
 * 播放跟随的手动滚动抑制窗口。
 *
 * 与上面的永久标记刻意分开：定位 / 朗读是「一次性目标」，而播放是持续跟随面 ——
 * 用户滚一下就想读完眼前内容，窗口过后应重新回到正在播的句子（component-guidelines
 * 的「带时限意图窗」；只认真实输入事件，见 markManualScrollIntent）。
 */
const PLAYBACK_FOLLOW_RESUME_MS = 1200;
let playbackFollowPausedUntil = 0;
let centeringTimers: number[] = [];
let playbackCenteringTimers: number[] = [];
/** 与目标位置的容差：小于它就认为"已经到位"，不做无谓的动画。 */
const CENTER_TOLERANCE_PX = 6;

const clearPlaybackCenteringTimers = () => {
  for (const timer of playbackCenteringTimers) {
    window.clearTimeout(timer);
  }
  playbackCenteringTimers = [];
};

const clearCenteringTimers = () => {
  for (const timer of centeringTimers) {
    window.clearTimeout(timer);
  }
  centeringTimers = [];
};

/** 把目标行滚到面板可视区中部（原生 smooth scrollTo 在此渲染器里无效，走既有动画助手）。 */
const centerEntry = (selector: string) => {
  const scroller = scrollerRef.value;
  if (!scroller) {
    return;
  }
  const target = scroller.querySelector<HTMLElement>(selector);
  if (!target) {
    return;
  }

  const scrollerRect = scroller.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const targetTopInScroller = targetRect.top - scrollerRect.top + scroller.scrollTop;
  const desiredTop = targetTopInScroller - (scroller.clientHeight - targetRect.height) / 2;
  const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const clampedTop = Math.min(Math.max(0, desiredTop), maxTop);

  // 已经到位就别再动它 —— 重试与"开关切换后复查"都会走到这里。
  if (Math.abs(scroller.scrollTop - clampedTop) <= CENTER_TOLERANCE_PX) {
    return;
  }

  cancelSmoothScroll(scroller);
  smoothScrollTo(scroller, clampedTop);
};

const centerLocatedEntry = () => centerEntry('[data-located-entry="true"]');

/** 播放跟随的目标是「当前句」；用户刚滚过的窗口内、以及暂停时都不抢滚动。 */
const centerCurrentEntry = () => {
  // 暂停时不跟随：本面板是静态阅读面，进入/停留都要保持用户自己的滚动位置
  // （这正是与「滚动歌词」实时跟随面的功能差异）。
  if (props.isPlaying !== true) {
    return;
  }
  if (Date.now() < playbackFollowPausedUntil) {
    return;
  }
  centerEntry('[data-current-entry="true"]');
};

/**
 * 定位安排：立刻一次 + 两次延时重试。
 *
 * 条目高度不是一次到位的 —— 元信息/罗马音与显示开关都会改变行高。只滚一次就会在
 * 行高变化后偏离目标，表现成"有时没滑到对应项"。
 * 重试是廉价的（已到位直接返回），且是**有界**的两次，不是轮询。
 */
const scheduleCenterLocatedEntry = () => {
  clearCenteringTimers();
  void nextTick(() => {
    if (!hasManualScrollIntent) {
      centerLocatedEntry();
    }
  });
  for (const delay of [140, 380]) {
    centeringTimers.push(
      window.setTimeout(() => {
        if (!hasManualScrollIntent) {
          centerLocatedEntry();
        }
      }, delay)
    );
  }
};

/** 播放跟随：同样有界重试（行高会因显示开关 / 罗马音晚到而变）。 */
const scheduleCenterCurrentEntry = () => {
  clearPlaybackCenteringTimers();
  void nextTick(centerCurrentEntry);
  for (const delay of [140, 380]) {
    playbackCenteringTimers.push(window.setTimeout(centerCurrentEntry, delay));
  }
};

const markManualScrollIntent = () => {
  hasManualScrollIntent = true;
  playbackFollowPausedUntil = Date.now() + PLAYBACK_FOLLOW_RESUME_MS;
  // 只标记意图不够：已经在飞行中的动画会继续每 16ms 改写 scrollTop，把用户的滚动拽回去。
  // 必须同时打断它（与 useLyricsTimeline 的 markManualLyricScrollIntent 同一做法）。
  const scroller = scrollerRef.value;
  if (scroller) {
    cancelSmoothScroll(scroller);
  }
};

/**
 * 定位目标的身份。
 *
 * 只有它变化（换了命中、换了歌）才算"新的定位需求"；元信息/罗马音晚到、开关切换都只是
 * 同一目标的重新布局。把两者混为一谈会让"用户已手动滚动"的标记被数据到达清掉，
 * 于是重试又把位置拽回目标 —— 正是实测里出现过的问题。
 */
const locatedTargetKey = () => `${props.selectedEntryTime ?? ''}|${props.metadata?.sourcePath ?? ''}`;
let lastLocatedTargetKey = '';

// 换定位目标、换歌、条目数量变化、罗马音到达、显示开关切换 —— 都会改变可见行高，
// 因此都要重新核对位置。但只有换了目标才重置"用户已滚动"的意图。
watch(
  [
    () => props.selectedEntryTime,
    () => props.metadata?.sourcePath,
    () => props.metadata?.entries.length,
    () => props.metadata?.entries.map((entry) => entry.romajiText ?? '').join('|'),
    () => effectiveShowMetadataRomaji.value,
    () => effectiveShowMetadataTranslation.value,
    () => effectiveShowMetadataTimeline.value,
    () => effectiveShowMetadataTokens.value
  ],
  () => {
    const key = locatedTargetKey();
    if (key !== lastLocatedTargetKey) {
      lastLocatedTargetKey = key;
      hasManualScrollIntent = false;
    }

    if (hasManualScrollIntent) {
      clearCenteringTimers();
      return;
    }

    scheduleCenterLocatedEntry();
  },
  { immediate: true }
);

onBeforeUnmount(clearCenteringTimers);

// 播放跟随：仅播放中才跟随当前句；暂停时进入 / 停留都保持滚动位置（与滚动歌词的差异）。
// 搜索页不传 currentLineTime（ADR-0023），这里自然不做任何事。
watch(
  [() => props.currentLineTime, () => props.metadata?.entries.length, () => props.isActive],
  () => {
    if (props.currentLineTime === null || props.currentLineTime === undefined) {
      return;
    }
    if (props.isActive === false || props.isPlaying !== true) {
      return;
    }
    if (Date.now() < playbackFollowPausedUntil) {
      return;
    }
    scheduleCenterCurrentEntry();
  },
  { immediate: true }
);

onBeforeUnmount(clearPlaybackCenteringTimers);

const getEntryEndTime = (index: number): number | null => {
  const entries = props.metadata?.entries;
  if (!entries) return null;
  const next = entries[index + 1];
  return next ? Math.max(next.time - 0.2, 0) : null;
};

const isShadowActiveForSelected = computed(() => props.shadowActiveKey === SELECTED_MULTI_KEY && props.isShadowPlaying);

const buildSingleEntryText = (entry: {
  timestampLabel: string;
  time: number;
  rawText: string;
  translationText?: string;
  romajiText?: string;
}) => {
  const prefix = effectiveShowMetadataTimeline.value ? `${entry.timestampLabel} ` : '';
  const lines = [`${prefix}${entry.rawText}`.trimEnd()];

  if (effectiveShowMetadataRomaji.value) {
    if (entry.romajiText) {
      lines.push(`${prefix}${entry.romajiText}`.trimEnd());
    }
  }

  if (effectiveShowMetadataTranslation.value && entry.translationText) {
    lines.push(`${prefix}${entry.translationText}`.trimEnd());
  }

  return lines.join('\n');
};

const buildCopyText = () => {
  if (!props.metadata) {
    return '';
  }

  const headerLines = [`LRC Source: ${props.metadata.sourcePath}`, '', 'Text Metadata:'];

  const tagLines =
    props.metadata.tags.length > 0
      ? props.metadata.tags.map((tag) => `${tag.label}: ${tag.value}`)
      : ['未发现标签元信息'];

  const lyricLines =
    props.metadata.entries.length > 0
      ? props.metadata.entries.flatMap((entry) => buildSingleEntryText(entry).split('\n'))
      : ['未发现带时间轴的歌词内容'];

  return [...headerLines, ...tagLines, '', 'Timed Lyrics:', ...lyricLines].join('\n');
};

const resetSelectedLines = () => {
  selectedLineKeys.value = new Set();
};

const toggleMultiSelect = () => {
  isMultiSelectEnabled.value = !isMultiSelectEnabled.value;
  if (!isMultiSelectEnabled.value) {
    resetSelectedLines();
  }
};

const toggleLineSelection = (entryKey: string) => {
  if (!isMultiSelectEnabled.value) {
    return;
  }

  const next = new Set(selectedLineKeys.value);
  if (next.has(entryKey)) {
    next.delete(entryKey);
  } else {
    next.add(entryKey);
  }
  selectedLineKeys.value = next;
};

// Shadow reading helpers

/**
 * 原曲片段 vs TTS 朗读在本面板内互斥：起播任一方先**终止**另一方。
 * 用 `abandon` 而不是 `stop` —— 这是"切换声源"，不能把朗读插曲暂停的那一路再拉起来。
 */
const killReadAloud = (): void => {
  if (tts.playingKey.value || tts.synthesizingKey.value || tts.isQueueActive.value) {
    tts.abandon();
  }
};

const playSingleLineForEntry = (entry: { time: number; rawText: string }, index: number) => {
  killReadAloud();
  const key = buildEntryKey(entry, index);
  props.playSingleLine(entry.time, getEntryEndTime(index), key);
};

const loopSingleLineForEntry = (entry: { time: number; rawText: string }, index: number) => {
  killReadAloud();
  const key = buildEntryKey(entry, index);
  props.loopSingleLine(entry.time, getEntryEndTime(index), key);
};

const buildSelectedSegments = () => {
  if (!props.metadata) return [];
  const entries = props.metadata.entries;
  const selectedIndexes: number[] = [];
  entries.forEach((entry, index) => {
    if (selectedLineKeys.value.has(buildEntryKey(entry, index))) {
      selectedIndexes.push(index);
    }
  });
  return buildSelectedLineSegments(entries, selectedIndexes);
};

const playSelected = () => {
  const segments = buildSelectedSegments();
  if (segments.length === 0) return;
  killReadAloud();
  props.playMultipleSegments(segments, SELECTED_MULTI_KEY);
};

const loopSelected = () => {
  const segments = buildSelectedSegments();
  if (segments.length === 0) return;
  killReadAloud();
  props.loopMultipleSegments(segments, SELECTED_MULTI_KEY);
};

// ── 朗读（TTS，ADR-0037 决策 7）────────────────────────────────────────────────
// 逐行朗读 + 「朗读所选」队列。行 key 前缀含 songId：换歌即换 key，旧播放态不会残留。
const tts = useTtsPlayer();

const readKeyPrefix = computed(() => (props.metadata ? `meta:${props.metadata.songId}:` : ''));
const metaQueueKey = computed(() => (props.metadata ? `queue:meta:${props.metadata.songId}` : ''));

/** 入口语言以主进程补的 `entry.language` 为准；旧缓存没有该字段时回退 token.lang。 */
const entryLanguage = (entry: { language?: unknown; tokens?: Array<{ lang?: unknown }> }): TtsLanguage | null => {
  if (isTtsLanguage(entry.language)) {
    return entry.language;
  }
  const tokenLanguage = entry.tokens?.find((token) => isTtsLanguage(token.lang))?.lang;
  return isTtsLanguage(tokenLanguage) ? tokenLanguage : null;
};

const buildSpeakKey = (entry: { time: number; rawText: string }, index: number): string => {
  const prefix = readKeyPrefix.value;
  return prefix ? `${prefix}${buildEntryKey(entry, index)}` : '';
};

const isEntryReadActive = (entry: { time: number; rawText: string }, index: number): boolean => {
  const key = buildSpeakKey(entry, index);
  return key !== '' && tts.activeLineKey.value === key;
};

const isEntryReadSynthesizing = (entry: { time: number; rawText: string }, index: number): boolean => {
  const key = buildSpeakKey(entry, index);
  return isEntryReadActive(entry, index) && tts.synthesizingKey.value.startsWith(key);
};

const entryReadDisabled = (
  entry: { time: number; rawText: string; language?: unknown; tokens?: Array<{ lang?: unknown }> },
  index: number
): boolean => {
  const language = entryLanguage(entry);
  return !language || !entry.rawText.trim() || (tts.isEngineOffline(language) && !isEntryReadActive(entry, index));
};

const readButtonClass = (entry: { time: number; rawText: string }, index: number): string =>
  isEntryReadActive(entry, index)
    ? 'border-[color-mix(in_srgb,var(--ok-brand-text)_58%,transparent)] bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]'
    : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]';

const readButtonTitle = (entry: { time: number; rawText: string }, index: number): string => {
  const language = entryLanguage(entry);
  if (!language) {
    return '当前行不支持朗读';
  }
  if (!entry.rawText.trim()) {
    return '这一行没有可朗读的文本';
  }
  if (isEntryReadActive(entry, index)) {
    return '停止朗读';
  }
  if (tts.isEngineOffline(language)) {
    return 'TTS 引擎未连接，请到设置页检查';
  }
  return '朗读此句';
};

const toggleEntrySpeak = (entry: { time: number; rawText: string }, index: number): void => {
  const key = buildSpeakKey(entry, index);
  const language = entryLanguage(entry);
  if (!key || !language || !entry.rawText.trim()) {
    return;
  }
  // 同一行再点 = 停止（含队列中的当前行）；另一行 = 切换为只读该行（speak 会清队列）。
  if (isEntryReadActive(entry, index)) {
    tts.stop();
    return;
  }
  // 面板内互斥：朗读起播先终止原曲片段播放（与 Shadow reading helpers 的 killReadAloud 对称）。
  props.stopShadowReading();
  void tts.speak(entry.rawText, key, 'line', language);
};

const isReadingSelected = computed(() => tts.isQueueActive.value && tts.activeQueueKey.value === metaQueueKey.value);
const isReadingSelectedSynthesizing = computed(() => isReadingSelected.value && tts.synthesizingKey.value !== '');
const selectedReadLanguage = computed<TtsLanguage | null>(() => {
  if (!props.metadata) {
    return null;
  }
  for (const [index, entry] of props.metadata.entries.entries()) {
    if (!selectedLineKeys.value.has(buildEntryKey(entry, index))) {
      continue;
    }
    const language = entryLanguage(entry);
    if (language) {
      return language;
    }
  }
  return null;
});
const readingSelectedDisabled = computed(
  () =>
    selectedLineKeys.value.size === 0 ||
    !selectedReadLanguage.value ||
    (tts.isEngineOffline(selectedReadLanguage.value) && !isReadingSelected.value)
);
const readingSelectedTitle = computed(() => {
  if (isReadingSelected.value) {
    return '停止朗读';
  }
  if (!selectedReadLanguage.value) {
    return selectedLineKeys.value.size === 0 ? '先选择要朗读的歌词行' : '所选行不支持朗读';
  }
  if (tts.isEngineOffline(selectedReadLanguage.value)) {
    return 'TTS 引擎未连接，请到设置页检查';
  }
  return '按时间轴顺序朗读选中行';
});

/** 朗读所选：按时间轴顺序单次朗读（不循环）；空行跳过。 */
const speakSelected = (): void => {
  if (!props.metadata) {
    return;
  }
  if (isReadingSelected.value) {
    tts.stopQueue();
    return;
  }

  const lines: TtsSpeechLine[] = [];
  let language: TtsLanguage | null = null;
  props.metadata.entries.forEach((entry, index) => {
    if (!selectedLineKeys.value.has(buildEntryKey(entry, index))) {
      return;
    }
    if (!entry.rawText.trim()) {
      return;
    }
    const entryLang = entryLanguage(entry);
    if (!entryLang) {
      return;
    }
    if (!language) {
      language = entryLang;
    }
    if (entryLang !== language) {
      return;
    }
    lines.push({ text: entry.rawText, lineKey: buildSpeakKey(entry, index) });
  });
  if (lines.length === 0 || !language) {
    return;
  }
  // 面板内互斥：朗读起播先终止原曲片段播放。
  props.stopShadowReading();
  // 新一次朗读开始：恢复自动跟随（上一次朗读时用户可能手动滚过）。
  hasManualScrollIntent = false;
  void tts.speakLines(lines, 'line', metaQueueKey.value, language);
};

/**
 * 朗读活动行的跟随滚动。
 *
 * 与定位条目共用同一套平滑滚动助手与「用户已手动滚动」标记；但计时器独立，
 * 避免朗读跟随与搜索定位的延时重试互相取消。
 */
let readCenteringTimers: number[] = [];

const clearReadCenteringTimers = (): void => {
  for (const timer of readCenteringTimers) {
    window.clearTimeout(timer);
  }
  readCenteringTimers = [];
};

const centerReadEntry = (): void => {
  const scroller = scrollerRef.value;
  if (!scroller) {
    return;
  }
  const target = scroller.querySelector<HTMLElement>('[data-read-entry="true"]');
  if (!target) {
    return;
  }

  const scrollerRect = scroller.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const targetTopInScroller = targetRect.top - scrollerRect.top + scroller.scrollTop;
  const desiredTop = targetTopInScroller - (scroller.clientHeight - targetRect.height) / 2;
  const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const clampedTop = Math.min(Math.max(0, desiredTop), maxTop);

  if (Math.abs(scroller.scrollTop - clampedTop) <= CENTER_TOLERANCE_PX) {
    return;
  }

  cancelSmoothScroll(scroller);
  smoothScrollTo(scroller, clampedTop);
};

const scheduleCenterReadEntry = (): void => {
  clearReadCenteringTimers();
  void nextTick(() => {
    if (!hasManualScrollIntent) {
      centerReadEntry();
    }
  });
  for (const delay of [140, 380]) {
    readCenteringTimers.push(
      window.setTimeout(() => {
        if (!hasManualScrollIntent) {
          centerReadEntry();
        }
      }, delay)
    );
  }
};

watch(
  () => tts.activeLineKey.value,
  (key) => {
    if (!key || !readKeyPrefix.value || !key.startsWith(readKeyPrefix.value)) {
      return;
    }
    scheduleCenterReadEntry();
  }
);

/** 本面板是否持有当前朗读（队列或单行）：上下文收走时只收自己的，别误伤释义弹窗的朗读。 */
const ownsReadPlayback = (): boolean => {
  if (!props.metadata) {
    return false;
  }
  if (isReadingSelected.value) {
    return true;
  }
  return tts.activeLineKey.value.startsWith(readKeyPrefix.value);
};

onMounted(() => {
  // 面板挂载时对齐一次引擎在线状态（按钮置灰判据）。
  void tts.refreshEngineState();
});

onBeforeUnmount(() => {
  clearReadCenteringTimers();
  if (ownsReadPlayback()) {
    tts.abandon();
  }
});

const copyLine = async (
  entry: { timestampLabel: string; time: number; rawText: string; translationText?: string; romajiText?: string },
  index: number
) => {
  const text = buildSingleEntryText(entry);
  const key = buildEntryKey(entry, index);
  if (!text.trim()) {
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    perLineCopyLabel.value = {
      ...perLineCopyLabel.value,
      [key]: '已复制'
    };
  } catch {
    perLineCopyLabel.value = {
      ...perLineCopyLabel.value,
      [key]: '复制失败'
    };
  }

  window.setTimeout(() => {
    perLineCopyLabel.value = {
      ...perLineCopyLabel.value,
      [key]: '复制此句'
    };
  }, 1200);
};

const copySelectedLines = async () => {
  if (!props.metadata || selectedLineKeys.value.size === 0) {
    return;
  }

  const selectedEntries = props.metadata.entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry, index }) => selectedLineKeys.value.has(buildEntryKey(entry, index)))
    .map(({ entry }) => buildSingleEntryText(entry))
    .filter((line) => line.trim().length > 0);

  if (selectedEntries.length === 0) {
    return;
  }

  try {
    await navigator.clipboard.writeText(selectedEntries.join('\n'));
    selectedCopyLabel.value = `已复制 ${selectedEntries.length} 行`;
  } catch {
    selectedCopyLabel.value = '复制失败';
  }

  window.setTimeout(() => {
    selectedCopyLabel.value = '复制所选';
  }, 1500);
};

const copyDisplayedMetadata = async () => {
  const text = buildCopyText();
  if (!text) {
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    metadataCopyLabel.value = '已复制';
  } catch {
    metadataCopyLabel.value = '复制失败';
  }

  window.setTimeout(() => {
    metadataCopyLabel.value = '复制';
  }, 1500);
};

watch(
  () => props.metadata?.sourcePath,
  () => {
    resetSelectedLines();
    isMultiSelectEnabled.value = false;
    perLineCopyLabel.value = {};
    playbackFollowPausedUntil = 0;
    props.stopShadowReading();
    dismissWordPopup();
    // 换歌是上下文变化：上一条的朗读必须停掉且不恢复（「meta:」前缀只属于本面板）。
    if (tts.activeLineKey.value.startsWith('meta:')) {
      tts.abandon();
    }
  }
);

// 上下文收走就把词卡收掉：它 teleport 到 body，不会随面板 v-show / 卸载消失。
// dismiss 不恢复播放（ADR-0034 路径 3/4/5）；SearchView 被 KeepAlive 缓存时走 onDeactivated。
watch(
  () => props.metadata?.songId,
  () => dismissWordPopup()
);
// 右栏用 v-show 复用（切「滚动歌词 / 段落解析」不卸载），页签走掉也要把 body 上的词卡收走，
// 并停掉本面板发起的朗读（上下文收走 = 不恢复，与 ADR-0034 路径 3/4/5 一致）。
watch(
  () => props.isActive,
  (active) => {
    if (active === false) {
      dismissWordPopup();
      if (ownsReadPlayback()) {
        tts.abandon();
      }
    }
  }
);
// 同一首歌换命中也是上下文变化：词卡的 origin（行）不再指向当前选中的那一句。
watch(
  () => props.selectedEntryTime,
  () => dismissWordPopup()
);
onDeactivated(() => {
  dismissWordPopup();
  if (ownsReadPlayback()) {
    tts.abandon();
  }
});
onBeforeUnmount(() => dismissWordPopup());
</script>
