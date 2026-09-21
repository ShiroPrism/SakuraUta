import { computed, nextTick, ref, shallowRef, watch, type Ref } from 'vue';

import { getSongVideoUrl } from '../utils/mediaUrl.js';
import { FALLBACK_LINE_DURATION_SEC } from '../utils/lyricLines.js';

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
   * 让**另外三路**静默（主 `<audio>`、影子一、影子二）。
   *
   * 与 `useAudioPlayer.stopOtherPlayback` 同一契约：播放器只管"我要开始播了"，
   * 谁需要被静默由组合根（App.vue）接线（ADR-0026 扩为四路）。
   */
  stopOtherPlayback: () => void;
  /** 按 songId 拼视频源（唯一拼接点是 `utils/mediaUrl.ts`）。 */
  resolveVideoUrl: (songId: string) => string;
  /**
   * 输出设置（音量 / 播放倍速）的**唯一来源**：与 `useAudioPlayer.volume` /
   * `useAudioPlayer.playbackRate` 同一份 ref（ADR-0031）。
   *
   * 视频**不自持**一份：底栏只有一套音量/倍速控件，它作用于「当前媒体」，而 `<video>`
   * 只是被同一份值扇出的**第四个媒体实例**（前三个是主 `<audio>` 与两个影子）。
   * 与 `useShadowReading` 的 `volume` 选项同形、同样必填 —— 由组合根接线（ADR-0022）。
   * 必填是刻意的：漏接会在编译期暴露，而这次 bug 的成因正是"少接了一路"。
   */
  volume: Ref<number>;
  playbackRate: Ref<number>;
}

/** `useVideoPlayer` 的对外契约（C3 消费；形状冻结，见本任务 design §4）。 */
export interface UseVideoPlayer {
  // 状态（只读）
  currentVideoHit: Readonly<Ref<VideoHitIdentity | null>>;
  currentVideoSongId: Readonly<Ref<string | null>>;
  isVideoPlaying: Ref<boolean>;
  videoCurrentTime: Ref<number>;
  videoDuration: Ref<number>;
  videoError: Ref<string | null>;
  videoDecodeFailed: Ref<boolean>;

  // 宿主生命周期
  attachVideoElement: (el: HTMLVideoElement | null) => void;
  detachVideoElement: (el: HTMLVideoElement | null) => void;

