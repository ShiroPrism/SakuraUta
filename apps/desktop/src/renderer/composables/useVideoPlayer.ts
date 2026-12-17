import { computed, nextTick, ref, shallowRef, watch, type Ref } from 'vue';

import { t } from '../i18n/index.js';
import { getSongVideoUrl } from '../utils/mediaUrl.js';
import { FALLBACK_LINE_DURATION_SEC } from '../utils/lyricLines.js';
import { apiClient } from '../utils/apiClient.js';

/**
 * 与音频侧 `currentPlayingHit` 同形的**最小命中身份**（ADR-0023/0026）：
 * 队列游标与底栏的「当前播放的命中」只需要 `songId + time`，
 * 上层（C3）用一个 computed 把音频与视频两份身份合并成同一套概念，不必区分媒体类型。
 */
export interface VideoHitIdentity {
  songId: string;
  time: number;
}

interface UseVideoPlayerOptions {
  /**
   * 让**另外两路**静默（主 `<audio>`、影子播放），并清掉音频侧「当前播放的命中」。
   *
   * 与 `useAudioPlayer.stopOtherPlayback` 同一契约：播放器只管"我要开始播了"，
   * 谁需要被静默由组合根（App.vue）接线（ADR-0026：三路互斥）。
   *
   * **只给全局起播用**。局部试听走 `silenceOtherPlayback`：试听不接管「当前媒体」，
   * 清掉音频身份会让底栏在试听期间丢掉正在播的那首歌。
   */
  stopOtherPlayback: () => void;
  /**
   * 局部试听前的静默：暂停主 `<audio>` 与影子播放，但**保留它们的身份**。
   *
   * 与 `stopOtherPlayback` 的唯一差别就是"不清音频侧 `currentPlayingHit`"——
   * 命中行试听是搜索上下文里的旁听，底栏仍应显示原来的全局媒体（暂停在原位）。
   */
  silenceOtherPlayback: () => void;
  /** 按 songId 拼视频源（唯一拼接点是 `utils/mediaUrl.ts`）。 */
  resolveVideoUrl: (songId: string) => string;
  /**
   * 输出设置（音量 / 播放倍速）的**唯一来源**：与 `useAudioPlayer.volume` /
   * `useAudioPlayer.playbackRate` 同一份 ref（ADR-0031）。
   *
   * 视频**不自持**一份：底栏只有一套音量/倍速控件，它作用于「当前媒体」，而 `<video>`
   * 只是被同一份值扇出的**第三个媒体实例**（前两个是主 `<audio>` 与影子播放）。
   * 与 `useShadowReading` 的 `volume` 选项同形、同样必填 —— 由组合根接线（ADR-0022）。
   * 必填是刻意的：漏接会在编译期暴露，而这次 bug 的成因正是"少接了一路"。
   */
  volume: Ref<number>;
  playbackRate: Ref<number>;
}

/** `useVideoPlayer` 的对外契约（C3 消费）。 */
export interface UseVideoPlayer {
  // ── 全局播放（底栏 / 队列 / 全屏面板的「当前媒体」）──────────────────────────
  currentVideoHit: Readonly<Ref<VideoHitIdentity | null>>;
  currentVideoSongId: Readonly<Ref<string | null>>;
  isVideoPlaying: Ref<boolean>;
  videoCurrentTime: Ref<number>;
  videoDuration: Ref<number>;
  videoError: Ref<string | null>;
  videoDecodeFailed: Ref<boolean>;

  // ── 局部试听（搜索命中行；**不是**当前媒体）─────────────────────────────────
  isPreviewing: Readonly<Ref<boolean>>;
  previewSongId: Readonly<Ref<string | null>>;
  previewCurrentTime: Readonly<Ref<number>>;
  previewIsPlaying: Readonly<Ref<boolean>>;
  /** 当前试听请求的 key（含加载中）；用于对话框等外部入口判断自己的试听是否仍生效。 */
  previewActiveKey: Readonly<Ref<string>>;

  // ── 画面宿主（全应用唯一的 `<video>` 的搬运面）──────────────────────────────
  /**
   * 注册一个舞台插槽。同一时刻只有一个插槽持有 `<video>`（优先级高者胜；同优先级先注册者胜）。
   * 返回注销函数：注销后元素自动搬到下一个插槽，没有插槽时回到 Dock（继续播放，不中断）。
   */
  registerVideoStage: (element: HTMLElement, priority: number) => () => void;
  /** 某个视频条目已知的宽高比（`loadedmetadata` 写入）；未知返回 null（舞台按 16:9 兜底）。 */
  videoAspectRatioFor: (songId: string) => number | null;

