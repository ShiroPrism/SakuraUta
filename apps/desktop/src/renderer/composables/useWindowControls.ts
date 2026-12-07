import { onMounted, onUnmounted, readonly, ref } from 'vue';
import { armShellEasing } from './useShellResizeEasing.js';
import { useTimelineEditGuard } from './useTimelineEditGuard.js';

/**
 * 窗口状态（全屏 / 最大化）的**唯一事实源**。
 *
 * ⚠️ 状态必须留在**模块作用域**，不要退回「每次调用各持一份 ref」的工厂写法：
 * 外壳标题栏（`CustomTitleBar.vue`）与全屏播放面板标题栏（`NowPlayingTitleBar.vue`）会
 * **同时挂载**，两栏必须读**同一份**状态。历史实现是 per-call 工厂，于是同一份窗口状态
 * 存在两份副本，而两份副本的写入来源不同 —— 被点击的那一枚写 `invoke` 返回值，另一枚写
 * IPC 事件 —— 连续快速切换全屏或最大化时两条异步链路会乱序，或者某一次切换**压根没有事件**
 * （见下），分叉就此固化且**没有任何自愈路径**。见 `change-log/0.32.2.md`。
 *
 * ⚠️ **Electron 的两个窗口状态事件不等价、也不互补**：
 * - `enter-full-screen` / `leave-full-screen` **只在真实过渡时发**；实测「全屏态下点最大化」
 *   这条路径上窗口会静默退出全屏（`windowIsFullscreen()` 约 110ms 后翻转为 false），
 *   而 **`leave-full-screen` 一次都不发**（该探针已丢失，见 `change-log/0.32.2.md`）。
 * - `maximize` / `unmaximize` 相对可靠，但主进程的 `window-maximize` 是 toggle 语义
 *   （它按自己的 `isMaximized()` 决定 maximize 还是 unmaximize），连点时的终态同样只能看事件。
 *
 * 所以「只靠事件 + 点击侧乐观写」在结构上就不完备：必须有一条**以主进程真值收敛**的校验通道。
 */
const isMaximized = ref(false);
const isFullScreen = ref(false);
const isElectron = typeof window !== 'undefined' && Boolean(window.okashi?.windowMinimize);

/** 消费者（标题栏）数量：首个挂载时订阅并做基线校验，最后一个卸载时退订。 */
let consumers = 0;
let unsubscribeMaximized: (() => void) | null = null;
let unsubscribeFullScreen: (() => void) | null = null;

/**
 * 状态世代号：每次「乐观写入」「OS 事件确权」都自增。
 * 校验循环出发时快照本值，每一轮落盘前比对 —— 期间出现过任何更新的写入就**立刻放弃整轮**
 * （交给更新的那条链路），否则一次**过期的回读**会把更新的状态顶掉。
 */
let stateEpoch = 0;

/** 校验合并定时器：一串连点/一连串 resize 只触发一次收敛循环。 */
let reconcileTimer: number | null = null;

/** 校验合并窗口：动作停止后多久开始收敛（抖动合并）。 */
const RECONCILE_DEBOUNCE_MS = 120;

/** 收敛循环的轮次间隔与上限：给 OS 过渡留时间，同时保证**有界**（不常驻轮询）。 */
const RECONCILE_ROUND_DELAY_MS = 180;
const RECONCILE_MAX_ROUNDS = 4;

/**
 * 收敛循环的**最短观测窗口**：即使前两轮就「相同」也不提前收工。
 * 慢机器上一次过渡可能久于两轮间隔，此时两次读数会**同为过渡前的值** —— 若不设这道下限，
 * 循环会拿着那个中间态提前收工，等于把「读一次就信」的毛病搬进收敛规则里。
 */
const RECONCILE_MIN_WINDOW_MS = 400;

const delay = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

function applyReadback(maximized: boolean, fullScreen: boolean): void {
  isMaximized.value = maximized;
  isFullScreen.value = fullScreen;
}