  // 动作
  /**
   * 从这句起**连续播到片尾**（入队播放 / 队列行 / 上一条·下一条 / 卡片 ▶ 都走它）。
   * 会解除可能存在的句尾边界。
   */
  playVideoLine: (songId: string, time: number) => Promise<void>;
  /**
   * 只播这一句（**搜索命中行的单句试听**，ADR-0032）：到 `end` 秒自动暂停。
   *
   * - `end` = 该句结束时间（秒），来自字幕自带结束时间（`getDisplayLineEndTime` 的三级口径）；
   *   为 `null` 时退到 `start + FALLBACK_LINE_DURATION_SEC`；
   * - `key` = `buildLinePlaybackKey(songId, start)`：**同一个 key 再点 = 停止**（与音频试听同口径）。
   */
  previewVideoLine: (songId: string, start: number, end: number | null, key: string) => Promise<void>;
  toggleVideo: () => void;
  seekVideo: (time: number) => void;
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
 * 为什么状态在模块级而元素归宿主：画面必须长在面板里，但播放状态要跨宿主存活
 * （搜索页右栏 → 全屏面板）。把 `<video>` 放在 App.vue 当隐藏元素后用 Teleport 搬运
 * 会打断播放；把状态放进组件里则两个宿主各持一份、底栏读不到统一真相。
 * 于是取中间方案：**状态单例 + 元素 owner 注册**（同一时刻只有一个宿主在播）。
 *
 * 纪律与 `useAudioPlayer.playResult` **逐条对齐**（本任务 design §2.5）：
 * 互斥在第一个 `await` 之前、乐观落点、世代号、`nextTick`、AbortError 静默、
 * `loadedmetadata` 回写时长；`videoDecodeFailed` 只认真实 `error` 事件，
 * **不用** `canPlayType`（ADR-0028 第 1 条）。
 *
 * 此外它还是**句尾边界**（单句试听）的唯一持有者（ADR-0032）：边界随试听请求武装、
 * 随任何非试听的起播/定位解除，从不寄存在元素或组件上。
 */

// ── 模块级状态 ────────────────────────────────────────────────────────────────
// 用 shallowRef 存 DOM 元素：Vue 的深度代理包装 DOM 对象是有害的（属性访问、事件、
// 身份比较都会被劫持）；`useShadowReading` 里的 `new Audio()` 不在 ref 里所以没这问题。
const ownerElement = shallowRef<HTMLVideoElement | null>(null);
const currentVideoHit = shallowRef<VideoHitIdentity | null>(null);
const currentVideoSongId = computed(() => currentVideoHit.value?.songId ?? null);
const isVideoPlaying = ref(false);
const videoCurrentTime = ref(0);
const videoDuration = ref(0);
const videoError = ref<string | null>(null);
const videoDecodeFailed = ref(false);

/**
 * 播放请求世代号（不必是 ref：不被模板消费）。
 *
 * 与 `useAudioPlayer.playGeneration` 同形：`playVideoLine` 有两个挂起点（等元数据就绪、
 * 等 `play()` 起播），期间用户完全可能又点另一条命中。没有世代号会把旧位置写回、
 * 并把新请求造成的 `AbortError` 当失败弹给用户（ADR-0026 记录的两种失效形态）。
 */
let videoPlayGeneration = 0;

/**
 * 已武装的**句尾边界**（秒）与它所属的试听行键（ADR-0032）；`null` / `''` = 无边界。
 *
 * 边界属于**试听请求**，不属于媒体元素：`previewVideoLine` 武装它，其余任何"起播/定位"
 * （`playVideoLine` / `seekVideo` / 停流 / 宿主卸载）都解除它。暂停与恢复**不动**它 ——
 * 与音频影子同口径（"end-of-line stop stays effective after resume"）。
 *
 * 不是响应式：它是播放动作的内部约束，没有任何界面读它（元素属性才是唯一真相）。
 */
let lineEndSec: number | null = null;
let previewKey = '';

/**
 * 宿主未挂载时登记的播放意图，由 `attachVideoElement` 消费（design §2.4 第 4 步）。
 * 句尾边界随意图一起带走 —— 否则"命中行的试听请求早于宿主挂载"会丢掉试听语义。
 */
let pendingTarget: { songId: string; time: number; endSec: number | null; key: string } | null = null;
/**
 * 当前赋给元素的源。**不能**用 `el.src` 比对：读回的是浏览器归一化后的绝对地址，
 * 与 `encodeURIComponent` 过的 URL 可能不等（与 `useAudioPlayer.activeAudioUrl` 同理由）。
 */
let activeVideoUrl = '';

/**
 * 未被装配时的输出设置兜底：`1 / 1` 不是"某个策略值"，而是媒体元素的**自身默认**——
 * 兜底的作用是"别去改元素"，而不是替组合根决定音量（同 `stopOtherPlayback: () => {}` 的语气）。
 */
const unwiredVolume = ref(1);
const unwiredPlaybackRate = ref(1);

/** 组合根注入（唯一装配点，ADR-0022）。未被装配时的兜底：不自造互斥、URL 走唯一拼接点。 */
const defaultOptions: UseVideoPlayerOptions = {
  stopOtherPlayback: () => {},
  resolveVideoUrl: getSongVideoUrl,
  volume: unwiredVolume,
  playbackRate: unwiredPlaybackRate
};
let playbackOptions: UseVideoPlayerOptions | null = null;

/**
 * 把当前输出设置（音量 / 倍速）落到视频元素上（ADR-0031）。
 *
 * 三个调用点，各挡一类失效，**缺一不可**：
 * ① 输出设置的 watcher —— 用户拖音量/切倍速时实时响应（这两个都是实时属性，改它们
 *    **不需要** seek、换源或重载）；
 * ② `attachVideoElement` —— 元素归宿主所有，开关全屏面板会**销毁并新建** `<video>`
 *    （搜索页右栏 ↔ 全屏面板），新元素必须继承当前值。只写 watcher 的话，"切到全屏
 *    面板后倍速打回 1.0"，看起来就像没修；
 * ③ `handleElementLoadedMetadata` —— 一次载入算法跑完后重新断言（与音频侧
 *    `useAudioPlayer.handleLoadedMetadata` 同形），不必先查证"载入会不会重置倍速"。
 *
 * 与影子实例（`useShadowReading`）的**刻意差异**：那边的元素是它自己 `new Audio()` 的、
 * 随 composable 一起诞生，所以 `{ immediate: true }` 就够了；这里的元素后到，回填必须在 attach 处。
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

const MEDIA_ERROR_LABELS: Record<number, string> = {
  1: '加载被中止',
  2: '网络错误',
  3: '解码失败',
  4: '格式不支持'
};

const isAbortError = (error: unknown): boolean =>
  (error as { name?: string } | null | undefined)?.name === 'AbortError';

const describeMediaError = (mediaError: MediaError | null): string => {
  const label = mediaError ? (MEDIA_ERROR_LABELS[mediaError.code] ?? '未知错误') : '未知错误';
  const code = mediaError ? String(mediaError.code) : '?';
  const detail = mediaError?.message ? `：${mediaError.message}` : '';
  return `该视频无法播放（MediaError ${code} · ${label}${detail}）`;
};

/**
 * 时长回写（ADR-004 的既有约定，与 `useAudioPlayer.handleLoadedMetadata` 同形）：
 * 让底栏进度条与列表排序不必再解一遍媒体文件。视频与音频共用同一端点。
 */
const writeDurationBack = (): void => {
  const songId = currentVideoHit.value?.songId;
  const durationSec = videoDuration.value;
  if (!songId || !(durationSec > 0)) {
    return;
  }

  fetch('http://localhost:3001/api/song-duration', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ songId, durationSec })
  }).catch(() => {
    // Fire-and-forget — best-effort cache write.
  });
};

