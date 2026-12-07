<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <div
      class="mb-2 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-2.5 py-2 text-xs text-[var(--ok-text-secondary)]"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <!-- 左侧：显示层连体分段条，中英等所有语言保持统一的单行阅读控制 -->
        <div
          class="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-0.5"
          role="group"
          :aria-label="t('lyrics.metadata.displaySection')"
        >
          <button
            v-if="metadataHasTranslation"
            type="button"
            :class="[segmentBtnClass, segmentBtnStateClass(effectiveShowMetadataTranslation)]"
            :aria-pressed="effectiveShowMetadataTranslation"
            :disabled="isTimelineEditMode"
            @click="toggleMetadataTranslation"
          >
            {{ t('lyrics.metadata.translation') }}
          </button>
          <button
            v-if="metadataHasRomaji"
            type="button"
            :class="[segmentBtnClass, segmentBtnStateClass(effectiveShowMetadataRomaji)]"
            :aria-pressed="effectiveShowMetadataRomaji"
            :disabled="isTimelineEditMode"
            @click="toggleMetadataRomaji"
          >
            {{ t('lyrics.metadata.romaji') }}
          </button>
          <button
            type="button"
            :class="[segmentBtnClass, segmentBtnStateClass(effectiveShowMetadataTimeline)]"
            :aria-pressed="effectiveShowMetadataTimeline"
            :disabled="isTimelineEditMode"
            @click="toggleMetadataTimeline"
          >
            {{ t('lyrics.metadata.timeline') }}
          </button>
          <button
            type="button"
            :class="[segmentBtnClass, segmentBtnStateClass(effectiveShowMetadataTokens)]"
            :aria-pressed="effectiveShowMetadataTokens"
            :disabled="isTimelineEditMode || (!metadataHasTokens && !effectiveShowMetadataTokens)"
            :title="metadataTokensTitle"
            @click="toggleMetadataTokens"
          >
            {{ t('lyrics.metadata.tokens') }}
          </button>
        </div>

        <!-- 右侧：固定三槽动作区（多选 · 编辑下拉/退出 · 复制） -->
        <div class="ml-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            :class="[toolbarBtnClass, toolbarBtnStateClass(isMultiSelectEnabled)]"
            :aria-pressed="isMultiSelectEnabled"
            :disabled="isAnyEditActive"
            @click="toggleMultiSelect"
          >
            <ListChecks class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{{ t('lyrics.metadata.multiSelect') }}</span>
          </button>

          <div v-if="canEditTimeline" ref="editMenuRef" class="relative">
            <button
              type="button"
              :class="[toolbarBtnClass, toolbarBtnStateClass(isAnyEditActive || isEditMenuOpen)]"
              :aria-expanded="canEditLinks && !isAnyEditActive ? isEditMenuOpen : undefined"
              :aria-haspopup="canEditLinks && !isAnyEditActive ? 'menu' : undefined"
              :aria-pressed="isAnyEditActive"
              :title="editTriggerTitle"
              :disabled="isSavingLinks"
              @click="handleEditTriggerClick"
            >
              <X v-if="isAnyEditActive" class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <Pencil v-else class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{{ isAnyEditActive ? t('lyrics.metadata.exitEdit') : t('lyrics.metadata.editSection') }}</span>
              <ChevronDown
                v-if="canEditLinks && !isAnyEditActive"
                class="h-3 w-3 shrink-0 opacity-70 transition-transform duration-150"
                :class="isEditMenuOpen ? 'rotate-180' : ''"
                aria-hidden="true"
              />
            </button>

            <div
              v-if="isEditMenuOpen && canEditLinks && !isAnyEditActive"
              role="menu"
              class="absolute right-0 top-full z-30 mt-1.5 min-w-[10.5rem] rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-1 shadow-[0_8px_24px_rgba(0,0,0,0.12)]"
            >
              <button
                type="button"
                role="menuitem"
                class="flex w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-control-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ok-brand)]"
                @click="selectTimelineEdit"
              >
                <Clock class="h-3.5 w-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
                <span>{{ t('lyrics.metadata.editTimeline') }}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                class="flex w-full cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs text-[var(--ok-text-primary)] transition-colors hover:bg-[var(--ok-control-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ok-brand)]"
                @click="selectLinkEdit"
              >
                <Link2 class="h-3.5 w-3.5 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
                <span>{{ t('lyrics.metadata.editLinks') }}</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            class="inline-flex min-w-[4.75rem] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
            :class="
              metadataCopyState === 'copied'
                ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-brand-text)]'
                : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]'
            "
            @click="copyDisplayedMetadata"
          >
            <component
              :is="metadataCopyState === 'copied' ? Check : Copy"
              class="h-3.5 w-3.5 shrink-0"
              aria-hidden="true"
            />
            <span aria-live="polite">{{ metadataCopyLabel }}</span>
          </button>
        </div>
      </div>

      <LyricsTimelineEditBar
        v-if="isTimelineEditMode"
        v-model:global-offset-input="globalOffsetInput"
        :pending-global-delta-ms="pendingGlobalDeltaMs"
        :max-timeline-ms="MAX_TIMELINE_MS"
        :has-timeline-draft="hasTimelineDraft"
        :is-saving-timeline="isSavingTimeline"
        :timeline-draft-summary="timelineDraftSummary"
        :format-delta-ms="formatDeltaMs"
        @step-global-offset="stepGlobalOffset"
        @commit-global-offset-input="commitGlobalOffsetInput"
        @reset-global-offset-input="resetGlobalOffsetInput"
        @select-input-text="selectInputText"
        @revert="revertTimelineDraft"
        @save="saveTimelineDraft"
      />

      <div
        v-if="!isTimelineEditMode && temporaryLyricOffset !== 0"
        class="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--ok-brand-text)]"
      >
        <span>{{
          t('lyrics.metadata.temporaryOffsetBanner', {
            delta: `${formatTemporaryLyricOffsetSeconds(temporaryLyricOffset)}s`
          })
        }}</span>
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
          {{ t('lyrics.metadata.undoSave') }}
        </button>
      </div>

      <p v-if="timelineEditError" class="mt-2 text-xs text-[var(--ok-danger)]" role="alert">
        {{ timelineEditError }}
      </p>

      <form
        v-if="isLinkEditing"
        class="mt-3 grid gap-3 border-t border-[var(--ok-divider)] pt-3"
        @submit.prevent="saveLinks"
      >
        <div class="grid grid-cols-[repeat(auto-fit,minmax(16rem,1fr))] gap-3">
          <label class="grid gap-1">
            <span class="text-[11px] text-[var(--ok-text-muted)]">{{ t('lyrics.metadata.linksNeteaseLabel') }}</span>
            <textarea
              v-model="neteaseLinksInput"
              rows="2"
              spellcheck="false"
              class="w-full resize-y rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2 py-1.5 font-mono text-xs text-[var(--ok-text-primary)] outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
              :placeholder="t('lyrics.metadata.linksPlaceholder')"
              :disabled="isSavingLinks"
            ></textarea>
          </label>
          <label class="grid gap-1">
            <span class="text-[11px] text-[var(--ok-text-muted)]">{{ t('lyrics.metadata.linksYoutubeLabel') }}</span>
            <textarea
              v-model="youtubeLinksInput"
              rows="2"
              spellcheck="false"
              class="w-full resize-y rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2 py-1.5 font-mono text-xs text-[var(--ok-text-primary)] outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
              :placeholder="t('lyrics.metadata.linksPlaceholder')"
              :disabled="isSavingLinks"
            ></textarea>
          </label>
        </div>
        <p class="text-[11px] leading-5 text-[var(--ok-text-muted)]">{{ t('lyrics.metadata.linksHint') }}</p>
        <p v-if="linkError" class="text-xs text-[var(--ok-danger)]" role="alert">{{ linkError }}</p>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            class="cursor-pointer whitespace-nowrap rounded-lg border border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] px-3 py-1.5 text-[var(--ok-text-primary)] transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="isSavingLinks"
          >
            {{ isSavingLinks ? t('lyrics.metadata.linksSaving') : t('lyrics.metadata.linksSave') }}
          </button>
          <button
            type="button"
            class="cursor-pointer whitespace-nowrap rounded-lg border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-3 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="isSavingLinks"
            @click="closeLinkEditing"
          >
            {{ t('lyrics.metadata.linksCancel') }}
          </button>
        </div>
      </form>
      <p v-else-if="linkNotice" class="mt-2 text-xs text-[var(--ok-text-secondary)]">{{ linkNotice }}</p>

      <div
        v-if="isMultiSelectEnabled"
        class="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[var(--ok-divider)] pt-2"
      >
        <span class="mr-1 whitespace-nowrap text-xs font-medium tabular-nums text-[var(--ok-text-secondary)]">
          {{ t('lyrics.metadata.selectedCount', { count: selectedLineKeys.size }) }}
        </span>
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2.5 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="selectedLineKeys.size === 0"
          @click="playSelected"
        >
          <Square v-if="isShadowActiveForSelected && !shadowIsLooping" class="h-3.5 w-3.5" />
          <Play v-else class="h-3.5 w-3.5" />
          {{
            isShadowActiveForSelected && !shadowIsLooping
              ? t('lyrics.metadata.stopPreview')
              : t('lyrics.metadata.previewSelected')
          }}
        </button>
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2.5 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="selectedLineKeys.size === 0"
          @click="loopSelected"
        >
          <Square v-if="isShadowActiveForSelected && shadowIsLooping" class="h-3.5 w-3.5" />
          <Repeat2 v-else class="h-3.5 w-3.5" />
          {{
            isShadowActiveForSelected && shadowIsLooping
              ? t('lyrics.metadata.stopLoop')
              : t('lyrics.metadata.loopSelected')
          }}
        </button>
        <!-- 朗读（TTS）与上面的原曲动作分组：文案用「朗读」，播放中变「停止朗读」。 -->
        <span class="mx-0.5 h-4 w-px bg-[var(--ok-divider)]" aria-hidden="true"></span>
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2.5 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
          :disabled="readingSelectedDisabled"
          :aria-pressed="isReadingSelected"
          :title="readingSelectedTitle"
          @click="speakSelected"
        >
          <LoaderCircle v-if="isReadingSelectedSynthesizing" class="h-3.5 w-3.5 animate-spin" />
          <Square v-else-if="isReadingSelected" class="h-3.5 w-3.5" />
          <Volume2 v-else class="h-3.5 w-3.5" />
          {{ isReadingSelected ? ttsStopLabel() : t('lyrics.metadata.readSelected') }}
        </button>
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-2.5 py-1.5 text-[var(--ok-control-text)] transition-colors hover:bg-[var(--ok-control-hover)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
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
        {{ t('lyrics.metadata.loading') }}
      </div>

      <div
        v-else-if="error"
        class="rounded-[10px] border border-[var(--ok-danger)] bg-[var(--ok-surface-3)] px-4 py-3 text-sm text-[var(--ok-danger)]"
      >
        {{ error }}
      </div>

      <div v-else-if="!metadata" class="grid h-full place-items-center text-sm text-[var(--ok-text-secondary)]">
        {{ t('lyrics.metadata.empty') }}
      </div>

      <div v-else class="select-text">
        <header class="border-b border-[var(--ok-divider)] pb-4">
          <div class="grid gap-1.5">
            <div class="grid grid-cols-[80px_1fr] items-baseline gap-3">
              <span class="text-[11px] text-[var(--ok-text-muted)]">{{ t('lyrics.metadata.sourceLabel') }}</span>
              <button
                v-if="canRevealSource"
                type="button"
                class="min-w-0 cursor-pointer break-all text-left text-xs leading-5 text-[var(--ok-text-muted)] underline decoration-[var(--ok-border-strong)] underline-offset-2 transition-colors hover:text-[var(--ok-brand-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ok-brand)]"
                :title="t('lyrics.metadata.revealSourceTitle', { path: displaySourcePath })"
                @click="revealSourceFile"
              >
                {{ displaySourcePath }}
              </button>
              <span v-else class="min-w-0 break-all text-xs leading-5 text-[var(--ok-text-muted)]">
                {{ displaySourcePath }}
              </span>
            </div>
            <div
              v-for="tag in metadata.tags"
              :key="`${tag.key}-${tag.rawText}`"
              class="grid grid-cols-[80px_1fr] items-baseline gap-3"
            >
              <span class="text-[11px] text-[var(--ok-text-muted)]">{{ tagDisplayLabel(tag) }}</span>
              <a
                v-if="tag.href"
                :href="tag.href"
                target="_blank"
                rel="noopener noreferrer"
                class="min-w-0 break-all text-sm leading-6 text-[var(--ok-brand-text)] underline decoration-[var(--ok-brand-muted)] underline-offset-2 transition-colors hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ok-brand)]"
                :title="t('lyrics.metadata.openExternalTitle', { href: tag.href })"
              >
                {{ tag.value }}
              </a>
              <span v-else class="min-w-0 break-words text-sm leading-6 text-[var(--ok-text-primary)]">{{
                tag.value
              }}</span>
            </div>
          </div>
        </header>

        <section class="mt-5" aria-labelledby="timed-lyrics-heading">
          <div class="mb-3 flex items-end justify-between gap-3">
            <p id="timed-lyrics-heading" class="text-sm font-semibold text-[var(--ok-text-primary)]">
              {{ t('lyrics.metadata.timelineHeading') }}
            </p>
            <span class="text-[11px] tabular-nums text-[var(--ok-text-muted)]">{{
              t('lyrics.metadata.lineCount', { count: metadata.entries.length })
            }}</span>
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
                          :aria-label="
                            t('lyrics.metadata.lineTimeInputAria', {
                              prefix: isEntryTimeDirty(entry) ? t('lyrics.metadata.modifiedPrefix') : ''
                            })
                          "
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
                            :aria-label="t('lyrics.metadata.stepUpAria')"
                            :title="t('lyrics.metadata.stepUpTitle')"
                            @mousedown.prevent
                            @click.stop="stepLineTime(entry, 100)"
                          >
                            <ChevronUp class="h-3 w-3" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            class="grid flex-1 cursor-pointer place-items-center border-t border-[var(--ok-control-border)] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ok-brand)]"
                            :aria-label="t('lyrics.metadata.stepDownAria')"
                            :title="t('lyrics.metadata.stepDownTitle')"
                            @mousedown.prevent
                            @click.stop="stepLineTime(entry, -100)"
                          >
                            <ChevronDown class="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                      <div class="flex items-center gap-1" :aria-label="t('lyrics.metadata.lineEditActionsAria')">
                        <button
                          type="button"
                          class="cursor-pointer rounded-md border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-1.5 py-0.5 text-[10px] text-[var(--ok-control-text)] transition hover:bg-[var(--ok-control-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
                          :title="t('lyrics.metadata.setCurrentTimeTitle')"
                          @mousedown.prevent
                          @click.stop="setLineTimeToCurrent(entry)"
                        >
                          {{ t('lyrics.metadata.setCurrentTime') }}
                        </button>
                        <button
                          type="button"
                          class="cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] text-[var(--ok-text-secondary)] transition hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
                          :title="t('lyrics.metadata.cancelLineEditTitle')"
                          @mousedown.prevent
                          @click.stop="cancelLineTimeEdit"
                        >
                          {{ t('lyrics.metadata.cancel') }}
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
                            ? t('lyrics.metadata.editLineTimeDirtyTitle', {
                                time: formatTimelineMs(entryDisplayMs(entry))
                              })
                            : t('lyrics.metadata.editLineTimeTitle', {
                                time: formatTimelineMs(entryDisplayMs(entry))
                              })
                        "
                        :aria-label="
                          t('lyrics.metadata.editLineTimeAria', {
                            prefix: isEntryTimeDirty(entry) ? t('lyrics.metadata.modifiedPrefix') : '',
                            time: formatTimelineMs(entryDisplayMs(entry))
                          })
                        "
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
                      {{ t('lyrics.metadata.currentLineBadge') }}
                    </span>
                    <span
                      v-if="isEntryReadActive(entry, entryIndex)"
                      class="self-center rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      {{ t('lyrics.metadata.readingBadge') }}
                    </span>
                    <span
                      v-else-if="isLocatedEntry(entry)"
                      class="self-center rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      {{ selectedEntryLabel ?? t('lyrics.metadata.hitFallbackBadge') }}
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
                      {{ t('lyrics.metadata.currentLineBadge') }}
                    </span>
                    <span
                      v-else-if="isLocatedEntry(entry)"
                      class="ml-2 inline-block rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 align-middle text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      {{ selectedEntryLabel ?? t('lyrics.metadata.hitFallbackBadge') }}
                    </span>
                    <span
                      v-if="isEntryReadActive(entry, entryIndex)"
                      class="ml-2 inline-block rounded-full border border-[var(--ok-brand-muted)] bg-[var(--ok-surface-2)] px-1.5 py-0.5 align-middle text-[11px] leading-none font-normal text-[var(--ok-brand-text)]"
                    >
                      {{ t('lyrics.metadata.readingBadge') }}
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
                    {{ displayedTranslations[entryIndex] }}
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
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && !shadowIsLooping
                        ? t('lyrics.metadata.stopPreview')
                        : t('lyrics.metadata.previewLine')
                    "
                    :aria-label="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && !shadowIsLooping
                        ? t('lyrics.metadata.stopPreview')
                        : t('lyrics.metadata.previewLine')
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
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && shadowIsLooping
                        ? t('lyrics.metadata.stopLoop')
                        : t('lyrics.metadata.loopLine')
                    "
                    :aria-label="
                      shadowActiveKey === buildEntryKey(entry, entryIndex) && shadowIsLooping
                        ? t('lyrics.metadata.stopLoop')
                        : t('lyrics.metadata.loopLine')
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
                  <span
                    v-if="entryLanguage(entry)"
                    class="mx-0.5 h-4 w-px bg-[var(--ok-divider)]"
                    aria-hidden="true"
                  ></span>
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
                    :title="lineCopyTitle(buildEntryKey(entry, entryIndex))"
                    :aria-label="lineCopyTitle(buildEntryKey(entry, entryIndex))"
                    @click.stop="copyLine(entry, entryIndex)"
                  >
                    <Check v-if="perLineCopyState[buildEntryKey(entry, entryIndex)] === 'copied'" class="h-3.5 w-3.5" />
                    <Copy v-else class="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
          <p v-else class="text-sm text-[var(--ok-text-secondary)]">{{ t('lyrics.metadata.emptyTimeline') }}</p>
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
import { computed, nextTick, onBeforeUnmount, onDeactivated, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Link2,
  ListChecks,
  LoaderCircle,
  Pencil,
  Play,
  Repeat2,
  Square,
  Volume2,
  X
} from '@lucide/vue';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import type { TokenDetail } from '@shared/types/tokenization.js';
import type { LyricsFileMetadata, LyricsMetadataEntry } from '../composables/useLyricsMetadata.js';
import { isConvertibleLyricSource } from '@shared/types/lyrics.js';
import { isSutaBundlePath } from '@okashi/core';
import { apiClient, apiErrorMessage } from '../utils/apiClient.js';
import { shouldConvertSimplifiedContent } from '../i18n/index.js';
import { displayLrcTranslations } from '../utils/traditionalChinese.js';
import { useLyricsMetadataReadAloud } from '../composables/useLyricsMetadataReadAloud.js';
import {
  MAX_TIMELINE_MS,
  formatDeltaMs,
  formatTimelineMs,
  parseTimelineInput,
  selectInputText,
  useLyricsTimelineDraft
} from '../composables/useLyricsTimelineDraft.js';
import { useScrollRestore } from '../composables/useScrollRestore.js';
import { useWordDetailPopup } from '../composables/useWordDetailPopup.js';
import { hasTranslation } from '../i18n/index.js';
import { hasLyricRomaji, hasLyricTranslation } from '../utils/lyricToggleAvailability.js';
import { formatTemporaryLyricOffsetSeconds } from '../utils/temporaryLyricOffset.js';
import { platformLabel, ttsStopLabel } from '../utils/displayLabels.js';
import { centerRowInScroller, type CenterRowMode } from '../utils/centerRowInScroller.js';
import { cancelSmoothScroll } from '../utils/smoothScroll.js';
import LyricsTimelineEditBar from './lyrics/LyricsTimelineEditBar.vue';
import TokenPillFlow from './tokenizer/TokenPillFlow.vue';
import WordDetailPopup from './WordDetailPopup.vue';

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
  /** 当前媒体是否在播。播放跟随只在播放中生效；暂停时保持原滚动位置。 */
  isPlaying?: boolean;
  /** 需要定位并高亮的条目时间。搜索上下文传入命中句时间；不传时不定位。 */
  selectedEntryTime?: number | null;
  /** 定位条目的标记文本 —— a11y 要求不能只靠颜色表达。 */
  selectedEntryLabel?: string;
  /** 播放上下文的当前行时间。只有全屏播放面板传入；搜索页必须保持 undefined（ADR-0023）。 */
  currentLineTime?: number | null;
  /** 只有全屏播放上下文传 true；搜索页保持只读。 */
  canEdit?: boolean;
  /** 全局播放器当前时间（秒），供「取当前播放时间」使用。 */
  currentPlaybackTime?: number | null;
  /** 播放上下文当前的临时时间偏移（秒）；只读提示，不改写行首源文件时间戳显示。 */
  temporaryLyricOffset?: number;
  /** 进入时间轴编辑态时读取并归零当前临时时间偏移（返回毫秒），实现平滑接力。 */
  consumeTemporaryLyricOffsetForEdit?: () => number;
  /** 保存成功后把新元信息送回组合根，更新按 songId 归属的唯一缓存。 */
  onTimelineSaved?: (metadata: LyricsFileMetadata | null) => void;
}