  // ── 动作 ──────────────────────────────────────────────────────────────────
  /**
   * 从这句起**连续播到片尾**（入队播放 / 队列行 / 上一条·下一条 / 卡片 ▶ 都走它）。
   * 会解除可能存在的句尾边界，并结束正在进行的局部试听。
   */
  playVideoLine: (songId: string, time: number) => Promise<void>;
  /**
   * 只播这一句（**搜索命中行的单句试听**，ADR-0032）：到 `end` 秒自动暂停。
   *
   * - `end` = 该句结束时间（秒），来自字幕自带结束时间（`getDisplayLineEndTime` 的三级口径）；
   *   为 `null` 时退到 `start + FALLBACK_LINE_DURATION_SEC`；
   * - `key` = `buildLinePlaybackKey(songId, start)`：**同一个 key 再点 = 停止**（与音频试听同口径）；
   * - 试听不写 `currentVideoHit`：底栏保持原来的全局媒体（若原来是视频则挂起在原位）。
   */
  previewVideoLine: (songId: string, start: number, end: number | null, key: string) => Promise<void>;
  /** 结束局部试听：停住并恢复被挂起的全局视频（保持暂停在原位，不自动续播）。 */
  endPreview: () => Promise<void>;
  /** 启动恢复上次暂停的视频状态（ADR-0088）：只还原身份、进度与已知时长，不主动拉流。 */
  restorePausedVideo: (state: { songId: string; hitTime: number; currentTime: number; duration: number }) => void;
  toggleVideo: () => void;
  seekVideo: (time: number) => void;
  /** 试听内的定位（搜索页字幕行点击）；不触碰全局视频。 */
  seekPreview: (time: number) => void;
  pauseVideo: () => void;
  /** 恢复被 `pauseVideo` 暂停的播放（不打断别路、保留句尾边界，ADR-0034）。 */
  resumeVideo: () => void;
  stopVideo: () => void;

  // 组合根注入（与 useAudioPlayer / useShadowReading 同形）
  options: UseVideoPlayerOptions;
}

/**
 * 内置视频播放器（**模块级单例**，ADR-0022「状态下沉为 composable、不引入 Pinia」）。
 *
 * 三条不变量（ADR-0061）：
 * 1. **全应用只有一个 `<video>`**：由本模块创建并常驻，宿主（搜索页右栏 / 全屏面板右栏）
 *    只注册舞台插槽。换宿主 = `appendChild` 搬运同一元素 —— 不重建、不清源、不清 currentTime，
 *    所以开关面板不再黑屏重载、也不会丢掉当前命中时间轴。
 * 2. **状态分两份**：全局播放（`currentVideoHit` / `isVideoPlaying` / `videoCurrentTime`）与
 *    局部试听（`previewSongId` / `previewIsPlaying` / `previewCurrentTime`）。搜索命中行的
 *    试听只写后者，底栏的「当前媒体」不变；试听开始时全局视频被**挂起**（暂停并保留位置），
 *    试听结束后恢复源与位置但**不自动续播**。
 * 3. **句尾边界**只属于试听请求（ADR-0032）：随试听请求武装、随任何非试听的起播/定位解除，
 *    从不寄存在元素或组件上。
 *
 * 纪律与 `useAudioPlayer.playResult` **逐条对齐**（本任务 design §2.5）：
 * 互斥在第一个 `await` 之前、乐观落点、世代号、`nextTick`、AbortError 静默、
 * `loadedmetadata` 回写时长；`videoDecodeFailed` 只认真实 `error` 事件，
 * **不用** `canPlayType`（ADR-0028 第 1 条）。
 */

// ── 模块级状态 ────────────────────────────────────────────────────────────────
// 用 shallowRef 存命中身份：它是"当前媒体"的完整身份，写入口只有乐观落点与回滚。
const currentVideoHit = shallowRef<VideoHitIdentity | null>(null);
const currentVideoSongId = computed(() => currentVideoHit.value?.songId ?? null);
const isVideoPlaying = ref(false);
const videoCurrentTime = ref(0);
const videoDuration = ref(0);
const videoError = ref<string | null>(null);
const videoDecodeFailed = ref(false);

/** 局部试听会话（`previewSongId === null` = 没有会话）。 */
const previewSongId = ref<string | null>(null);
const previewCurrentTime = ref(0);
const previewIsPlaying = ref(false);
const isPreviewing = computed(() => previewSongId.value !== null);

/** 各视频条目已知的宽高比（`videoWidth / videoHeight`），供舞台算真实比例盒子。 */
const videoAspectRatios = ref<Record<string, number>>({});

/**
 * 播放请求世代号（不必是 ref：不被模板消费）。
 *
 * 与 `useAudioPlayer.playGeneration` 同形：起播有两个挂起点（等元数据就绪、等 `play()` 起播），
 * 期间用户完全可能又点另一条命中。没有世代号会把旧位置写回、并把新请求造成的 `AbortError`
 * 当失败弹给用户（ADR-0026 记录的两种失效形态）。
 */
let videoPlayGeneration = 0;

/**
 * 已武装的**句尾边界**（秒）与它所属的试听行键（ADR-0032）；`null` / `''` = 无边界。
 *
 * 边界属于**试听请求**，不属于媒体元素：`previewVideoLine` 武装它，其余任何"起播/定位"
 * （`playVideoLine` / `seekVideo` / `seekPreview` / 停流 / 试听结束）都解除它。
 * 暂停与恢复**不动**它 —— 与音频影子同口径（"end-of-line stop stays effective after resume"）。
 */
let lineEndSec: number | null = null;
const previewActiveKey = ref('');

/**
 * 被局部试听挂起的全局视频快照。试听不写 `currentVideoHit` / `videoCurrentTime`，
 * 只把"恢复时要回到哪里"记在这里。
 */
interface SuspendedGlobalVideo {
  hit: VideoHitIdentity;
  time: number;
  duration: number;
}
let suspendedGlobal: SuspendedGlobalVideo | null = null;

/**
 * 当前赋给元素的源。**不能**用 `el.src` 比对：读回的是浏览器归一化后的绝对地址，
 * 与 `encodeURIComponent` 过的 URL 可能不等（与 `useAudioPlayer.activeAudioUrl` 同理由）。
 */
let activeVideoUrl = '';
/** 当前**真正载入元素**的源所属 songId（时长回写与宽高比按它归属，而不是"当前媒体"）。 */
let activeVideoSongId = '';

