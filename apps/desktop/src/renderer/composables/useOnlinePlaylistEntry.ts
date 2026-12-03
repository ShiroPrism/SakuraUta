import { computed, ref, shallowRef, type ComputedRef, type Ref } from 'vue';
import { t } from '../i18n/index.js';
import type { ImportCompletion, ImportMode, ImportState, OnlineImportProgress } from './useImport.js';
import { checkOnlinePlaylistInput, findImportedPlaylistRowId } from './onlinePlaylistEntry.js';
import type { NeteaseAuthStatusResponse } from '@shared/types/neteaseAuth.js';
import type { RemotePlaylistSummary } from '@shared/types/remote.js';
import type { NeteaseAccountController } from './useNeteaseAccount.js';

export type NeteaseAccountState =
  | { kind: 'loggedOut' }
  | { kind: 'loggedIn'; profile: NeteaseAuthStatusResponse['profile'] }
  | { kind: 'stale'; detail: string };

interface UseOnlinePlaylistEntryOptions {
  isActive: Ref<boolean>;
  account: NeteaseAccountController;
  refreshPlaylists: () => Promise<void>;
  getPlaylists: () => readonly RemotePlaylistSummary[];
  selectPlaylist: (id: number) => void;
}

export interface ManualImporter {
  importError: Ref<string>;
  isImportRunning: ComputedRef<boolean>;
  onlineProgress: ComputedRef<OnlineImportProgress | null>;
  importMode: Ref<ImportMode>;
  url: Ref<string>;
  previewPlaylist: () => Promise<void>;
  /** 返回是否真的启动（后端 409 / 未预览都会返回 false）。 */
  startImport: () => Promise<boolean>;
  resetImport: () => void;
  resetImportForm: () => void;
  syncStatusNow: () => void;
  /** 与后端对齐一次任务状态（可 await）；锁判据必须用它，而不是本地缓存。 */
  refreshStatusNow: () => Promise<ImportState | null>;
}

const completionMatches = (left: ImportCompletion, right: ImportCompletion | null): boolean =>
  right !== null && left.playlist.platform === right.playlist.platform && left.playlist.id === right.playlist.id;

/**
 * 在线歌单页的入口编排：只保留弹窗与完成后的页面导航状态。
 * 账号、导入、列表三条状态机仍分别归 useNeteaseAccount / useImport / useRemotePlaylists。
 */