const props = withDefaults(defineProps<Props>(), {
  temporaryLyricOffset: 0
});

// 工具栏样式：左侧连体分段条 + 右侧紧凑动作按钮，中 / 英 / 繁共用同一单行骨架。
const segmentBtnClass =
  'cursor-pointer whitespace-nowrap rounded-md px-2.5 py-1 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-[var(--ok-brand)] disabled:cursor-not-allowed';
const segmentBtnStateClass = (active: boolean): string =>
  active
    ? 'bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)] shadow-[inset_0_0_0_1px_var(--ok-chip-active-border)]'
    : 'text-[var(--ok-text-secondary)] hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] disabled:bg-transparent disabled:text-[var(--ok-text-disabled)] disabled:hover:bg-transparent';
const toolbarBtnClass =
  'inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)] disabled:cursor-not-allowed disabled:border-transparent disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]';
const toolbarBtnStateClass = (active: boolean): string =>
  active
    ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
    : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]';
const { t } = useI18n();
const metadataCopyState = ref<'idle' | 'copied' | 'failed'>('idle');
const selectedCopyState = ref<{ status: 'idle' | 'copied' | 'failed'; count: number }>({ status: 'idle', count: 0 });
const isMultiSelectEnabled = ref(false);
const selectedLineKeys = ref<Set<string>>(new Set());
const perLineCopyState = ref<Record<string, 'idle' | 'copied' | 'failed'>>({});