/**
 * 解除句尾边界（连同试听行键）。**所有"非试听"的起播与定位都必须调它**，
 * 否则会留下一个陈旧边界：表现为"下次随便播点什么，播到一半自己停住"。
 */
const clearLineBoundary = (): void => {
  lineEndSec = null;
  previewKey = '';
};

/** 武装 / 覆盖句尾边界（`null` = 本次请求不带边界 → 等价于解除）。 */
const applyLineBoundary = (boundary: { endSec: number; key: string } | null): void => {
  lineEndSec = boundary ? boundary.endSec : null;
  previewKey = boundary ? boundary.key : '';
};

/**
 * 试听停止的**唯一收口**（句尾到点、同一行再点共用）：停流 + 解除边界。
 *
 * 保留 `currentVideoHit` / `videoCurrentTime`：这条视频仍是「当前媒体」（底栏继续显示、
 * 队列游标仍能对齐），画面停在句尾那一帧 —— **不**回退到句首（ADR-0032 的决策：
 * 与音频试听一致，停止即停在结束位置）。
 */
const stopVideoPreview = (): void => {
  clearLineBoundary();
  const element = ownerElement.value;
  if (element && !element.paused) {
    element.pause();
  }
};

const handleElementTimeUpdate = (event: Event): void => {
  const element = event.currentTarget as HTMLVideoElement;
  videoCurrentTime.value = element.currentTime;
  // 句尾边界：到点即停。判定用 `>=` 而不是相等 —— `timeupdate` 的粒度约 250ms，
  // 实际会略微越过句尾（与音频影子同一精度，ADR-0032 已接受这一代价）。
  if (lineEndSec !== null && element.currentTime >= lineEndSec) {
    stopVideoPreview();
  }
};