// ── 单元素 + 舞台插槽 ─────────────────────────────────────────────────────────
/**
 * 全应用唯一的 `<video>`。宿主不再各渲染一份 —— 那是"开关面板就黑屏重载"的根因：
 * 旧元素被销毁、新元素从零跑载入算法，`currentTime` 与解码缓冲一起丢。
 */
let videoElement: HTMLVideoElement | null = null;
/** 无舞台时的停靠位：离屏但**保持连接**，播放不受隐藏影响（不用 display:none）。 */
let dockElement: HTMLDivElement | null = null;

interface VideoStageEntry {
  element: HTMLElement;
  priority: number;
}

const stageEntries: VideoStageEntry[] = [];

const createDockElement = (): HTMLDivElement => {
  const dock = document.createElement('div');
  dock.setAttribute('data-okashi-video-dock', '');
  // 离屏而不是 display:none：后者会让部分渲染路径降级，且"常驻继续播"是本设计的明文要求。
  dock.style.cssText =
    'position:fixed;left:-10000px;top:0;width:2px;height:2px;overflow:hidden;pointer-events:none;opacity:0;';
  document.body.appendChild(dock);
  return dock;
};

const getDockElement = (): HTMLDivElement => {
  if (dockElement && dockElement.isConnected) {
    return dockElement;
  }
  // HMR 可能重新求值本模块：复用页面上已有的停靠位，避免留下第二个播放元素。
  const existing = document.querySelector<HTMLDivElement>('[data-okashi-video-dock]');
  dockElement = existing ?? createDockElement();
  return dockElement;
};

const getVideoElement = (): HTMLVideoElement => {
  if (videoElement) {
    return videoElement;
  }
  // HMR 会重新求值本模块：页面上可能还挂着上一实例的元素（在舞台或停靠位里），
  // 接管它而不是再造第二个解码实例。
  const existing = document.querySelector<HTMLVideoElement>('video[data-testid="video-element"]');
  if (existing) {
    addElementListeners(existing);
    videoElement = existing;
    return existing;
  }
  const element = document.createElement('video');
  element.setAttribute('playsinline', '');
  element.setAttribute('data-testid', 'video-element');
  element.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain;background:transparent;';
  addElementListeners(element);
  videoElement = element;
  getDockElement().appendChild(element);
  return element;
};

/** 选中优先级最高**且仍在文档里**的插槽；都不可用时回 Dock。 */
const syncVideoHost = (): void => {
  let best: VideoStageEntry | null = null;
  for (const entry of stageEntries) {
    if (!entry.element.isConnected) {
      continue;
    }
    if (!best || entry.priority > best.priority) {
      best = entry;
    }
  }
  const element = getVideoElement();
  const host = best?.element ?? getDockElement();
  if (element.parentElement !== host) {
    // appendChild 搬运正在播放的媒体是安全的：不重置 readyState / currentTime，
    // 也不触发 pause（已实测）。
    host.appendChild(element);
  }
};

const registerVideoStage = (element: HTMLElement, priority: number): (() => void) => {
  const entry: VideoStageEntry = { element, priority };
  stageEntries.push(entry);
  syncVideoHost();

  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    const index = stageEntries.indexOf(entry);
    if (index >= 0) {
      stageEntries.splice(index, 1);
    }
    syncVideoHost();
  };
};

const normalizeTime = (time: number): number => (Number.isFinite(time) && time > 0 ? time : 0);

const videoAspectRatioFor = (songId: string): number | null => videoAspectRatios.value[songId] ?? null;

/**
 * 未被装配时的输出设置兜底：`1 / 1` 不是"某个策略值"，而是媒体元素的**自身默认**——
 * 兜底的作用是"别去改元素"，而不是替组合根决定音量（同 `stopOtherPlayback: () => {}` 的语气）。
 */
const unwiredVolume = ref(1);
const unwiredPlaybackRate = ref(1);

/** 组合根注入（唯一装配点，ADR-0022）。未被装配时的兜底：不自造互斥、URL 走唯一拼接点。 */
const defaultOptions: UseVideoPlayerOptions = {
  stopOtherPlayback: () => {},
  silenceOtherPlayback: () => {},
  resolveVideoUrl: getSongVideoUrl,
  volume: unwiredVolume,
  playbackRate: unwiredPlaybackRate
};
let playbackOptions: UseVideoPlayerOptions | null = null;

/**
 * 把当前输出设置（音量 / 倍速）落到视频元素上（ADR-0031）。
 *
 * 两个调用点，各挡一类失效：
 * ① 输出设置的 watcher —— 用户拖音量/切倍速时实时响应；
 * ② `handleElementLoadedMetadata` —— 一次载入算法跑完后重新断言（与音频侧同形）。
 *
 * 元素已常驻，不再需要 attach 回填 —— 这正是单元素设计顺带消掉的一处失效面。
 */
const applyOutputSettings = (element: HTMLVideoElement): void => {
  const options = playbackOptions ?? defaultOptions;
  const volumeValue = options.volume.value;
  const rateValue = options.playbackRate.value;

  // 音量越界会抛 IndexSizeError，[0, 1] 是规范的硬约束，必须钳制。
  if (Number.isFinite(volumeValue)) {
    element.volume = Math.min(1, Math.max(0, volumeValue));
  }
  // 倍速 ≤ 0 会抛 NotSupportedError，NaN 会被引擎忽略。底栏的 0.5–2.0 是**控件**的范围
  // （由 `useAudioPlayer` 的写入侧钳制），不在元素层重复实现 —— 这里只挡规范不允许的值。
  if (Number.isFinite(rateValue) && rateValue > 0) {
    element.playbackRate = rateValue;
  }
};