const metadataCopyLabel = computed(() => {
  if (metadataCopyState.value === 'copied') return t('lyrics.metadata.copied');
  if (metadataCopyState.value === 'failed') return t('lyrics.metadata.copyFailed');
  return t('lyrics.metadata.copy');
});

const selectedCopyLabel = computed(() => {
  if (selectedCopyState.value.status === 'copied') {
    return t('lyrics.metadata.copiedSelectedCount', { count: selectedCopyState.value.count });
  }
  if (selectedCopyState.value.status === 'failed') {
    return t('lyrics.metadata.copyFailed');
  }
  return t('lyrics.metadata.copySelected');
});

const lineCopyTitle = (key: string): string => {
  const status = perLineCopyState.value[key];
  if (status === 'copied') return t('lyrics.metadata.copied');
  if (status === 'failed') return t('lyrics.metadata.copyFailed');
  return t('lyrics.metadata.copyLine');
};

const tagDisplayLabel = (tag: { key: string; label: string }): string =>
  hasTranslation(`backend.lrcTags.${tag.key}`) ? t(`backend.lrcTags.${tag.key}`) : tag.label;

const displaySourcePath = computed(() => {
  const metadata = props.metadata;
  if (!metadata) {
    return '';
  }
  if (metadata.sourceKind === 'online' && metadata.sourcePlatform) {
    return t('lyrics.metadata.onlineSourcePath', { platform: platformLabel(metadata.sourcePlatform) });
  }
  return metadata.sourcePath;
});