const handleElementPlay = (): void => {
  isVideoPlaying.value = true;
};

const handleElementPause = (): void => {
  isVideoPlaying.value = false;
};

const handleElementLoadedMetadata = (event: Event): void => {
  const element = event.currentTarget as HTMLVideoElement;
  videoDuration.value = Number.isFinite(element.duration) ? element.duration : 0;
  // 每次元数据就绪（= 一次载入算法跑完）都重新断言输出设置：不去依赖"载入到底会不会把
  // `playbackRate` 打回 `defaultPlaybackRate`"这个未被实测的细节。与音频侧
  // `useAudioPlayer.handleLoadedMetadata` 里那两行同形、同理由。
  applyOutputSettings(element);
  writeDurationBack();
};

/**
 * 降级判据**只能**是真实 `error` 事件（R3.6）：`canPlayType('video/x-matroska')` 返
 * `"maybe"`、`codecs="hvc1"` 返空串，而实测两者都能播（ADR-0028）。
 */
const handleElementError = (event: Event): void => {
  const element = event.currentTarget as HTMLVideoElement;
  // 我们自己清源时（stopVideo / detach 先 removeAttribute('src')）也可能收到 error：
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

const addElementListeners = (element: HTMLVideoElement): void => {
  element.addEventListener('timeupdate', handleElementTimeUpdate);
  element.addEventListener('play', handleElementPlay);
  element.addEventListener('pause', handleElementPause);
  element.addEventListener('loadedmetadata', handleElementLoadedMetadata);
  element.addEventListener('error', handleElementError);
};

const removeElementListeners = (element: HTMLVideoElement): void => {
  element.removeEventListener('timeupdate', handleElementTimeUpdate);
  element.removeEventListener('play', handleElementPlay);
  element.removeEventListener('pause', handleElementPause);
  element.removeEventListener('loadedmetadata', handleElementLoadedMetadata);
  element.removeEventListener('error', handleElementError);
};

/** 清源：`removeAttribute('src')` 后再 `load()`，避免"半个请求挂住"（design §2.3 规则 2）。 */
const clearElementSource = (element: HTMLVideoElement): void => {
  element.removeAttribute('src');
  element.load();
  activeVideoUrl = '';
};

/**
 * 元素是否停在"没有可用资源"的终态。
 *
 * 为什么必须单独判它：`src` 是同一个值时（用户重试同一行）我们不会重设属性，而**加载失败是终态**
 * —— `NETWORK_NO_SOURCE` 与 `error !== null` 之后不会再有 `loadedmetadata`/`error` 事件，
 * 等待元数据的 Promise 会永远挂住（实测：源曾 404 一次后再点同一行，表现为"一直转圈"）。
 * 此时必须显式重跑一次加载算法。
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

/**
 * 起播的**唯一实现**（`playVideoLine` / `previewVideoLine` 都走它，区别只在 `boundary`）。
 *
 * `boundary` 非空 = 只播到该句结束（单句试听，ADR-0032）；为空 = 从这点起连续播到片尾。
 * 武装边界与"乐观落点"同拍，**都在第一个 await 之前** —— 边界是"请求"的属性，
 * 不是元素的属性（与 ADR-0026 的互斥纪律同源）。
 */
const startVideoPlayback = async (
  songId: string,
  time: number,
  boundary: { endSec: number; key: string } | null
): Promise<void> => {
  const generation = (videoPlayGeneration += 1);
  const options = playbackOptions ?? defaultOptions;

  // ⚠️ 互斥必须在**第一个 await 之前**（R4.4）：否则"点视频 → 紧接着点单句试听/全局播放"
  // 会出现两路同时出声（ADR-0026 的教训）。
  options.stopOtherPlayback();

  const previousHit = currentVideoHit.value;
  const previousTime = videoCurrentTime.value;
  const targetTime = Number.isFinite(time) && time > 0 ? time : 0;

  // ── 乐观落点 ─────────────────────────────────────────────────────────────
  // 身份随**请求**立即前进，不等媒体就绪：底栏标题、队列游标与高亮本来就该反映
  // "我要去的地方"（同 useAudioPlayer.playResult 的理由）。
  currentVideoHit.value = { songId, time: targetTime };
  videoCurrentTime.value = targetTime;
  videoDecodeFailed.value = false;
  videoError.value = null;
  // 边界同样随请求立即武装/解除：`null` 会把它清掉，所以任何"非试听"的起播
  // 天然解除上一个试听留下的边界（ADR-0032）。
  applyLineBoundary(boundary);

  const element = ownerElement.value;
  if (!element) {
    // 宿主还没挂载（切换右侧组件有一帧的延迟，而 play() 不能等）：登记待办，
    // 由 `attachVideoElement` 消费。这条分支是必须的（design §2.4 第 4 步）。
    pendingTarget = {
      songId,
      time: targetTime,
      endSec: boundary?.endSec ?? null,
      key: boundary?.key ?? ''
    };
    return;
  }
  pendingTarget = null;

  const resolvedUrl = options.resolveVideoUrl(songId);
  const shouldResetSource = activeVideoUrl !== resolvedUrl;
  const shouldReloadSameSource = !shouldResetSource && needsSourceReload(element);
  if (shouldResetSource) {
    // 直接给元素赋 src（元素归宿主所有，宿主不持有 URL 状态）。赋值本身就会触发
    // 资源加载算法，因此这里不需要再调 `load()`。
    activeVideoUrl = resolvedUrl;
    element.src = resolvedUrl;
  } else if (shouldReloadSameSource) {
    // 同一份源、但元素停在上一次的失败终态：显式重跑加载算法（否则等待永远不返回）。
    element.load();
  }
  if (shouldResetSource || shouldReloadSameSource) {
    // 中止/重跑加载会把元素置回 paused，但**不保证**发 pause 事件（实测：换到解不了的源后
    // 元素 paused=true 而 isVideoPlaying 仍停在 true）→ 这里显式收口一次，随后由 play 事件重新点亮。
    isVideoPlaying.value = false;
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
    currentVideoHit.value = previousHit;
    videoCurrentTime.value = previousTime;
    // 回滚也要解除边界：否则会留下一个"下次起播莫名停住"的陈旧句尾。
    clearLineBoundary();
    return;
  }

  if (generation !== videoPlayGeneration) {
    return;
  }
  element.currentTime = targetTime;
  videoCurrentTime.value = targetTime;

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
    videoError.value = `播放失败: ${playError instanceof Error ? playError.message : '未知错误'}`;
    currentVideoHit.value = previousHit;
    videoCurrentTime.value = previousTime;
    // 同上：失败回滚时不留陈旧边界。
    clearLineBoundary();
  }
};

