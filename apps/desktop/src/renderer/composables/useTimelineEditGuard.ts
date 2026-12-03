import { computed, ref } from 'vue';
import { t } from '../i18n/index.js';

export interface TimelineDraftActions {
  /** 保存草稿；true = 已保存并可继续，false = 保存失败、停留在当前面板。 */
  save: () => Promise<boolean>;
  /** 放弃草稿。 */
  discard: () => void;
}

const draftActions = ref<TimelineDraftActions | null>(null);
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

/**
 * 歌词时间轴编辑的全局离场守卫。
 *
 * 面板在草稿非空时注册 save/discard；播放切歌、右栏页签切换、关闭面板/窗口前调用
 * `confirmLeave()`。这是 UI 状态守卫，不参与播放上下文的数据建模。
 */
export function useTimelineEditGuard() {
  const isDirty = computed(() => draftActions.value !== null);

  const setDraft = (actions: TimelineDraftActions | null): void => {
    draftActions.value = actions;
    if (!actions) {
      saveError.value = '';
      if (promptOpen.value) {
        settlePrompt(false);
      }
    }
  };

  const confirmLeave = (): Promise<boolean> => {
    if (!draftActions.value) {
      return Promise.resolve(true);
    }
    promptOpen.value = true;
    saveError.value = '';
    return new Promise<boolean>((resolve) => {
      resolvePrompt = resolve;
    });
  };

  const cancel = (): void => {
    settlePrompt(false);
  };

  const discard = (): void => {
    draftActions.value?.discard();
    draftActions.value = null;
    settlePrompt(true);
  };

  const saveAndContinue = async (): Promise<void> => {
    const actions = draftActions.value;
    if (!actions) {
      settlePrompt(true);
      return;
    }
    isSaving.value = true;
    saveError.value = '';
    try {
      const saved = await actions.save();
      if (saved) {
        draftActions.value = null;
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
    promptOpen,
    isSaving,
    saveError,
    undoAvailableSongId,
    setDraft,
    confirmLeave,
    cancel,
    discard,
    saveAndContinue
  };
}