// 外链编辑：仅 `.suta` 学习包（audioSources 是外链的唯一真相源，ADR-0079 / ADR-0080）。
const isLinkEditing = ref(false);
// 编辑下拉菜单：将「编辑时间轴」与「编辑外链」收进单一入口，常态不额外占用行宽且天然互斥。
const isEditMenuOpen = ref(false);
const editMenuRef = ref<HTMLElement | null>(null);
const isAnyEditActive = computed(() => isTimelineEditMode.value || isLinkEditing.value);
const isSavingLinks = ref(false);
const neteaseLinksInput = ref('');
const youtubeLinksInput = ref('');
const linkError = ref('');
const linkNotice = ref('');

const canEditLinks = computed(() => {
  const metadata = props.metadata;
  return (
    props.canEdit === true &&
    !!metadata?.sourceFingerprint &&
    metadata.sourceKind === 'local-file' &&
    isSutaBundlePath(metadata.sourcePath)
  );
});

const tagValuesOf = (...keys: string[]): string =>
  (props.metadata?.tags ?? [])
    .filter((tag) => keys.includes(tag.key))
    .map((tag) => tag.value)
    .join('\n');

const closeLinkEditing = () => {
  isLinkEditing.value = false;
  linkError.value = '';
};

const openLinkEditing = () => {
  isMultiSelectEnabled.value = false;
  resetSelectedLines();
  neteaseLinksInput.value = tagValuesOf('netease');
  youtubeLinksInput.value = tagValuesOf('yt', 'youtube');
  linkError.value = '';
  linkNotice.value = '';
  isLinkEditing.value = true;
};