/**
 * 从这句起**连续播到片尾**（入队播放 / 队列行 / 上一条·下一条 / 卡片 ▶）。
 *
 * 与 `previewVideoLine` 的分野只有一件：**不带句尾边界**。"视频是线性媒体所以不设停止点"
 * 这一 0.29.0 的取舍已被 ADR-0032 取代 —— 现在「连续播」是这类入口的语义选择，
 * 而搜索命中行的试听是"只播一句"。
 */
const playVideoLine = async (songId: string, time: number): Promise<void> => startVideoPlayback(songId, time, null);

/**
 * 只播这一句（搜索命中行的**单句试听**，ADR-0032）。
 *
 * - `end` 为 `null`（没有自带结束时间、也没有下一行）时退到兜底时长 —— 与音频影子同值同源；
 * - `end` 落在起点之前（脏数据）：同样退到兜底，而不是"起播即停"；
 * - 同一个 `key` 再点 = 停止（镜像 `useShadowReading.startPlayback` 的"同 key 同模式再点"）。
 *   该判定必须在取源与任何 `await` 之前 —— 停止不需要知道视频地址。
 */
const previewVideoLine = async (songId: string, start: number, end: number | null, key: string): Promise<void> => {
  const startSec = Number.isFinite(start) && start > 0 ? start : 0;
  const endSec =
    typeof end === 'number' && Number.isFinite(end) && end > startSec ? end : startSec + FALLBACK_LINE_DURATION_SEC;

  if (key !== '' && previewKey === key && isVideoPlaying.value) {
    stopVideoPreview();
    return;
  }

  await startVideoPlayback(songId, startSec, { endSec, key });
};