const MEDIA_ERROR_ABORTED = 1;

const mediaErrorLabel = (code: number): string => {
  switch (code) {
    case 1:
      return t('player.playback.mediaErrorAborted');
    case 2:
      return t('player.playback.mediaErrorNetwork');
    case 3:
      return t('player.playback.mediaErrorDecode');
    case 4:
      return t('player.playback.mediaErrorUnsupported');
    default:
      return t('tts.unknownError');
  }
};

const isAbortError = (error: unknown): boolean =>
  (error as { name?: string } | null | undefined)?.name === 'AbortError';

const describeMediaError = (mediaError: MediaError | null): string => {
  const label = mediaError ? mediaErrorLabel(mediaError.code) : t('tts.unknownError');
  const detail = mediaError?.message ? `：${mediaError.message}` : '';
  return t('player.playback.unplayableSummary', { label, detail });
};

/**
 * 时长回写（ADR-004 的既有约定，与 `useAudioPlayer.handleLoadedMetadata` 同形）：
 * 让底栏进度条与列表排序不必再解一遍媒体文件。视频与音频共用同一端点。
 *
 * ⚠️ 按 `activeVideoSongId`（元素真正载入的那份源）归属，而不是 `currentVideoHit` ——
 * 局部试听期间两者不同，按"当前媒体"写会把试听视频的时长写到全局视频头上。
 */
const writeDurationBack = (songId: string, durationSec: number): void => {
  if (!songId || !(durationSec > 0)) {
    return;
  }

  apiClient.updateSongDuration(songId, durationSec).catch(() => {
    // Fire-and-forget — best-effort cache write.
  });
};

/**
 * 解除句尾边界（连同试听行键）。**所有"非试听"的起播与定位都必须调它**，
 * 否则会留下一个陈旧边界：表现为"下次随便播点什么，播到一半自己停住"。
 */
const clearLineBoundary = (): void => {
  lineEndSec = null;
  previewActiveKey.value = '';
};

/** 武装 / 覆盖句尾边界（`null` = 本次请求不带边界 → 等价于解除）。 */
const applyLineBoundary = (boundary: { endSec: number; key: string } | null): void => {
  lineEndSec = boundary ? boundary.endSec : null;
  previewActiveKey.value = boundary ? boundary.key : '';
};

/** 清掉试听会话状态（不碰元素、不恢复全局源 —— 调用方决定下一步）。 */
const clearPreviewSession = (): void => {
  previewSongId.value = null;
  previewCurrentTime.value = 0;
  previewIsPlaying.value = false;
  suspendedGlobal = null;
};

/**
 * 试听停止的**唯一收口**（句尾到点、同一行再点共用）：停流 + 解除边界。
 *
 * 保留试听会话与画面：这条视频仍停在句尾那一帧 —— **不**回退到句首
 * （ADR-0032 的决策：与音频试听一致，停止即停在结束位置）。
 */
const stopVideoPreview = (): void => {
  clearLineBoundary();
  previewIsPlaying.value = false;
  const element = getVideoElement();
  if (!element.paused) {
    element.pause();
  }
};

/**
 * 挂起全局视频（试听开始时）：暂停 + 记下位置/时长，**不动** `currentVideoHit` /
 * `videoCurrentTime` / `videoDuration` —— 底栏在试听期间仍显示它，只是呈现为暂停。
 */
const suspendGlobalVideo = (): void => {
  if (suspendedGlobal !== null) {
    return;
  }
  const hit = currentVideoHit.value;
  if (!hit) {
    return;
  }

  const element = getVideoElement();
  const playingThisHit = activeVideoSongId === hit.songId && element.readyState >= 1;
  const time = playingThisHit ? element.currentTime : videoCurrentTime.value;
  suspendedGlobal = {
    hit: { ...hit },
    time: Number.isFinite(time) && time > 0 ? time : 0,
    duration: videoDuration.value
  };
  videoCurrentTime.value = suspendedGlobal.time;
  if (!element.paused) {
    element.pause();
  }
  isVideoPlaying.value = false;
};

/**
 * 正在把被试听挂起的全局源铺回元素。期间元素上可能还有试听源的迟到 `timeupdate`，
 * 不能让它改写刚恢复的全局位置。
 */
let isRestoringSuspendedGlobal = false;

/**
 * 恢复被挂起的全局视频：换回源、回到位置、**保持暂停**。
 *
 * 刻意不自动续播：试听是旁听，用户在试听结束时到底想继续看全局视频还是去干别的，
 * 只有底栏/队列的显式起播能回答（与 ADR-0034 的 resume 语义分开）。
 */
