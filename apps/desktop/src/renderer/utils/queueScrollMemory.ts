/**
 * 全局播放面板队列列表没有 KeepAlive：切左栏页签、关闭面板都会销毁组件。
 * 这里按「队列世代 + 队列模式」记忆滚动位置；`renderLimit` 只对命中队列有意义
 * （曲目队列是全量虚拟列表，只消费 `scrollTop`）。队列被整体替换（revision 变化）时使用新 key，
 * 不沿用旧队列位置 —— 落位规则见 `resolveQueueInitialScroll`。
 */
export interface QueueScrollSnapshot {
  scrollTop: number;
  renderLimit: number;
}

const memory = new Map<string, QueueScrollSnapshot>();
const MAX_ENTRIES = 20;

export function readQueueScroll(key: string): QueueScrollSnapshot | null {
  return memory.get(key) ?? null;
}

export function writeQueueScroll(key: string, snapshot: QueueScrollSnapshot): void {
  memory.set(key, {
    scrollTop: Math.max(0, snapshot.scrollTop),
    renderLimit: Math.max(0, snapshot.renderLimit)
  });
  while (memory.size > MAX_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    memory.delete(oldest);
  }
}

/**
 * 队列列表每次挂载 / 换队列（`queueRevision + queueMode`）后的首屏落位决策。
 *
 * - `snapshot`：当前世代 + 模式有快照（切页签 / 关面板重开），恢复位置；`renderLimit` 只给命中队列。
 * - `center`：无快照但有当前项（首次打开、队列整体替换），定位当前项 —— **不是回顶**。旧实现
 *   在无快照时统一 `restoreScroll(0)` 走 `nextTick`，排在 `onMounted` 的自动居中之后，把当前项顶回顶部
 *   （hits 第 100 个「入队播放」首开即可复现）。
 * - `top`：无快照且没有当前项（`currentIndex = -1`），回顶。
 */
export type QueueInitialScroll =
  { kind: 'snapshot'; scrollTop: number; renderLimit: number } | { kind: 'center'; index: number } | { kind: 'top' };

export function resolveQueueInitialScroll(input: {
  snapshot: QueueScrollSnapshot | null;
  currentIndex: number;
}): QueueInitialScroll {
  const { snapshot, currentIndex } = input;
  if (snapshot) {
    return { kind: 'snapshot', scrollTop: snapshot.scrollTop, renderLimit: snapshot.renderLimit };
  }
  if (Number.isInteger(currentIndex) && currentIndex >= 0) {
    return { kind: 'center', index: currentIndex };
  }
  return { kind: 'top' };
}