/** 宿主注册：新 owner 接棒时必须让旧 owner 停住（同一时刻只有一个元素在播，R3.2）。 */
const attachVideoElement = (element: HTMLVideoElement | null): void => {
  if (!element || ownerElement.value === element) {
    return;
  }

  const previousOwner = ownerElement.value;
  if (previousOwner) {
    pauseVideo();
    // 显式收口：`pause()` 的 pause 事件是异步排队的，而我们在同一拍里就摘掉了旧 owner 的
    // 监听 —— 那一下事件不会再被收到，不写就会停在"正在播"的假状态（实测）。
    isVideoPlaying.value = false;
    removeElementListeners(previousOwner);
  }
  ownerElement.value = element;
  addElementListeners(element);
  // 新宿主元素继承当前输出设置（ADR-0031）。**这一步不能省**：开关全屏面板会销毁并新建
  // `<video>`，而音量/倍速是单例状态、不在元素上 —— 不回填就等于"切个页面倍速就没了"。
  applyOutputSettings(element);

  // 待办目标优先：宿主未挂载时登记的播放意图在这里消费（含它的句尾边界）。
  if (pendingTarget) {
    const target = pendingTarget;
    pendingTarget = null;
    void startVideoPlayback(
      target.songId,
      target.time,
      target.endSec === null ? null : { endSec: target.endSec, key: target.key }
    );
    return;
  }

  // 没有新的播放意图：只把"当前媒体"的源与位置铺回元素，**不自动播放**（R3.8）。
  const songId = currentVideoSongId.value;
  if (!songId) {
    return;
  }
  const options = playbackOptions ?? defaultOptions;
  const resolvedUrl = options.resolveVideoUrl(songId);
  // ⚠️ 必须无条件给**这个元素**赋源：`activeVideoUrl` 记的是"最近赋过的值"，旧 owner 的源
  // 不能算在新元素头上，否则新宿主的画面是空的（实测：宿主切换后 <video> 无 src）。
  activeVideoUrl = resolvedUrl;
  element.src = resolvedUrl;

  const restoreTime = videoCurrentTime.value;
  if (restoreTime > 0) {
    // 未就绪时写 currentTime 会被丢弃 → 等元数据。（世代号传当前值：期间若有新的
    // 播放请求，这次恢复会被判为 stale 而放弃。）
    void waitForMetadata(element, videoPlayGeneration).then((status) => {
      if (status === 'loaded' && ownerElement.value === element) {
        element.currentTime = restoreTime;
      }
    });
  }
};

/**
 * 宿主卸载：停流并清 `videoCurrentTime`，但**保留** `currentVideoHit`/`currentVideoSongId`
 * —— 全局播放器的"当前媒体"仍然是它（底栏继续显示、队列游标仍能对齐，R3.8）。
 * 也不清 `videoDecodeFailed`（下一个源成功时由 `playVideoLine` 清）。
 */
const detachVideoElement = (element: HTMLVideoElement | null): void => {
  if (!element || ownerElement.value !== element) {
    return;
  }

  removeElementListeners(element);
  element.pause();
  clearElementSource(element);
  ownerElement.value = null;
  isVideoPlaying.value = false;
  videoCurrentTime.value = 0;
  // 宿主卸载 = 位置已复位：留着边界只会变成"恢复播放后莫名停住"（ADR-0032 的边界生命周期表）。
  clearLineBoundary();
};

/**
 * 互斥用：只暂停，保留目标与身份（可恢复）。
 *
 * **不解除句尾边界**：视频的互斥是"暂停"而不是"终止"（与影子播放的终止不同），
 * 恢复后仍应在该句尾停 —— 与音频影子的"end-of-line stop stays effective after resume"同口径。
 */