export function useOnlinePlaylistEntry(options: UseOnlinePlaylistEntryOptions) {
  /**
   * 两个入口各开各的弹窗（ADR-0046 修订）：
   * - 登录弹窗：账号状态、扫码、刷新、退出与账号歌单；
   * - 导入弹窗：链接 / ID 导入与运行中进度。
   *
   * 二者**互斥**（打开一个即关另一个），不做叠加弹窗 —— 两个模态叠在一起时
   * 遮罩与 z-index 的层级关系会变得不可预测，用户也分不清哪个在前。
   */
  const isLoginDialogOpen = ref(false);
  const isImportDialogOpen = ref(false);
  const isDeleteDialogOpen = ref(false);
  const lastCompleted = ref<ImportCompletion | null>(null);
  const requestHandled = ref(false);
  const requestError = ref('');
  /** 链接导入请求在飞（校验 → 预览 → 启动），用于禁用按钮、防重复提交。 */
  const requestBusy = ref(false);
  const manualImporter = shallowRef<ManualImporter | null>(null);
  const taskDismissed = ref(false);

  const selectedAccountState = computed<NeteaseAccountState>(() => {
    const status = options.account.status.value?.status;
    if (status === 'loggedIn') {
      return { kind: 'loggedIn', profile: options.account.status.value?.profile ?? null };
    }
    if (status === 'stale') {
      return {
        kind: 'stale',
        detail: options.account.status.value?.detail ?? t('playlists.accountChip.staleDetailDefault')
      };
    }
    return { kind: 'loggedOut' };
  });

  const requestStart = async (): Promise<void> => {
    const importer = manualImporter.value;
    if (!importer) {
      requestError.value = t('playlists.validation.notReady');
      return;
    }
    if (requestBusy.value) {
      return;
    }
    const input = checkOnlinePlaylistInput(importer.url.value);
    if (!input.ok) {
      requestError.value = input.message;
      return;
    }
    requestHandled.value = false;
    requestError.value = '';
    taskDismissed.value = false;
    requestBusy.value = true;
    try {
      // ⚠️ 锁判据必须取后端真值：本地 `isRunning` 会因一次失败的轮询而永久停在 running，
      // 于是「取消 / 同步后再次导入」被这条缓存判据永久拒绝（用户报告的锁死）。
      // 这里先 await 一次状态对齐，再决定是否拒绝；`/api/import/start` 的 409 仍是最终权威。
      const backendState = await importer.refreshStatusNow();
      if (backendState === 'running') {
        requestError.value = t('playlists.validation.alreadyRunning');
        return;
      }
      importer.resetImportForm();
      importer.url.value = input.value;
      importer.importMode.value = 'online';
      await importer.previewPlaylist();
      if (importer.importError.value) {
        requestError.value = importer.importError.value;
        return;
      }
      const started = await importer.startImport();
      if (!started) {
        // 后端拒绝（例如并发窗口里刚被别的任务占住）时同样对齐一次，让页面状态自愈。
        requestError.value = importer.importError.value || t('playlists.validation.cannotStart');
        return;
      }
      requestHandled.value = true;
      taskDismissed.value = false;
    } finally {
      requestBusy.value = false;
    }
  };

  const completeImport = async (completion: ImportCompletion): Promise<void> => {
    lastCompleted.value = completion;
    taskDismissed.value = false;
    requestHandled.value = false;
    manualImporter.value?.resetImportForm();
    if (completion.mode !== 'online' || !options.isActive.value) {
      return;
    }
    await options.refreshPlaylists();
    await syncCompletedImportNavigation();
  };

  const syncCompletedImportNavigation = async (): Promise<void> => {
    const completion = lastCompleted.value;
    if (!completion || completion.mode !== 'online') {
      return;
    }
    const rowId = findImportedPlaylistRowId(completion, options.getPlaylists());
    if (rowId !== null) {
      options.selectPlaylist(rowId);
    }
  };

  /** 测试与调试用的幂等判据：同一份完成快照不能触发两次导航。 */
  const hasCompleted = (completion: ImportCompletion): boolean => completionMatches(completion, lastCompleted.value);

  const setManualImporter = (importer: ManualImporter): void => {
    manualImporter.value = importer;
  };

  const resetView = (): void => {
    isLoginDialogOpen.value = false;
    isImportDialogOpen.value = false;
    isDeleteDialogOpen.value = false;
    requestHandled.value = false;
    requestError.value = '';
    requestBusy.value = false;
    taskDismissed.value = false;
  };

  /** 打开登录弹窗（账号状态 chip）：关掉导入弹窗，避免两个模态叠开。 */
  const openLoginDialog = (): void => {
    isImportDialogOpen.value = false;
    isDeleteDialogOpen.value = false;
    isLoginDialogOpen.value = true;
    // 账号歌单已归入登录弹窗：打开时同步刷新状态并显式取一次歌单。
    void options.account.refreshStatus({ loadPlaylists: true });
  };

  /** 关闭登录弹窗：取消二维码轮询，账号状态快照保留。 */
  const closeLoginDialog = (): void => {
    isLoginDialogOpen.value = false;
    options.account.cancelLogin();
  };

  /** 打开导入弹窗（「添加在线歌单」）：关掉登录弹窗；状态快照落后时顺手校验一次。 */
  const openImportDialog = (): void => {
    if (isLoginDialogOpen.value) {
      options.account.cancelLogin();
    }
    isLoginDialogOpen.value = false;
    isDeleteDialogOpen.value = false;
    manualImporter.value?.resetImportForm();
    clearRequestState();
    // 状态快照可能落后于外部变化；打开弹窗一律校验一次。未登录时 loadPlaylists 自身会空转。
    void options.account.refreshStatus({ loadPlaylists: true });
    isImportDialogOpen.value = true;
  };

  /**
   * 关闭导入弹窗：**不取消任务**，也不动账号状态；只清掉本次输入与预览反馈。
   * 关闭后右下任务浮层接管运行中 / 终态的呈现（见 `showTaskStatus`）。
   */
  const closeImportDialog = (): void => {
    isImportDialogOpen.value = false;
    requestHandled.value = false;
    manualImporter.value?.resetImportForm();
  };

  /** 打开删除确认弹窗：关掉登录 / 导入弹窗，取消可能仍在轮询的二维码。 */
  const openDeleteDialog = (): void => {
    if (isLoginDialogOpen.value) {
      options.account.cancelLogin();
    }
    isLoginDialogOpen.value = false;
    isImportDialogOpen.value = false;
    isDeleteDialogOpen.value = true;
  };

  /** 关闭删除确认弹窗：不发请求；处理中由 UI 禁用关闭入口与确认按钮。 */
  const closeDeleteDialog = (): void => {
    isDeleteDialogOpen.value = false;
  };

  /** 未登录时从导入弹窗跳到登录弹窗（关闭导入弹窗 → 打开登录弹窗）。 */
  const switchToLoginDialog = (): void => {
    closeImportDialog();
    openLoginDialog();
  };

  const clearRequestState = (): void => {
    requestHandled.value = false;
    requestError.value = '';
  };

  const dismissTask = (): void => {
    taskDismissed.value = true;
  };

  /** 账号面板发起导入 / 同步时调用：重新亮起页面状态条并立即同步任务状态。 */
  const markTaskStarted = (): void => {
    taskDismissed.value = false;
    manualImporter.value?.syncStatusNow();
  };

  const showTaskStatus = computed(() => !taskDismissed.value);

  /**
   * 任务浮层只在**所有弹窗都关闭**时出现。
   * 弹窗内已有自己的进度区；浮层固定在右下（`z-20`），而弹窗遮罩是 `z-50`，
   * 两者同时出现会让进度条压在遮罩边缘上，看起来像"卡住的浮层"。
   */
  const isAnyDialogOpen = computed(
    () => isLoginDialogOpen.value || isImportDialogOpen.value || isDeleteDialogOpen.value
  );

  /** 浮层可见性：用户已关闭浮层、或任一弹窗打开时都不显示。 */
  const isTaskToastVisible = computed(() => showTaskStatus.value && !isAnyDialogOpen.value);

  /** 弹窗内进度：只要任务在跑就显示，**不受浮层可见性影响**。 */
  const dialogProgress = computed(() => manualImporter.value?.onlineProgress.value ?? null);

  /** 右下浮层进度：弹窗关闭后才接管。 */
  const statusForView = computed(() => {
    if (!isTaskToastVisible.value) {
      return null;
    }
    return manualImporter.value?.onlineProgress.value ?? null;
  });

  const importErrorForView = computed(() => {
    if (!isTaskToastVisible.value) {
      return '';
    }
    return manualImporter.value?.importError.value ?? '';
  });

  return {
    isLoginDialogOpen,
    isImportDialogOpen,
    isDeleteDialogOpen,
    isAnyDialogOpen,
    selectedAccountState,
    lastCompleted,
    requestHandled,
    requestError,
    requestBusy,
    requestStart,
    resetView,
    openLoginDialog,
    closeLoginDialog,
    openImportDialog,
    closeImportDialog,
    openDeleteDialog,
    closeDeleteDialog,
    switchToLoginDialog,
    clearRequestState,
    dismissTask,
    markTaskStarted,
    showTaskStatus,
    dialogProgress,
    statusForView,
    importErrorForView,
    completeImport,
    syncCompletedImportNavigation,
    hasCompleted,
    setManualImporter
  };
}
