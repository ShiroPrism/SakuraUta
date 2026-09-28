import { onMounted, onUnmounted, readonly, ref } from 'vue';

/**
 * 外壳「离散尺寸跳变」的过渡窗口开关（0.35.0 / R3 / `DESIGN.md` §6 例外 4 / ADR-0036）。
 *
 * 解决的问题：最大化 / 还原 / 进出全屏是**离散**的尺寸跳变 —— 窗口边框一步到位、内部内容瞬变，
 * 观感比拖拽更突兀；而**拖拽连续缩放必须跟手**（内容慢于光标 = 橡皮筋感，比跳变更差）。
 * 所以缓动不能做在尺寸自身上（那会连拖拽一起缓动），做法是给**根容器**挂一个类，
 * **只有带类时才声明** `width` / `height` 过渡：
 * - 带类 = 处于「过渡窗口」内 ⇒ 离散跳变获得一次 `--ok-motion-base` / `--ok-ease` 缓动；
 * - 不带类 = 默认态（含拖拽缩放全程）⇒ 根容器没有尺寸过渡声明 ⇒ 内容始终与光标**同帧**，
 *   这条路径**天然**没有动画，不需要在 resize 里做任何判断。
 *
 * ⚠️ 触发信号必须是**离散事件**（`window-maximized-state` / `window-fullscreen-state`）：
 * **不得**监听 `resize` 去启发式推断「这是不是拖拽」—— 判不准；而最大化 / 全屏是现成的精确信号，
 * 通道也早已存在（`preload.ts` 的 `onWindowMaximizedChange` / `onWindowFullscreenChange`）。
 *
 * ⚠️ 状态留在**模块作用域**，不要退回「每次调用各建一份 ref」的工厂写法 —— 理由与
 * `useWindowControls` 完全相同（见那里的长注释）：一旦将来出现第二个消费者，两份副本必然分叉。
 *
 * ⚠️ 这个开关**不是**窗口状态，不要塞进 `useWindowControls`：那条链路上有「以主进程真值收敛」的
 * 轮数 / 最短观测窗口 / 世代守卫（0.32.2 的既定机制），本开关只消费它的**事件**，不参与那套收敛。
 */
const shellEasing = ref(false);

/** 消费者数量：首个挂载时订阅，最后一个卸载时退订（与 `useWindowControls` 同构）。 */
let consumers = 0;
let unsubscribeMaximized: (() => void) | null = null;
let unsubscribeFullScreen: (() => void) | null = null;

/** 收尾定时器。**不用** `setInterval` / 常驻轮询：一次跳变只产生一个 `setTimeout`。 */
let clearTimer: number | null = null;

/**
 * 收尾余量：比 token 多留一点再摘类，避开「缓动的最后一帧还在跑、类已经被摘掉」这种边界竞态
 * （摘类会让 `transition-property` 立刻回到「无声明」，几何在极端情况下可能被截断成瞬变）。
 */
const EASING_TAIL_MS = 80;

/** 读不到 `--ok-motion-base` 时的兜底值（与 `App.vue` 的 token 默认值一致）。 */
const FALLBACK_BASE_MS = 200;

/** 浏览器里直接开 vite（`dev:desktop:browser`）时 `window.okashi` 不存在 ⇒ 一律可选链，别让它抛。 */
const isElectron = typeof window !== 'undefined' && Boolean(window.okashi?.windowMaximize);

/**
 * 读 `--ok-motion-base` 的实际值（走 token ⇒ `prefers-reduced-motion: reduce` 下是 0.01ms，
 * 过渡窗口随之缩到几乎为 0，等效于无动画，不需要额外分支）。
 */
function readMotionBaseMs(): number {
  if (typeof document === 'undefined') return FALLBACK_BASE_MS;
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--ok-motion-base').trim();
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return FALLBACK_BASE_MS;
  return raw.endsWith('ms') ? value : value * 1000;
}

/** 开一次过渡窗口：置真 → 等 `--ok-motion-base` + 余量 → 置假。连续跳变时以最后一次为准。 */
function openEasingWindow(): void {
  shellEasing.value = true;
  if (clearTimer !== null) window.clearTimeout(clearTimer);
  clearTimer = window.setTimeout(() => {
    clearTimer = null;
    shellEasing.value = false;
  }, readMotionBaseMs() + EASING_TAIL_MS);
}

function subscribe(): void {
  if (!isElectron) return;
  // 事件本身只有一个用途：开一次过渡窗口。载荷（当前是否最大化 / 全屏）不参与判断 ——
  // 进入与退出都是离散跳变，都要缓动。
  unsubscribeMaximized = window.okashi.onWindowMaximizedChange(() => openEasingWindow());
  unsubscribeFullScreen = window.okashi.onWindowFullscreenChange(() => openEasingWindow());
}

function unsubscribe(): void {
  unsubscribeMaximized?.();
  unsubscribeFullScreen?.();
  unsubscribeMaximized = null;
  unsubscribeFullScreen = null;
  // 退订时清干净：留着定时器会让已卸载的组件状态继续被写，留着类会让根容器永久声明尺寸过渡。
  if (clearTimer !== null) {
    window.clearTimeout(clearTimer);
    clearTimer = null;
  }
  shellEasing.value = false;
}

function attach(): void {
  consumers += 1;
  if (consumers > 1) return;
  subscribe();
}

function detach(): void {
  consumers = Math.max(0, consumers - 1);
  if (consumers === 0) unsubscribe();
}

export function useShellResizeEasing() {
  onMounted(attach);
  onUnmounted(detach);

  return {
    // 只读投影：可写入口只有上面的两个离散事件，消费者（`App.vue` 根容器）只是读者。
    shellEasing: readonly(shellEasing)
  };
}

/**
 * **提前布置**过渡窗口 —— 必须在**尺寸变化发生之前**调用。
 *
 * ⚠️ 为什么需要它（0.35.0 实测发现的机制约束）：CSS 过渡只在「`transition-property` 已在
 * **上一次样式重算**中生效」时才会启动。而 `window-maximized-state` 是**窗口已经变大之后**
 * 主进程才推过来的事件 —— 等它到达时视口早已改变，那时再挂类，`width`/`height` 的
 * 「变化前后」两个值已经跨过了同一次重算 ⇒ **过渡不会启动**，缓动等于没做。
 *
 * 所以：**由我们自己发起**的那几条路径（`useWindowControls` 的三个变更原语：最大化 / 全屏切换 /
 * 退全屏 —— 那里是「状态即将改变」的唯一位置）必须在 `invoke` **之前**先把类挂上。
 * 与 `DESIGN.md §6` 例外 4 边界⑤ / ADR-0036 已知债 §5 / `change-log/0.35.0.md` 是**同一条**陈述。
 *
 * OS 侧发起的跳变（Win+↑、贴靠、双击标题栏、系统手势）**无法**提前布置 —— 那些路径上
 * 事件仍会挂类，但**不保证**有缓动（大概率不会启动）。这是本机制的已知边界，不要假装它成立。
 */
export function armShellEasing(): void {
  if (typeof window === 'undefined') return;
  openEasingWindow();
}
