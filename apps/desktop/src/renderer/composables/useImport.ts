import { computed, ref, watch, type Ref } from 'vue';
import { apiErrorMessage, apiGet, apiPost } from '../utils/apiClient.js';

// ── 外部歌单导入（renderer 侧）────────────────────────────────────────────────
//
// 契约来自任务 design.md §2/§7：4 条 HTTP 端点（preview / start / status / cancel），
// 响应形状以 §2 的 `ImportProgress` 为准（字段名逐字一致，前端不得改名）。
// 本模块只做「状态 + 取数 + 轮询」：不含任何平台域名、不直接 fetch、不经 IPC ——
// 业务传输一律走 `utils/apiClient`。

export type ImportPlatformId = 'netease' | 'tencent' | 'kuwo' | 'kugou';
export type ImportTrackOutcome = 'imported' | 'skipped' | 'failed';
export type ImportState = 'idle' | 'running' | 'done' | 'cancelled' | 'failed';
/** 导入模式（ADR-0042）：online = 仅保存在线；landing = 下载全部到本地。 */
export type ImportMode = 'online' | 'landing';

/**
 * 平台展示名。镜像 `@okashi/music-import` 的 `PLATFORM_LABELS`（该包不在 renderer 运行时依赖面，
 * 且导入它会把 `@meting/core` 拖进渲染进程）—— 这里只作展示映射，不含任何平台域名。
 */
export const PLATFORM_LABELS: Record<ImportPlatformId, string> = {
  netease: '网易云',
  tencent: 'QQ音乐',
  kuwo: '酷我',
  kugou: '酷狗'
};

/** 预览 / 结果里的单曲（对应 design.md §2 的 `RemoteTrack` 展示子集）。 */
export interface ImportTrack {
  platform: ImportPlatformId;
  id: string;
  title: string;
  artists: string[];
  album?: string;
  /** 平台侧可取源标记（置灰不算错误）。 */
  playable: boolean;
  unplayableReason?: 'vip' | 'copyright' | 'paid' | 'unknown';
}

/** `POST /api/import/preview` 的成功响应。 */
export interface ImportPreview {
  platform: ImportPlatformId;
  id: string;
  name: string;
  trackCount: number;
  unplayableCount: number;
  tracks: ImportTrack[];
}

export interface ImportTrackResult {
  track: ImportTrack;
  outcome: ImportTrackOutcome;
  /** 换源命中平台（未换源不填）。 */
  resolvedFrom?: ImportPlatformId;
  /** failed 的显式原因（用户可读）。 */
  reason?: string;
  /** imported 的音频最终路径。 */
  targetPath?: string;
}

/** `GET /api/import/status` 的响应（= design.md §2 的 `ImportProgress`，逐字一致）。 */
export interface ImportProgress {
  state: ImportState;
  playlist?: { platform: ImportPlatformId; id: string; name: string; trackCount: number };
  total: number;
  completed: number;
  succeeded: number;
  skipped: number;
  failed: number;
  currentTitle?: string;
  /** 已完成曲目（含失败原因），按完成序。 */
  results: ImportTrackResult[];
  startedAt: number;
  finishedAt: number;
  /** 任务级错误（如歌单拉取失败）。 */
  error?: string;
}

/** 取源失败的成因分类（镜像 `@okashi/music-import` 的 `SourceFailureReason`，ADR-0043 决策 5）。 */
export type SourceFailureReason = 'platform_marked' | 'no_match' | 'no_url';

/** 取源失败归类（ADR-0043）。 */
export interface SourceFailure {
  reason: SourceFailureReason;
  detail: string;
}

/** 在线导入的逐曲结果（镜像 `@okashi/music-import` 的 `OnlineTrackResult` 展示子集）。 */
export interface OnlineTrackResult {
  track: ImportTrack;
  /** 取源命中（换源后 `resolvedFrom` 与原平台不同）；失败时为 undefined。 */
  source?: {
    resolvedFrom: ImportPlatformId;
    sourceId: string;
    lyricId: string;
    /** 实际取源的解析通道（ADR-0043）；`gdstudio` = 平台只给试听片段时走的第三方通道。 */
    channel: 'platform' | 'gdstudio';
  };
  /** 取源失败的归类（仅 `source` 缺失时填）。 */
  sourceFailure?: SourceFailure;
  lyricState: 'ok' | 'missing' | 'untimed';
  /** 降级 / 失败的显式原因（取源失败、歌词无时间轴……）。 */
  reason?: string;
}

/** 在线导入进度（镜像 `@okashi/music-import` 的 `OnlineImportProgress`）。 */
export interface OnlineImportProgress {
  state: ImportState;
  playlist?: { platform: ImportPlatformId; id: string; name: string; trackCount: number };
  total: number;
  completed: number;
  lyricOk: number;
  lyricMissing: number;
  sourceFailed: number;
  /** 取源失败按成因分类计数（ADR-0043 决策 5）；三项之和恒等于 `sourceFailed`。 */
  sourceFailedByReason: Record<SourceFailureReason, number>;
  currentTitle?: string;
  results: OnlineTrackResult[];
  startedAt: number;
  finishedAt: number;
  error?: string;
}

/** `/api/import/status` 的响应：按模式区分的联合（与 main 侧 `ImportStatusResponse` 同形）。 */
export type ImportStatusResponse =
  { mode: 'landing'; progress: ImportProgress } | { mode: 'online'; progress: OnlineImportProgress };