const restoreSuspendedGlobal = async (saved: SuspendedGlobalVideo | null): Promise<void> => {
  const element = getVideoElement();
  if (!saved) {
    return;
  }

  const generation = videoPlayGeneration;
  currentVideoHit.value = saved.hit;
  videoCurrentTime.value = saved.time;
  videoDuration.value = saved.duration;
  isVideoPlaying.value = false;
  isRestoringSuspendedGlobal = true;

  try {
    const options = playbackOptions ?? defaultOptions;
    const resolvedUrl = options.resolveVideoUrl(saved.hit.songId);
    const sourceChanged = activeVideoUrl !== resolvedUrl;
    if (sourceChanged) {
      activeVideoUrl = resolvedUrl;
      activeVideoSongId = saved.hit.songId;
      element.src = resolvedUrl;
    } else if (needsSourceReload(element)) {
      activeVideoSongId = saved.hit.songId;
      element.load();
    } else {
      activeVideoSongId = saved.hit.songId;
    }

    if (element.readyState >= 1 && !sourceChanged) {
      // 同源恢复不会再发 loadedmetadata：从元素补回总时长（也修正旧版本遗留的 0）。
      captureLoadedMetadata(element);
      element.currentTime = saved.time;
      return;
    }

    await waitForMetadata(element, generation).then((status) => {
      if (status === 'loaded') {
        captureLoadedMetadata(element);
        element.currentTime = saved.time;
      }
    });
  } finally {
    isRestoringSuspendedGlobal = false;
  }
};

const handleElementTimeUpdate = (event: Event): void => {
  const element = event.currentTarget as HTMLVideoElement;
  if (isPreviewing.value) {
    previewCurrentTime.value = element.currentTime;
    // 句尾边界：到点即停。判定用 `>=` 而不是相等 —— `timeupdate` 的粒度约 250ms，
    // 实际会略微越过句尾（与音频影子同一精度，ADR-0032 已接受这一代价）。
    if (lineEndSec !== null && element.currentTime >= lineEndSec) {
      stopVideoPreview();
    }
    return;
  }
  if (isRestoringSuspendedGlobal) {
    return;
  }
  videoCurrentTime.value = element.currentTime;
};

const handleElementPlay = (): void => {
  if (isPreviewing.value) {
    previewIsPlaying.value = true;
    return;
  }
  isVideoPlaying.value = true;
};

const handleElementPause = (): void => {
  if (isPreviewing.value) {
    previewIsPlaying.value = false;
    return;
  }
  isVideoPlaying.value = false;
};

/**
 * 把元素上**已就绪**的元数据同步到状态：宽高比、时长回写与全局时长。
 *
 * 调用点有两类：
 * ① `loadedmetadata` —— 一次载入算法跑完；
 * ② **同源起播 / 恢复全局源** —— 元素不会重跑载入算法、不再发 `loadedmetadata`。
 *    试听 → 入队播放常常是同一个源；试听期间我们刻意不写全局 `videoDuration`，
 *    不补这一拍就会留下"底栏总时长 0:00、进度条不动"（实机 bug）。
 */
const captureLoadedMetadata = (element: HTMLVideoElement): void => {
  const durationSec = Number.isFinite(element.duration) ? element.duration : 0;

  if (activeVideoSongId) {
    // 宽高比按源归属：试听与全局各留各的，面板切过去时舞台不会先闪一帧 16:9。
    if (element.videoWidth > 0 && element.videoHeight > 0) {
      const ratio = element.videoWidth / element.videoHeight;
      if (Number.isFinite(ratio) && ratio > 0) {
        videoAspectRatios.value = { ...videoAspectRatios.value, [activeVideoSongId]: ratio };
      }
    }
    writeDurationBack(activeVideoSongId, durationSec);
  }

  // 试听期间元素载入的是试听源：不能覆盖全局视频的时长（底栏仍显示挂起的那条）。
  if (!isPreviewing.value) {
    videoDuration.value = durationSec;
  }
};

const handleElementLoadedMetadata = (event: Event): void => {
  const element = event.currentTarget as HTMLVideoElement;
  captureLoadedMetadata(element);
  // 每次元数据就绪（= 一次载入算法跑完）都重新断言输出设置：不去依赖"载入到底会不会把
  // `playbackRate` 打回 `defaultPlaybackRate`"这个未被实测的细节。与音频侧同形、同理由。
  applyOutputSettings(element);
};

/**
 * 降级判据**只能**是真实 `error` 事件（R3.6）：`canPlayType('video/x-matroska')` 返
 * `"maybe"`、`codecs="hvc1"` 返空串，而实测两者都能播（ADR-0028）。
 */
const handleElementError = (event: Event): void => {
  const element = event.currentTarget as HTMLVideoElement;
  // 我们自己清源时（stopVideo 先 removeAttribute('src')）也可能收到 error：
  // 没有 src 就不是"这份媒体解不了"，忽略。
  if (!element.getAttribute('src')) {
    return;
  }
  // 换源会中断上一次加载：那是我们造成的，不是用户该看到的失败。
  if (element.error?.code === MEDIA_ERROR_ABORTED) {
    return;
  }

  videoDecodeFailed.value = true;
  videoError.value = describeMediaError(element.error);
};

function addElementListeners(element: HTMLVideoElement): void {
  element.addEventListener('timeupdate', handleElementTimeUpdate);
  element.addEventListener('play', handleElementPlay);
  element.addEventListener('pause', handleElementPause);
  element.addEventListener('loadedmetadata', handleElementLoadedMetadata);
  element.addEventListener('error', handleElementError);
}

/** 清源：`removeAttribute('src')` 后再 `load()`，避免"半个请求挂住"（design §2.3 规则 2）。 */
const clearElementSource = (element: HTMLVideoElement): void => {
  element.removeAttribute('src');
  element.load();
  activeVideoUrl = '';
  activeVideoSongId = '';
};

/**
 * 元素是否停在"没有可用资源"的终态。
 *
 * 为什么必须单独判它：`src` 是同一个值时（用户重试同一行）我们不会重设属性，而**加载失败是终态**
 * —— `NETWORK_NO_SOURCE` 与 `error !== null` 之后不会再有 `loadedmetadata`/`error` 事件，
 * 等待元数据的 Promise 会永远挂住（实测：源曾 404 一次后再点同一行，表现为"一直转圈"）。
 */