const pauseVideo = (): void => {
  const element = ownerElement.value;
  if (element && !element.paused) {
    element.pause();
  }
};

/**
 * 恢复被 `pauseVideo` 暂停的播放（释义弹窗关闭后的"插曲式暂停"收尾，ADR-0034）。
 *
 * 与 `toggleVideo` 的恢复分支有两处**刻意不同**：
 * 1. **不调 `stopOtherPlayback`** —— 恢复不是"开始一次新的播放"而是"回到原处"；
 *    若此刻已有别路在响，说明播放上下文已经变了，那是调用方（`usePlaybackInterlude`）
 *    先放弃恢复的责任，不在这里把人家打断。
 * 2. **保留句尾边界**（与 `pauseVideo` 同口径）：释义暂停不是"用户接管播放"
 *    （那是 `seekVideo` 的语义），所以单句试听恢复后仍应在本句尾停。
 *
 * 元素已被宿主卸载（`detachVideoElement` 清源并把 `videoCurrentTime` 归零）或本来在播时，
 * **静默放弃** —— 插曲的收尾不该给用户弹出任何播放错误。
 */
const resumeVideo = (): void => {
  const element = ownerElement.value;
  if (!element || !element.getAttribute('src') || !element.paused) {
    return;
  }

  void element.play().catch((playError: unknown) => {
    if (isAbortError(playError)) {
      return;
    }
    videoError.value = `播放失败: ${playError instanceof Error ? playError.message : '未知错误'}`;
  });
};

/** 清源与状态（切走时用）。owner 卸载不走这里 —— 那条路径要求保留 `currentVideoHit`。 */
const stopVideo = (): void => {
  // 让在途的"等元数据 → seek → play"续段作废。
  videoPlayGeneration += 1;
  pendingTarget = null;
  clearLineBoundary();

  const element = ownerElement.value;
  if (element) {
    element.pause();
    clearElementSource(element);
  } else {
    activeVideoUrl = '';
  }

  isVideoPlaying.value = false;
  videoCurrentTime.value = 0;
  videoDuration.value = 0;
  videoError.value = null;
  videoDecodeFailed.value = false;
  currentVideoHit.value = null;
};

const toggleVideo = (): void => {
  const element = ownerElement.value;
  if (!element || !element.getAttribute('src')) {
    return;
  }

  if (element.paused) {
    // 恢复播放同样要先打断另外三路（同一时刻只允许一路在响）。
    (playbackOptions ?? defaultOptions).stopOtherPlayback();
    void element.play().catch((playError: unknown) => {
      if (isAbortError(playError)) {
        return;
      }
      videoError.value = `播放失败: ${playError instanceof Error ? playError.message : '未知错误'}`;
    });
    return;
  }

  element.pause();
};

/**
 * 定位（字幕行点击 / 进度条拖动）。**不**改 `currentVideoHit`：与音频侧一致，命中身份是"播放目标"而非实时位置。
 *
 * 同时**解除句尾边界**：用户显式挑了位置 = 接管了播放，旧试听的句尾不该再拦下来（ADR-0032）。
 * 这是"右栏点字幕行不会因为上一次试听而停住"的实现点。
 */
const seekVideo = (time: number): void => {
  const target = Number.isFinite(time) && time > 0 ? time : 0;
  clearLineBoundary();
  const element = ownerElement.value;
  if (element) {
    element.currentTime = target;
  }
  videoCurrentTime.value = target;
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
    attachVideoElement,
    detachVideoElement,
    playVideoLine,
    previewVideoLine,
    toggleVideo,
    seekVideo,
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
    //
    // 元素此刻可能还不存在（宿主未挂载）→ 这里什么都不做即可：`attachVideoElement` 会回填。
    watch([options.volume, options.playbackRate], () => {
      const element = ownerElement.value;
      if (element) {
        applyOutputSettings(element);
      }
    });
  }
  return buildApi();
}
