import { computed, ref } from 'vue';
import { t } from '../i18n/index.js';

export interface TimelineDraftActions {
  /** 保存草稿；true = 已保存并可继续，false = 保存失败、停留在当前面板。 */
  save: () => Promise<boolean>;
  /** 放弃草稿。 */
  discard: () => void;
}

export type LeaveGuardReason =
  'manual-song-switch' | 'auto-song-switch' | 'tab-switch' | 'panel-close' | 'window-close';

export type LeaveGuardKind = 'timeline-draft' | 'temporary-offset';

const draftActions = ref<TimelineDraftActions | null>(null);
const temporaryOffsetActions = ref<TimelineDraftActions | null>(null);
const promptKind = ref<LeaveGuardKind>('timeline-draft');
const promptOpen = ref(false);
const isSaving = ref(false);
const saveError = ref('');
/** 当前播放歌曲最近一次成功保存的 songId；切歌时由组合根清空。 */
const undoAvailableSongId = ref('');
let resolvePrompt: ((value: boolean) => void) | null = null;

function settlePrompt(value: boolean): void {
  const resolve = resolvePrompt;
  resolvePrompt = null;
  promptOpen.value = false;
  resolve?.(value);
}

function getActivePromptActions(): TimelineDraftActions | null {
  return promptKind.value === 'temporary-offset' ? temporaryOffsetActions.value : draftActions.value;
}

function clearActivePromptActions(): void {
  if (promptKind.value === 'temporary-offset') {
    temporaryOffsetActions.value = null;
  } else {
    draftActions.value = null;
  }
}

/**
 * 歌词时间轴编辑与临时时间偏移的全局离场守卫。
 *
 * - 元数据时间轴草稿：任何离场原因（切歌 / 切页签 / 关面板 / 关窗口）均拦截提示。
 * - 临时时间偏移：仅对可编辑本地曲目注册，且仅在手动切歌与关闭窗口前提示；
 *   自然播完自动切歌静默放弃，切页签与收起面板保持生效不弹窗（ADR-0087）。
 */
export function useTimelineEditGuard() {
  const isDirty = computed(() => draftActions.value !== null || temporaryOffsetActions.value !== null);

  const setDraft = (actions: TimelineDraftActions | null): void => {
    draftActions.value = actions;
    if (!actions && promptOpen.value && promptKind.value === 'timeline-draft') {
      saveError.value = '';
      settlePrompt(false);
    } else if (!actions) {
      saveError.value = '';
    }
  };

  const setTemporaryOffsetGuard = (actions: TimelineDraftActions | null): void => {
    temporaryOffsetActions.value = actions;
    if (!actions && promptOpen.value && promptKind.value === 'temporary-offset') {
      saveError.value = '';
      settlePrompt(false);
    } else if (!actions && promptKind.value === 'temporary-offset') {
      saveError.value = '';
    }
  };

  const confirmLeave = (reason: LeaveGuardReason = 'manual-song-switch'): Promise<boolean> => {
    if (draftActions.value) {
      promptKind.value = 'timeline-draft';
      promptOpen.value = true;
      saveError.value = '';
      return new Promise<boolean>((resolve) => {
        resolvePrompt = resolve;
      });
    }

    if (temporaryOffsetActions.value) {
      if (reason === 'tab-switch' || reason === 'panel-close') {
        return Promise.resolve(true);
      }
      if (reason === 'auto-song-switch') {
        const actions = temporaryOffsetActions.value;
        temporaryOffsetActions.value = null;
        actions.discard();
        return Promise.resolve(true);
      }
      promptKind.value = 'temporary-offset';
      promptOpen.value = true;
      saveError.value = '';
      return new Promise<boolean>((resolve) => {
        resolvePrompt = resolve;
      });
    }

    return Promise.resolve(true);
  };

  const cancel = (): void => {
    settlePrompt(false);
  };

  const discard = (): void => {
    const actions = getActivePromptActions();
    clearActivePromptActions();
    actions?.discard();
    settlePrompt(true);
  };

  const saveAndContinue = async (): Promise<void> => {
    const actions = getActivePromptActions();
    if (!actions) {
      settlePrompt(true);
      return;
    }
    isSaving.value = true;
    saveError.value = '';
    try {
      const saved = await actions.save();
      if (saved) {
        clearActivePromptActions();
        settlePrompt(true);
      }
    } catch (error) {
      saveError.value = error instanceof Error ? error.message : t('lyrics.errors.saveFailed');
    } finally {
      isSaving.value = false;
    }
  };

  return {
    isDirty,
    promptKind,
    promptOpen,
    isSaving,
    saveError,
    undoAvailableSongId,
    setDraft,
    setTemporaryOffsetGuard,
    confirmLeave,
    cancel,
    discard,
    saveAndContinue
  };
}