/**
 * 以主进程真值收敛本地状态（**唯一的同步校验入口**）。
 *
 * 收敛规则：**连续两次读数相同、且已跨过最短观测窗口**才收工。单次回读在 OS 过渡中途可能落在
 * 「过渡前」的值上（实测「全屏态下点最大化」的真值翻转耗时约 110ms，且窗口尺寸变化期间定时器会被
 * 拖慢），所以「读一次就信」会把过渡中间态当成终态写进去 —— 而这条路径上事件通道是哑的，
 * 写错就再也没人纠正。两次读数一致时，要么过渡已完成，要么本轮压根没发生过过渡。
 */
async function reconcileWindowState(): Promise<void> {
  if (!isElectron) return;
  const epoch = stateEpoch;
  const startedAt = Date.now();
  let previous: { maximized: boolean; fullScreen: boolean } | null = null;

  for (let round = 0; round < RECONCILE_MAX_ROUNDS; round += 1) {
    if (round > 0) {
      await delay(RECONCILE_ROUND_DELAY_MS);
      if (epoch !== stateEpoch) return;
    }
    const [maximized, fullScreen] = await Promise.all([
      window.okashi.windowIsMaximized(),
      window.okashi.windowIsFullscreen()
    ]);
    if (epoch !== stateEpoch) return;
    applyReadback(maximized, fullScreen);
    const stable = previous !== null && previous.maximized === maximized && previous.fullScreen === fullScreen;
    if (stable && Date.now() - startedAt >= RECONCILE_MIN_WINDOW_MS) return;
    previous = { maximized, fullScreen };
  }
}

/**
 * 排一次校验（合并突发动作）。**每一个**改状态或可能改状态的地方都要调它：
 * 变更原语之后、收到任一窗口状态事件之后、窗口 resize 之后、窗口重新获得焦点时。
 */
function scheduleReconcile(): void {
  if (!isElectron) return;
  if (reconcileTimer !== null) clearTimeout(reconcileTimer);
  reconcileTimer = window.setTimeout(() => {
    reconcileTimer = null;
    void reconcileWindowState();
  }, RECONCILE_DEBOUNCE_MS);
}

function cancelScheduledReconcile(): void {
  if (reconcileTimer !== null) clearTimeout(reconcileTimer);
  reconcileTimer = null;
}

/** 窗口尺寸变化：全屏 / 最大化的过渡必然改尺寸，而 resize 比 full-screen 事件更可靠。 */
function onWindowResize(): void {
  scheduleReconcile();
}

/** 窗口重新获得焦点：覆盖「OS 侧确实变了但没有对应事件」的角落（任务栏还原、贴靠等）。 */
function onWindowFocus(): void {
  scheduleReconcile();
}

const minimize = async () => {
  if (!isElectron) return;
  await window.okashi.windowMinimize();
};

/**
 * 最大化 / 还原。主进程侧是 **toggle 语义**，所以这里**不做本地预测**：真实结果由
 * `window-maximized-state` 事件确权，事件没来或来得不完整时由收敛循环兜底。
 * 三个变更原语（本函数 / `toggleFullscreen` / `exitFullScreen`）一律
 * 「乐观写或不写 → 打世代 → 排一次收敛」，同构，没有第四条写路径。
 */
const maximize = async (): Promise<void> => {
  if (!isElectron) return;
  bumpEpoch();
  // ⚠️ 必须在第一个 `await` **之前**：CSS 过渡要求 `transition-property` 在尺寸变化发生**之前**
  // 就已生效，等 `window-maximized-state` 事件回来再挂类已经晚了（见 `useShellResizeEasing` 的
  // `armShellEasing` 注释）。这里也是「状态即将改变」的唯一位置，全仓只有这三处需要提前布置。
  armShellEasing();
  await window.okashi.windowMaximize();
  scheduleReconcile();
};