interface UseImportOptions {
  /**
   * 当前是否停留在导入视图。离开视图时停掉轮询（进度状态保留，不清数据）；
   * 回到视图且任务仍在运行时自动续上轮询 —— 轮询只服务「看得到的运行中任务」。
   */
  isActive: Ref<boolean>;
}

/** 运行中轮询间隔（design.md §7）。 */
const POLL_INTERVAL_MS = 800;

export function useImport(options: UseImportOptions) {
  const url = ref('');
  /** 导入模式（ADR-0042）：默认「仅保存在线」—— 不下载音频、歌词直接进搜索，是最轻的入口。 */
  const mode = ref<ImportMode>('online');
  const preview = ref<ImportPreview | null>(null);
  const status = ref<ImportStatusResponse | null>(null);
  const isLoadingPreview = ref(false);
  const isStarting = ref(false);
  const error = ref('');

  // 轮询：单条 setTimeout 链 + 世代号（token）。stop 时自增 token，正在飞的那一拍醒来即弃权；
  // timer 句柄同步清掉，避免停后仍有挂起的下一拍。
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let pollToken = 0;

  const stopPolling = (): void => {
    pollToken += 1;
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  };

  const state = computed<ImportState>(() => status.value?.progress.state ?? 'idle');
  const isRunning = computed(() => state.value === 'running');
  /** 是否已产生过一次任务状态（running/终态都算）：终态后不再暴露「开始导入」CTA。 */
  const hasStarted = computed(() => status.value !== null);
  /** 当前任务是否在线模式（终态后按最后一次运行的模式展示）。 */
  const statusMode = computed<ImportMode>(() => status.value?.mode ?? mode.value);
  const landingProgress = computed(() => (status.value?.mode === 'landing' ? status.value.progress : null));
  const onlineProgress = computed(() => (status.value?.mode === 'online' ? status.value.progress : null));

  const canPreview = computed(() => !isLoadingPreview.value && url.value.trim().length > 0 && !isRunning.value);
  const canStart = computed(() => preview.value !== null && !isRunning.value && !isStarting.value && !hasStarted.value);

  const readStatus = async (): Promise<void> => {
    const token = pollToken;
    try {
      const payload = await apiGet<ImportStatusResponse>('/api/import/status', '导入进度');
      if (token !== pollToken) {
        return;
      }
      status.value = payload;
      // 终态一律停：done / cancelled / failed 都不再排下一拍。
      pollTimer = payload.progress.state === 'running' ? setTimeout(() => void readStatus(), POLL_INTERVAL_MS) : null;
    } catch (err) {
      if (token !== pollToken) {
        return;
      }
      error.value = apiErrorMessage(err, '获取导入进度失败');
      pollTimer = null;
    }
  };

  const startPolling = (): void => {
    stopPolling();
    void readStatus();
  };

  /**
   * 立即同步一次任务状态并进入轮询（账号面板发起导入 / 同步后由父级调用）。
   * 与内部 `startPolling` 同一实现 —— 不新增第二条轮询链。
   */
  const syncStatusNow = (): void => {
    startPolling();
  };

  // 离开视图停轮询；回到视图且仍在跑时续上（终态不续）。
  watch(options.isActive, (active) => {
    if (active) {
      if (status.value?.progress.state === 'running') {
        startPolling();
      }
      return;
    }
    stopPolling();
  });

  /** 预览歌单：POST /api/import/preview {url}。成功后清掉上一次的进度与错误。 */
  const previewPlaylist = async (): Promise<void> => {
    const value = url.value.trim();
    if (!value || isLoadingPreview.value || isRunning.value) {
      return;
    }
    stopPolling();
    isLoadingPreview.value = true;
    error.value = '';
    preview.value = null;
    status.value = null;
    try {
      preview.value = await apiPost<ImportPreview>('/api/import/preview', '歌单预览', { url: value });
    } catch (err) {
      preview.value = null;
      error.value = apiErrorMessage(err, '歌单拉取失败');
    } finally {
      isLoadingPreview.value = false;
    }
  };

  /** 开始导入：POST /api/import/start {mode}。启动后立即拉一次状态并进入 800ms 轮询。 */
  const start = async (): Promise<void> => {
    if (!canStart.value) {
      return;
    }
    isStarting.value = true;
    error.value = '';
    try {
      await apiPost<{ started: boolean; mode: ImportMode }>('/api/import/start', '开始导入', {
        mode: mode.value
      });
      startPolling();
    } catch (err) {
      error.value = apiErrorMessage(err, '无法开始导入');
    } finally {
      isStarting.value = false;
    }
  };

  /**
   * 取消导入：POST /api/import/cancel。随后重起轮询（单条链，不叠加）立即补取一次，
   * 让终态尽早落屏；若取消尚未生效（仍 running），链会自行继续到终态。
   */
  const cancel = async (): Promise<void> => {
    try {
      await apiPost<{ cancelled: boolean }>('/api/import/cancel', '取消导入');
    } catch (err) {
      error.value = apiErrorMessage(err, '取消导入失败');
    }
    startPolling();
  };

  /** 开始新的一次导入：清空全部状态，回到输入态。 */
  const reset = (): void => {
    stopPolling();
    url.value = '';
    preview.value = null;
    status.value = null;
    error.value = '';
    isLoadingPreview.value = false;
    isStarting.value = false;
  };

  return {
    url,
    mode,
    preview,
    status,
    error,
    isLoadingPreview,
    isStarting,
    state,
    statusMode,
    landingProgress,
    onlineProgress,
    isRunning,
    hasStarted,
    canPreview,
    canStart,

    previewPlaylist,
    start,
    cancel,
    reset,
    syncStatusNow
  };
}