const needsSourceReload = (element: HTMLVideoElement): boolean =>
  element.error !== null || element.networkState === HTMLMediaElement.NETWORK_NO_SOURCE;

type MediaReadyStatus = 'loaded' | 'error' | 'stale';

/**
 * 等元数据就绪；已就绪立即返回。内部也判世代号（design §2.4 第 9 步）：
 * 等待期间被新请求取代时返回 `'stale'`，调用方不得再写任何播放状态。
 */
const waitForMetadata = (element: HTMLVideoElement, generation: number): Promise<MediaReadyStatus> =>
  new Promise<MediaReadyStatus>((resolve) => {
    if (element.readyState >= 1) {
      resolve(generation === videoPlayGeneration ? 'loaded' : 'stale');
      return;
    }

    const cleanup = (): void => {
      element.removeEventListener('loadedmetadata', onLoadedMetadata);
      element.removeEventListener('error', onError);
    };
    const onLoadedMetadata = (): void => {
      cleanup();
      resolve(generation === videoPlayGeneration ? 'loaded' : 'stale');
    };
    const onError = (): void => {
      cleanup();
      resolve(generation === videoPlayGeneration ? 'error' : 'stale');
    };

    element.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
    element.addEventListener('error', onError, { once: true });
  });

type PlaybackMode = 'global' | 'preview';
type LineBoundary = { endSec: number; key: string } | null;

/** 失败收口：全局回滚到上一个身份/位置；试听则让位并恢复被挂起的全局视频。 */
const handlePlaybackFailure = (
  mode: PlaybackMode,
  previousHit: VideoHitIdentity | null,
  previousTime: number
): void => {
  clearLineBoundary();
  if (mode === 'preview') {
    void endPreview();
    return;
  }
  currentVideoHit.value = previousHit;
  videoCurrentTime.value = previousTime;
};

/**
 * 起播的**唯一实现**（`playVideoLine` / `previewVideoLine` 都走它，区别在 `mode` 与 `boundary`）。
 *
 * - `global`：写全局身份与位置，先结束试听会话（新目标会覆盖源，不需要恢复旧的挂起项）；
 * - `preview`：写试听会话，先挂起全局视频；全局身份/位置一律不动。
 *
 * 武装边界与"乐观落点"同拍，**都在第一个 await 之前** —— 边界是"请求"的属性，
 * 不是元素的属性（与 ADR-0026 的互斥纪律同源）。
 */
const startVideoPlayback = async (
  mode: PlaybackMode,
  songId: string,
  time: number,
  boundary: LineBoundary
): Promise<void> => {
  const generation = (videoPlayGeneration += 1);
  const options = playbackOptions ?? defaultOptions;
  const targetTime = normalizeTime(time);
  // 回滚基准必须在乐观落点**之前**取（否则回滚会把"新落点"当成旧值写回）。
  const previousHit = currentVideoHit.value;
  const previousTime = videoCurrentTime.value;

  // ⚠️ 互斥必须在**第一个 await 之前**（R4.4）：否则"点视频 → 紧接着点单句试听/全局播放"
  // 会出现两路同时出声（ADR-0026 的教训）。
  if (mode === 'preview') {
    options.silenceOtherPlayback();
    // 先挂起全局（要读元素当前时间），再改写试听状态。
    suspendGlobalVideo();
    previewSongId.value = songId;
    previewCurrentTime.value = targetTime;
    previewIsPlaying.value = false;
  } else {
    options.stopOtherPlayback();
    clearPreviewSession();
    // ── 乐观落点 ─────────────────────────────────────────────────────────────
    // 身份随**请求**立即前进，不等媒体就绪：底栏标题、队列游标与高亮本来就该反映
    // "我要去的地方"（同 useAudioPlayer.playResult 的理由）。
    currentVideoHit.value = { songId, time: targetTime };
    videoCurrentTime.value = targetTime;
  }

  videoDecodeFailed.value = false;
  videoError.value = null;
  // 边界随请求立即武装/解除：`null` 会把它清掉，所以任何"非试听"的起播
  // 天然解除上一个试听留下的边界（ADR-0032）。
  applyLineBoundary(boundary);

  const element = getVideoElement();
  const resolvedUrl = options.resolveVideoUrl(songId);
  const sourceChanged = activeVideoUrl !== resolvedUrl;
  const reloadSameSource = !sourceChanged && needsSourceReload(element);
  if (sourceChanged) {
    activeVideoUrl = resolvedUrl;
    activeVideoSongId = songId;
    element.src = resolvedUrl;
  } else {
    activeVideoSongId = songId;
    if (reloadSameSource) {
      element.load();
    }
  }
  if (sourceChanged || reloadSameSource) {
    // 中止/重跑加载会把元素置回 paused，但**不保证**发 pause 事件（实测：换到解不了的源后
    // 元素 paused=true 而 isVideoPlaying 仍停在 true）→ 这里显式收口一次，随后由 play 事件重新点亮。
    isVideoPlaying.value = false;
    previewIsPlaying.value = false;
  }

  // 等 Vue 把宿主的绑定刷完（与 useAudioPlayer 的教训同源：在刷新前动播放状态会
  // 作用在旧源上），且必须在这一拍之后才判世代号。
  await nextTick();
  if (generation !== videoPlayGeneration) {
    return;
  }

  const ready = await waitForMetadata(element, generation);
  if (ready === 'stale') {
    return;
  }
  if (ready === 'error') {
    // `error` 事件已经写过 videoError / videoDecodeFailed，这里只兜住"事件丢失"的情形。
    if (!videoError.value) {
      videoError.value = describeMediaError(element.error);
    }
    videoDecodeFailed.value = true;
    handlePlaybackFailure(mode, previousHit, previousTime);
    return;
  }

  if (generation !== videoPlayGeneration) {
    return;
  }
  // 同源起播不会重跑载入算法、也就不会再发 `loadedmetadata`：从元素补一次元数据
  // （试听期间不写全局时长；全局起播则这正是底栏总时长与进度条上限的来源）。
  captureLoadedMetadata(element);
  element.currentTime = targetTime;
  if (mode === 'preview') {
    previewCurrentTime.value = targetTime;
  } else {
    videoCurrentTime.value = targetTime;
  }

  try {
    await element.play();
    // 起播成功后不再写身份：落点已在上面乐观写过。
  } catch (playError) {
    // 被新请求取代时静默退出：那次 AbortError 是我们自己造成的。
    if (generation !== videoPlayGeneration || isAbortError(playError)) {
      return;
    }
    if ((playError as { name?: string }).name === 'NotSupportedError') {
      // 源真的放不了：与 error 事件同一处置（给降级提示，而不是空白画面）。
      videoDecodeFailed.value = true;
    }
    videoError.value = t('player.playback.playFailed', {
      detail: playError instanceof Error ? playError.message : t('tts.unknownError')
    });
    handlePlaybackFailure(mode, previousHit, previousTime);
  }
};