const editTriggerTitle = computed(() => {
  if (isTimelineEditMode.value) return t('lyrics.metadata.exitEditTitle');
  if (isLinkEditing.value) return t('lyrics.metadata.exitEdit');
  return canEditLinks.value ? t('lyrics.metadata.editSection') : t('lyrics.metadata.editTimeline');
});

const handleEditTriggerClick = () => {
  if (isTimelineEditMode.value) {
    toggleTimelineEditMode();
    return;
  }
  if (isLinkEditing.value) {
    closeLinkEditing();
    return;
  }
  if (!canEditLinks.value) {
    toggleTimelineEditMode();
    return;
  }
  isEditMenuOpen.value = !isEditMenuOpen.value;
};

const selectTimelineEdit = () => {
  isEditMenuOpen.value = false;
  closeLinkEditing();
  if (!isTimelineEditMode.value) {
    toggleTimelineEditMode();
  }
};

const selectLinkEdit = () => {
  isEditMenuOpen.value = false;
  if (isTimelineEditMode.value) {
    return;
  }
  openLinkEditing();
};

const handleEditMenuOutsidePointer = (event: PointerEvent) => {
  const root = editMenuRef.value;
  if (root && event.target instanceof Node && !root.contains(event.target)) {
    isEditMenuOpen.value = false;
  }
};

const handleEditMenuKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    isEditMenuOpen.value = false;
  }
};

const detachEditMenuListeners = () => {
  document.removeEventListener('pointerdown', handleEditMenuOutsidePointer);
  document.removeEventListener('keydown', handleEditMenuKeydown);
};

watch(isEditMenuOpen, (open) => {
  if (open) {
    document.addEventListener('pointerdown', handleEditMenuOutsidePointer);
    document.addEventListener('keydown', handleEditMenuKeydown);
  } else {
    detachEditMenuListeners();
  }
});

const splitLinkLines = (text: string): string[] =>
  text
    .split(/\r\n|\n|\r/)
    .map((line) => line.trim())
    .filter(Boolean);

const saveLinks = async () => {
  const metadata = props.metadata;
  if (!metadata?.sourceFingerprint || isSavingLinks.value) {
    return;
  }
  isSavingLinks.value = true;
  linkError.value = '';
  try {
    const result = await apiClient.editLyricsAudioSources({
      songId: metadata.songId,
      sourceFingerprint: metadata.sourceFingerprint,
      netease: splitLinkLines(neteaseLinksInput.value),
      youtube: splitLinkLines(youtubeLinksInput.value)
    });
    props.onTimelineSaved?.(result.metadata);
    linkNotice.value = t('lyrics.metadata.linksSavedNotice');
    isLinkEditing.value = false;
  } catch (error) {
    linkError.value = apiErrorMessage(error, t('lyrics.metadata.linksSaveFailedFallback'));
  } finally {
    isSavingLinks.value = false;
  }
};

const resetSelectedLines = () => {
  selectedLineKeys.value = new Set();
};

const {
  isTimelineEditMode,
  globalOffsetInput,
  pendingGlobalDeltaMs,
  lineTimeInput,
  timelineEditError,
  timelineNotice,
  isSavingTimeline,
  canEditTimeline,
  isEntryTimeDirty,
  entryDisplayMs,
  hasTimelineDraft,
  timelineDraftSummary,
  canUndoTimelineSave,
  isEditingEntry,
  focusLineTimeInput,
  beginLineTimeEdit,
  cancelLineTimeEdit,
  commitLineTimeOnBlur,
  commitLineTimeEdit,
  setLineTimeToCurrent,
  stepLineTime,
  stepGlobalOffset,
  commitGlobalOffsetInput,
  resetGlobalOffsetInput,
  revertTimelineDraft,
  saveTimelineDraft,
  undoTimelineSave,
  toggleTimelineEditMode
} = useLyricsTimelineDraft({
  metadata: () => props.metadata,
  canEdit: () => props.canEdit === true,
  currentPlaybackTime: () => props.currentPlaybackTime,
  consumeInitialGlobalOffsetMs: () => props.consumeTemporaryLyricOffsetForEdit?.() ?? 0,
  onEnterEditMode: () => {
    isMultiSelectEnabled.value = false;
    resetSelectedLines();
  },
  onTimelineSaved: (metadata) => props.onTimelineSaved?.(metadata)
});

// 编辑期临时覆盖显示偏好：只保留时间轴，但不永久改写用户的显示设置。
const effectiveShowMetadataTranslation = computed(() => !isTimelineEditMode.value && props.showMetadataTranslation);
const displayedTranslations = computed(() => {
  const metadata = props.metadata;
  if (!metadata) return [];
  const isConvertible = isConvertibleLyricSource(metadata.sourceKind, metadata.sourcePath);
  const enabled = shouldConvertSimplifiedContent.value;
  return displayLrcTranslations(
    metadata.entries.map((entry) => entry.translationText),
    isConvertible,
    enabled
  );
});
const effectiveShowMetadataRomaji = computed(() => !isTimelineEditMode.value && props.showMetadataRomaji);
const effectiveShowMetadataTimeline = computed(() => isTimelineEditMode.value || props.showMetadataTimeline);
const effectiveShowMetadataTokens = computed(() => !isTimelineEditMode.value && props.showMetadataTokens);

const canRevealSource = computed(() => props.metadata?.sourceKind === 'local-file');

