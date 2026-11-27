import { computed, nextTick, onBeforeUnmount, ref, watch, type ComponentPublicInstance } from 'vue';
import type { LyricsTimelineLineEdit } from '@shared/types/lyrics.js';
import { ApiError, apiClient, apiErrorMessage } from '../utils/apiClient.js';
import { useCorpusRevision } from './useLibraryRevision.js';
import type { LyricsFileMetadata, LyricsMetadataEntry } from './useLyricsMetadata.js';
import { useTimelineEditGuard } from './useTimelineEditGuard.js';

export const MAX_TIMELINE_MS = 99 * 60 * 1000 + 59 * 1000 + 999;

export interface UseLyricsTimelineDraftOptions {
  metadata: () => LyricsFileMetadata | null;
  canEdit: () => boolean;
  currentPlaybackTime: () => number | null | undefined;
  onEnterEditMode: () => void;
  onTimelineSaved?: (metadata: LyricsFileMetadata | null) => void;
}

export function editGroupKey(entry: LyricsMetadataEntry): string {
  return entry.editGroup?.map((ref) => `${ref.lineIndex}:${ref.tokenIndex}`).join('|') ?? '';
}

export function originalEntryMs(entry: LyricsMetadataEntry): number {
  return Math.round(entry.time * 1000);
}

export function formatTimelineMs(timeMs: number): string {
  const safe = Math.max(0, Math.round(timeMs));
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  const milliseconds = String(safe % 1000).padStart(3, '0');
  return `${minutes}:${seconds}.${milliseconds}`;
}

export function parseTimelineInput(value: string): number | null {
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

export function formatDeltaMs(deltaMs: number): string {
  const sign = deltaMs >= 0 ? '+' : '-';
  return `${sign}${(Math.abs(deltaMs) / 1000).toFixed(3)} 秒`;
}

export function formatOffsetSeconds(deltaMs: number): string {
  return (Math.round(deltaMs) / 1000).toFixed(3);
}

export function parseGlobalOffsetInputMs(value: string): number | null {
  const raw = value.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) {
    return null;
  }
  const seconds = Number(raw);
  return Number.isFinite(seconds) ? Math.round(seconds * 1000) : null;
}

export function selectInputText(event: FocusEvent): void {
  if (event.target instanceof HTMLInputElement) {
    event.target.select();
  }
}

export function useLyricsTimelineDraft(options: UseLyricsTimelineDraftOptions) {
  const timelineEditGuard = useTimelineEditGuard();
  const corpusRevision = useCorpusRevision();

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

  const canEditTimeline = computed(() => {
    const metadata = options.metadata();
    return (
      options.canEdit() &&
      metadata?.editable === true &&
      typeof metadata.sourceFingerprint === 'string' &&
      metadata.entries.some((entry) => (entry.editGroup?.length ?? 0) > 0)
    );
  });

  /** 正在内联编辑的条目；输入框里的值在 Enter / 保存 / 离开编辑前都还没进草稿。 */
  const editingEntry = computed<LyricsMetadataEntry | null>(() => {
    const key = editingEntryKey.value;
    if (!key) {
      return null;
    }
    return options.metadata()?.entries.find((entry) => editGroupKey(entry) === key) ?? null;
  });

  function effectiveEntryMs(entry: LyricsMetadataEntry): number {
    const key = editGroupKey(entry);
    const override = key ? lineTimeEdits.value[key] : undefined;
    return override ?? originalEntryMs(entry) + pendingGlobalDeltaMs.value;
  }

  function isEditingEntry(entry: LyricsMetadataEntry): boolean {
    return editingEntryKey.value === editGroupKey(entry);
  }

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

  const canUndoTimelineSave = computed(() => {
    const metadata = options.metadata();
    return (
      options.canEdit() && Boolean(metadata?.songId) && timelineEditGuard.undoAvailableSongId.value === metadata?.songId
    );
  });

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
    const entries = options.metadata()?.entries ?? [];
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
    if (
      Object.values(lineTimeEdits.value).some((target) => target + deltaMs < 0 || target + deltaMs > MAX_TIMELINE_MS)
    ) {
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

  /** 行时间输入框只在正在编辑的那一行挂载；挂载即聚焦，随后可直接用键盘步进。 */
  function focusLineTimeInput(element: Element | ComponentPublicInstance | null): void {
    if (element instanceof HTMLInputElement) {
      void nextTick(() => element.focus());
    }
  }

  function cancelLineTimeEdit(): void {
    editingEntryKey.value = null;
    lineTimeInput.value = '';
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

  /** 失焦即收起当前行的输入框；有效值先提交，无效值直接放弃本次输入。 */
  function commitLineTimeOnBlur(entry: LyricsMetadataEntry): void {
    if (!commitLineTimeEdit(entry)) {
      cancelLineTimeEdit();
    }
  }

  /** 保存 / 离开编辑前把输入框里的值并进草稿；格式非法则中止。 */
  function flushPendingLineEdit(): boolean {
    const entry = editingEntry.value;
    if (!entry || !hasPendingLineInput.value) {
      return true;
    }
    return commitLineTimeEdit(entry);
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

  function setLineTimeToCurrent(entry: LyricsMetadataEntry): void {
    const current = options.currentPlaybackTime();
    if (current === null || current === undefined || !Number.isFinite(current)) {
      timelineEditError.value = '当前没有可用的播放时间';
      return;
    }
    // 点「当前」会先让输入框 blur 并提交，从而退出编辑态；这里重新进入同一行的编辑态。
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
    const metadata = options.metadata();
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
      timelineNotice.value = '已保存歌词时间轴，索引更新中。';
      selfSavedFingerprint = result.metadata?.sourceFingerprint ?? null;
      options.onTimelineSaved?.(result.metadata);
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
    const metadata = options.metadata();
    if (!metadata?.songId || isSavingTimeline.value) {
      return;
    }
    isSavingTimeline.value = true;
    timelineEditError.value = '';
    try {
      const result = await apiClient.undoLyricsTimeline(metadata.songId);
      timelineEditGuard.undoAvailableSongId.value = '';
      timelineNotice.value = '已撤销本次保存，索引更新中。';
      options.onTimelineSaved?.(result.metadata);
    } catch (error) {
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
    options.onEnterEditMode();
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
    () => options.metadata()?.songId,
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
    { immediate: true }
  );

  watch(
    () => options.metadata()?.sourceFingerprint,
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

  return {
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
  };
}