/**
 * 从这句起**连续播到片尾**（入队播放 / 队列行 / 上一条·下一条 / 卡片 ▶）。
 *
 * 视频是线性媒体，这类入口刻意**不带句尾边界**；"只播这一句"只属于搜索命中行（ADR-0032）。
 */
const playVideoLine = async (songId: string, time: number): Promise<void> => {
  await startVideoPlayback('global', songId, time, null);
};

/**
 * 只播这一句（搜索命中行的**单句试听**，ADR-0032）。
 *
 * - `end` 为 `null`（没有自带结束时间、也没有下一行）时退到兜底时长 —— 与音频影子同值同源；
 * - `end` 落在起点之前（脏数据）：同样退到兜底，而不是"起播即停"；
 * - 同一个 `key` 再点 = 停止（镜像 `useShadowReading.startPlayback` 的"同 key 同模式再点"）。
 *   该判定必须在取源与任何 `await` 之前 —— 停止不需要知道视频地址。
 */
const previewVideoLine = async (songId: string, start: number, end: number | null, key: string): Promise<void> => {
  const startSec = normalizeTime(start);
  const endSec =
    typeof end === 'number' && Number.isFinite(end) && end > startSec ? end : startSec + FALLBACK_LINE_DURATION_SEC;

  if (key !== '' && previewActiveKey.value === key && previewIsPlaying.value) {
    stopVideoPreview();
    return;
  }

  await startVideoPlayback('preview', songId, startSec, { endSec, key });
};

/**
 * 结束局部试听（离开搜索页 / 打开全屏面板 / 选了音频命中时由组合根调用）。
 *
 * 恢复被挂起的全局视频（源 + 位置 + 时长），保持暂停；没有全局视频时只清会话，
 * 画面留在最后一帧（元素常驻，不额外清源 —— 同源重播可以省一次加载）。
 */
const endPreview = async (): Promise<void> => {
  if (!isPreviewing.value) {
    return;
  }

  // 让在途的"等元数据 → seek → play"续段作废（否则它会把试听位置写给恢复后的全局源）。
  videoPlayGeneration += 1;
  const element = getVideoElement();
  if (!element.paused) {
    element.pause();
  }
  previewIsPlaying.value = false;

  const saved = suspendedGlobal;
  clearPreviewSession();
  clearLineBoundary();
  await restoreSuspendedGlobal(saved);
};

/**
 * 互斥用：只暂停，保留目标与身份（可恢复）。
 *
 * **不解除句尾边界**：视频的互斥是"暂停"而不是"终止"（与影子播放的终止不同），
 * 恢复后仍应在该句尾停 —— 与音频影子的"end-of-line stop stays effective after resume"同口径。
 */
const pauseVideo = (): void => {
  const element = getVideoElement();
  if (!element.paused) {
    element.pause();
  }
};

/**
 * 恢复被 `pauseVideo` 暂停的播放（释义弹窗关闭后的"插曲式暂停"收尾，ADR-0034）。
 *
 * 与 `toggleVideo` 的恢复分支有两处**刻意不同**：
 * 1. **不调 `stopOtherPlayback`** —— 恢复不是"开始一次新的播放"而是"回到原处"；
 * 2. **保留句尾边界**（与 `pauseVideo` 同口径）：释义暂停不是"用户接管播放"。
 *
 * 试听会话进行中**静默放弃**：全局视频处于"试听挂起"状态，这里恢复会把试听顶掉。
 */
const resumeVideo = (): void => {
  if (isPreviewing.value) {
    return;
  }
  const element = getVideoElement();
  if (!element.getAttribute('src') || !element.paused) {
    return;
  }

  void element.play().catch((playError: unknown) => {
    if (isAbortError(playError)) {
      return;
    }
    videoError.value = t('player.playback.playFailed', {
      detail: playError instanceof Error ? playError.message : t('player.playback.unknownError')
    });
  });
};