const revealSourceFile = () => {
  const sourcePath = props.metadata?.sourcePath;
  if (!sourcePath || props.metadata?.sourceKind !== 'local-file') {
    return;
  }
  void window.okashi?.revealFileInFolder?.(sourcePath);
};

/** 「分词 / 翻译 / 罗马音」开关的可用性：按当前歌曲元信息实有内容决定。 */
const metadataHasTokens = computed(() => props.metadata?.entries.some((entry) => entry.tokens?.length) ?? false);
const metadataHasTranslation = computed(() => hasLyricTranslation(props.metadata?.entries ?? []));
const metadataHasRomaji = computed(() => hasLyricRomaji(props.metadata?.entries ?? []));

const metadataTokensTitle = computed(() =>
  isTimelineEditMode.value
    ? t('lyrics.metadata.tokensDisabledEditing')
    : metadataHasTokens.value
      ? t('lyrics.metadata.tokensEnabledHint')
      : t('lyrics.metadata.tokensUnavailableHint')
);

/** 只有开关打开且该行确有词元时才走词块渲染，其余行保持纯文本。 */
const renderTokensFor = (entry: LyricsMetadataEntry): boolean =>
  effectiveShowMetadataTokens.value && (entry.tokens?.length ?? 0) > 0;

// 面板自己的词卡实例：回调一律用箭头包装（props 是响应式的）。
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
  event.stopPropagation();
  if (!props.metadata) {
    return;
  }
  void openWordPopup(token, event, { songId: props.metadata.songId, lineTime: entry.time });
};

const buildEntryKey = (entry: { time: number; rawText: string }, index: number) =>
  `${entry.time.toFixed(3)}:${index}:${entry.rawText}`;

const LOCATED_TIME_EPSILON = 0.005;

const isLocatedEntry = (entry: { time: number }): boolean =>
  props.selectedEntryTime !== null &&
  props.selectedEntryTime !== undefined &&
  Math.abs(entry.time - props.selectedEntryTime) <= LOCATED_TIME_EPSILON;

const isCurrentEntry = (entry: { time: number }): boolean =>
  props.currentLineTime !== null &&
  props.currentLineTime !== undefined &&
  Math.abs(entry.time - props.currentLineTime) <= LOCATED_TIME_EPSILON;

const scrollerRef = ref<HTMLDivElement | null>(null);
useScrollRestore(scrollerRef);
let hasManualScrollIntent = false;
const PLAYBACK_FOLLOW_RESUME_MS = 1200;
let playbackFollowPausedUntil = 0;
let centeringTimers: number[] = [];
let playbackCenteringTimers: number[] = [];
const CENTER_TOLERANCE_PX = 6;

const {
  isShadowActiveForSelected,
  playSingleLineForEntry,
  loopSingleLineForEntry,
  playSelected,
  loopSelected,
  entryLanguage,
  isEntryReadActive,
  isEntryReadSynthesizing,
  entryReadDisabled,
  readButtonClass,
  readButtonTitle,
  toggleEntrySpeak,
  isReadingSelected,
  isReadingSelectedSynthesizing,
  readingSelectedDisabled,
  readingSelectedTitle,
  speakSelected,
  stopReadAloudIfOwned,
  stopReadAloudOnSongChange
} = useLyricsMetadataReadAloud({
  metadata: () => props.metadata,
  scrollerRef,
  selectedLineKeys,
  shadowActiveKey: () => props.shadowActiveKey,
  isShadowPlaying: () => props.isShadowPlaying,
  playSingleLine: (startSec, endSec, key) => props.playSingleLine(startSec, endSec, key),
  loopSingleLine: (startSec, endSec, key) => props.loopSingleLine(startSec, endSec, key),
  playMultipleSegments: (segments, key) => props.playMultipleSegments(segments, key),
  loopMultipleSegments: (segments, key) => props.loopMultipleSegments(segments, key),
  stopShadowReading: () => props.stopShadowReading(),
  buildEntryKey,
  hasManualScrollIntent: () => hasManualScrollIntent,
  resetManualScrollIntent: () => {
    hasManualScrollIntent = false;
  },
  centerTolerancePx: CENTER_TOLERANCE_PX
});