// 用 invoke 返回的「意图值」而不是回读 `isFullScreen()`：Windows 上 setFullScreen 异步生效，
// 立刻回读会拿到旧值。若在等待期间已有事件或新的点击落盘，就让位给更新的那次
// —— 不拿预测值覆盖真值；预测错了由收敛循环兜底。
const toggleFullscreen = async (): Promise<void> => {
  if (!isElectron) return;
  const epoch = bumpEpoch();
  armShellEasing(); // 同 `maximize`：必须在 `await` 之前，否则过渡不会启动
  const next = await window.okashi.windowToggleFullscreen();
  if (epoch === stateEpoch) {
    isFullScreen.value = next;
  }
  scheduleReconcile();
};

/**
 * 幂等退出全屏的窗口控制原语（与 `toggleFullscreen` 对称）。
 *
 * ⚠️ **不要把它挂到任何面板的打开/关闭生命周期上**：全屏是纯用户态，面板的开关不得改变
 * 全屏状态。0.25.0–0.32.0 期间 `NowPlayingOverlay` 曾在退场回调里无条件调用本函数，导致
 * 「全屏下关面板 = 隐式退出全屏」。见 change-log/0.32.1.md。
 */
const exitFullScreen = async (): Promise<void> => {
  if (!isElectron) return;
  const epoch = bumpEpoch();
  armShellEasing(); // 同 `maximize`：必须在 `await` 之前，否则过渡不会启动
  await window.okashi.windowExitFullscreen();
  if (epoch === stateEpoch) {
    isFullScreen.value = false;
  }
  scheduleReconcile();
};

const close = async () => {
  if (!isElectron) return;
  if (!(await useTimelineEditGuard().confirmLeave('window-close'))) return;
  await window.okashi.windowClose();
};

function bumpEpoch(): number {
  stateEpoch += 1;
  return stateEpoch;
}

function subscribe(): void {
  // 纯浏览器模式（`dev:desktop:browser`）没有 `window.okashi`：桥调用一律跳过
  // （`scheduleReconcile` 自身也有 `isElectron` 守卫，两个 resize/focus 监听无害）。
  if (isElectron) {
    unsubscribeMaximized = window.okashi.onWindowMaximizedChange((maximized) => {
      bumpEpoch();
      isMaximized.value = maximized;
      // 最大化事件之后必须补校验：实测 Windows 上「全屏态下最大化」会**静默**退出全屏且不发
      // full-screen 事件，只处理事件值会让全屏那一维永远停在旧值上。
      scheduleReconcile();
    });
    unsubscribeFullScreen = window.okashi.onWindowFullscreenChange((fullScreen) => {
      bumpEpoch();
      isFullScreen.value = fullScreen;
      scheduleReconcile();
    });
  }
  window.addEventListener('resize', onWindowResize);
  window.addEventListener('focus', onWindowFocus);
}

function unsubscribe(): void {
  unsubscribeMaximized?.();
  unsubscribeFullScreen?.();
  window.removeEventListener('resize', onWindowResize);
  window.removeEventListener('focus', onWindowFocus);
  unsubscribeMaximized = null;
  unsubscribeFullScreen = null;
  cancelScheduledReconcile();
  // 让可能还在飞的那一轮校验立刻放弃（epoch 变了），避免卸载后再写状态。
  bumpEpoch();
}

function attach(): void {
  consumers += 1;
  if (consumers > 1) return;
  subscribe();
  // 基线校验：首个消费者挂载即与主进程对齐一次（面板是条件挂载的，重新挂载也走这里）。
  void reconcileWindowState();
}

function detach(): void {
  consumers = Math.max(0, consumers - 1);
  if (consumers === 0) unsubscribe();
}

export function useWindowControls() {
  onMounted(attach);
  onUnmounted(detach);

  return {
    isElectron,
    // 只读投影：状态只能经上面的变更原语写入；两栏都只是读者（写路径唯一才谈得上同步）。
    isMaximized: readonly(isMaximized),
    isFullScreen: readonly(isFullScreen),
    minimize,
    maximize,
    toggleFullscreen,
    exitFullScreen,
    close
  };
}