/** 启动恢复上次暂停的视频状态（ADR-0088）：只还原身份、进度与已知时长，不主动拉流。 */
const restorePausedVideo = (state: {
  songId: string;
  hitTime: number;
  currentTime: number;
  duration: number;
}): void => {
  videoPlayGeneration += 1;
  clearLineBoundary();
  clearPreviewSession();

  if (videoElement) {
    videoElement.pause();
    clearElementSource(videoElement);
  }

  isVideoPlaying.value = false;
  videoCurrentTime.value = Math.max(0, state.currentTime);
  videoDuration.value = Math.max(0, state.duration);
  videoError.value = null;
  videoDecodeFailed.value = false;
  currentVideoHit.value = { songId: state.songId, time: Math.max(0, state.hitTime) };
};

/** 清源与状态（切走时用）。 */
const stopVideo = (): void => {
  // 让在途的"等元数据 → seek → play"续段作废。
  videoPlayGeneration += 1;
  clearLineBoundary();
  clearPreviewSession();

  const element = getVideoElement();
  element.pause();
  clearElementSource(element);

  isVideoPlaying.value = false;
  videoCurrentTime.value = 0;
  videoDuration.value = 0;
  videoError.value = null;
  videoDecodeFailed.value = false;
  currentVideoHit.value = null;
};

const replayGlobalFromElement = (): void => {
  const element = getVideoElement();
  if (!element.getAttribute('src') || !element.paused) {
    return;
  }
  (playbackOptions ?? defaultOptions).stopOtherPlayback();
  void element.play().catch((playError: unknown) => {
    if (isAbortError(playError)) {
      return;
    }
    videoError.value = t('player.playback.playFailed', {
      detail: playError instanceof Error ? playError.message : t('player.playback.unknownError')
    });
  });
};

const toggleVideo = (): void => {
  // 试听期间的底栏按钮 = "回到全局视频"：先结束试听（恢复源与挂起位置），再续播。
  if (isPreviewing.value) {
    void endPreview().then(() => {
      if (!isPreviewing.value) {
        replayGlobalFromElement();
      }
    });
    return;
  }

  const element = getVideoElement();
  if (!element.getAttribute('src')) {
    if (currentVideoHit.value) {
      void playVideoLine(currentVideoHit.value.songId, videoCurrentTime.value);
    }
    return;
  }

  if (element.paused) {
    replayGlobalFromElement();
    return;
  }

  element.pause();
};

/**
 * 定位（字幕行点击 / 进度条拖动）。**不**改 `currentVideoHit`：与音频侧一致，命中身份是"播放目标"而非实时位置。
 *
 * 试听进行中调用它 = 底栏/队列在操作**全局视频**：先结束试听并恢复全局源，再落点。
 */
const seekVideo = (time: number): void => {
  const target = normalizeTime(time);

  if (isPreviewing.value) {
    const expectedSongId = currentVideoHit.value?.songId ?? null;
    void endPreview().then(() => {
      // 恢复期间若已开始新的试听/换条，放弃这次陈旧的落点。
      if (isPreviewing.value || (currentVideoHit.value?.songId ?? null) !== expectedSongId) {
        return;
      }
      getVideoElement().currentTime = target;
      videoCurrentTime.value = target;
    });
    return;
  }

  clearLineBoundary();
  if (!videoElement?.getAttribute('src') && currentVideoHit.value) {
    videoCurrentTime.value = target;
    return;
  }
  getVideoElement().currentTime = target;
  videoCurrentTime.value = target;
};

/** 试听内的定位（搜索页字幕行点击）：只动试听时间轴，不碰全局视频。 */
const seekPreview = (time: number): void => {
  if (!isPreviewing.value) {
    return;
  }
  const target = normalizeTime(time);
  // 用户显式挑了位置 = 接管了播放，旧试听的句尾不该再拦下来（ADR-0032）。
  clearLineBoundary();
  getVideoElement().currentTime = target;
  previewCurrentTime.value = target;
};

function buildApi(): UseVideoPlayer {
  return {
    currentVideoHit,
    currentVideoSongId,
    isVideoPlaying,
    videoCurrentTime,
    videoDuration,
    videoError,
    videoDecodeFailed,
    isPreviewing,
    previewSongId,
    previewCurrentTime,
    previewIsPlaying,
    previewActiveKey,
    registerVideoStage,
    videoAspectRatioFor,
    playVideoLine,
    previewVideoLine,
    endPreview,
    restorePausedVideo,
    toggleVideo,
    seekVideo,
    seekPreview,
    pauseVideo,
    resumeVideo,
    stopVideo,
    // 由组合根一次性给出（ADR-0022）。重复装配不覆盖：视频状态是单例，
    // 面板/组件可以用同一个 composable 只读地取状态，不会把组合根的接线冲掉。
    options: playbackOptions ?? defaultOptions
  };
}

export function useVideoPlayer(options?: UseVideoPlayerOptions): UseVideoPlayer {
  if (options && playbackOptions === null) {
    playbackOptions = options;
    // 输出设置的镜像只注册**一次**，与 `playbackOptions` 共用同一条"装配一次、重复装配不覆盖"
    // 规则（上面的注释）。watcher 因此绑在组合根的作用域上 —— 组合根是应用级常驻组件，
    // 与这几个单例状态同寿，不会出现"某个面板卸载了、音量就不再跟随"的怪事。
    watch([options.volume, options.playbackRate], () => {
      if (videoElement) {
        applyOutputSettings(videoElement);
      }
    });
  }
  return buildApi();
}