/** 行容器的状态样式（多种含义兼顾非颜色线索）。 */
const entryRowClass = (entry: { time: number; rawText: string }, index: number) => {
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

/** 把目标行滚到面板可视区中部；切入/重进时传 instant 直接落位，停留时传 smooth 平滑跟随。 */
const centerEntry = (selector: string, mode: CenterRowMode = 'smooth') => {
  const scroller = scrollerRef.value;
  if (!scroller || scroller.clientHeight <= 0) {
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

  if (Math.abs(scroller.scrollTop - clampedTop) <= CENTER_TOLERANCE_PX) {
    return;
  }

  centerRowInScroller(scroller, target, mode);
};

const centerLocatedEntry = () => centerEntry('[data-located-entry="true"]');

/** 播放跟随的目标是「当前句」；暂停与用户刚滚过的窗口内不抢滚动。 */
const centerCurrentEntry = (mode: CenterRowMode = 'smooth') => {
  if (props.isActive === false || props.isPlaying !== true) {
    return;
  }
  if (Date.now() < playbackFollowPausedUntil) {
    return;
  }
  centerEntry('[data-current-entry="true"]', mode);
};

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

const scheduleCenterCurrentEntry = (mode: CenterRowMode = 'smooth') => {
  clearPlaybackCenteringTimers();
  void nextTick(() => centerCurrentEntry(mode));
  for (const delay of [140, 380]) {
    playbackCenteringTimers.push(window.setTimeout(() => centerCurrentEntry(mode), delay));
  }
};

const markManualScrollIntent = () => {
  hasManualScrollIntent = true;
  playbackFollowPausedUntil = Date.now() + PLAYBACK_FOLLOW_RESUME_MS;
  clearPlaybackCenteringTimers();
  const scroller = scrollerRef.value;
  if (scroller) {
    cancelSmoothScroll(scroller);
  }
};

const locatedTargetKey = () => `${props.selectedEntryTime ?? ''}|${props.metadata?.sourcePath ?? ''}`;
let lastLocatedTargetKey = '';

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

watch(
  [
    () => props.currentLineTime,
    () => props.metadata?.entries.length,
    () => props.isActive,
    () => props.metadata?.sourcePath
  ],
  ([lineTime, entryCount, isActive, sourcePath], oldValues) => {
    if (lineTime === null || lineTime === undefined) {
      return;
    }
    if (isActive === false || props.isPlaying !== true || !entryCount) {
      return;
    }

    const isEntry = !oldValues || oldValues[2] === false || oldValues[3] !== sourcePath || !oldValues[1];
    if (isEntry) {
      playbackFollowPausedUntil = 0;
      scheduleCenterCurrentEntry('instant');
      return;
    }

    if (Date.now() < playbackFollowPausedUntil) {
      return;
    }
    scheduleCenterCurrentEntry('smooth');
  },
  { immediate: true }
);

onBeforeUnmount(clearPlaybackCenteringTimers);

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

const buildSingleEntryText = (entry: {
  timestampLabel: string;
  time: number;
  rawText: string;
  translationText?: string;
  romajiText?: string;
}) => {
  // 与 LRC 源文件一致：`[mm:ss.xx]歌词`，译文 / 罗马音行沿用同一时间戳。
  const prefix = effectiveShowMetadataTimeline.value ? `[${entry.timestampLabel}]` : '';
  const lines = [`${prefix}${entry.rawText}`.trimEnd()];

  if (effectiveShowMetadataRomaji.value && entry.romajiText) {
    lines.push(`${prefix}${entry.romajiText}`.trimEnd());
  }

  if (effectiveShowMetadataTranslation.value && entry.translationText) {
    lines.push(`${prefix}${entry.translationText}`.trimEnd());
  }

  return lines.join('\n');
};

/** 只复制当前显示的实际歌词：时间轴 / 翻译 / 罗马音随显示开关；不含来源与标签头。 */
const buildCopyText = () => {
  if (!props.metadata) {
    return '';
  }
  return props.metadata.entries
    .map((entry) => buildSingleEntryText(entry))
    .filter((line) => line.trim().length > 0)
    .join('\n');
};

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
    perLineCopyState.value = {
      ...perLineCopyState.value,
      [key]: 'copied'
    };
  } catch {
    perLineCopyState.value = {
      ...perLineCopyState.value,
      [key]: 'failed'
    };
  }

  window.setTimeout(() => {
    perLineCopyState.value = {
      ...perLineCopyState.value,
      [key]: 'idle'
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
    selectedCopyState.value = { status: 'copied', count: selectedEntries.length };
  } catch {
    selectedCopyState.value = { status: 'failed', count: 0 };
  }

  window.setTimeout(() => {
    selectedCopyState.value = { status: 'idle', count: 0 };
  }, 1500);
};

const copyDisplayedMetadata = async () => {
  const text = buildCopyText();
  if (!text) {
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    metadataCopyState.value = 'copied';
  } catch {
    metadataCopyState.value = 'failed';
  }

  window.setTimeout(() => {
    metadataCopyState.value = 'idle';
  }, 1500);
};

watch(
  () => props.metadata?.sourcePath,
  () => {
    isEditMenuOpen.value = false;
    closeLinkEditing();
    linkNotice.value = '';
    resetSelectedLines();
    isMultiSelectEnabled.value = false;
    perLineCopyState.value = {};
    playbackFollowPausedUntil = 0;
    props.stopShadowReading();
    dismissWordPopup();
    stopReadAloudOnSongChange();
  }
);

watch(
  () => props.metadata?.songId,
  () => dismissWordPopup()
);

watch(
  () => props.isActive,
  (active) => {
    if (active === false) {
      clearPlaybackCenteringTimers();
      if (scrollerRef.value) {
        cancelSmoothScroll(scrollerRef.value);
      }
      dismissWordPopup();
      stopReadAloudIfOwned();
    }
  }
);

watch(
  () => props.selectedEntryTime,
  () => dismissWordPopup()
);

// 外链编辑与时间轴编辑互斥：按钮已互相禁用，这里兜底其它入口进入时间轴编辑的情况。
watch(isTimelineEditMode, (editing) => {
  if (editing) {
    closeLinkEditing();
  }
});

onDeactivated(() => {
  isEditMenuOpen.value = false;
  detachEditMenuListeners();
  dismissWordPopup();
  stopReadAloudIfOwned();
});

onBeforeUnmount(() => {
  detachEditMenuListeners();
  dismissWordPopup();
});
</script>
