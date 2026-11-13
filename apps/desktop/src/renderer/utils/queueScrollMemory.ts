/**
 * 全局播放面板队列列表没有 KeepAlive：切左栏页签、关闭面板都会销毁组件。
 * 这里按「队列世代 + 队列模式」记忆滚动位置；`renderLimit` 只对命中队列有意义
 * （曲目队列是全量虚拟列表，只消费 `scrollTop`）。队列被整体替换（revision 变化）时使用新 key，自然回到顶部。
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
