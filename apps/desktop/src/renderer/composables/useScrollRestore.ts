import { onActivated, onBeforeUnmount, onDeactivated, ref, watch, type Ref } from 'vue';

/**
 * KeepAlive 只保实例，不保隐藏 DOM 的 scrollTop；浏览器把元素移入隐藏容器时会把滚动归零。
 * 这里在 deactivated 前记下位置，activated 后按 0/140/380ms 有界重试恢复。
 * 只用于路由顶层视图内的滚动容器（组件必须处于 KeepAlive 子树）。
 */
export function useScrollRestore(elementRef: Ref<HTMLElement | null>): void {
  const saved = ref(0);
  let inactive = false;
  let detach: (() => void) | null = null;

  const attach = () => {
    const element = elementRef.value;
    if (!element || detach) {
      return;
    }
    const onScroll = () => {
      if (!inactive) {
        saved.value = element.scrollTop;
      }
    };
    element.addEventListener('scroll', onScroll, { passive: true });
    detach = () => element.removeEventListener('scroll', onScroll);
  };

  const stop = () => {
    detach?.();
    detach = null;
  };

  const restore = () => {
    const target = saved.value;
    if (target <= 0) {
      return;
    }
    // 先同步写一次：KeepAlive 重新挂回时 DOM 与 scrollHeight 已就绪，
    // 同步恢复能避免「先画出顶部、下一帧再跳回」的闪动。
    const element = elementRef.value;
    if (element) {
      element.scrollTop = target;
      if (Math.abs(element.scrollTop - target) <= 1) {
        return;
      }
    }
    const delays = [0, 140, 380];
    const attempt = (index: number) => {
      const delay = delays[index];
      if (delay === undefined) {
        return;
      }
      window.setTimeout(() => {
        const current = elementRef.value;
        if (!current) {
          attempt(index + 1);
          return;
        }
        current.scrollTop = target;
        if (Math.abs(current.scrollTop - target) <= 1) {
          return;
        }
        attempt(index + 1);
      }, delay);
    };
    attempt(0);
  };

  watch(
    elementRef,
    () => {
      stop();
      attach();
    },
    { immediate: true }
  );

  onActivated(() => {
    inactive = false;
    attach();
    restore();
  });

  onDeactivated(() => {
    const element = elementRef.value;
    const current = element?.scrollTop ?? 0;
    if (current > 0 || saved.value === 0) {
      saved.value = current;
    }
    inactive = true;
    stop();
  });

  onBeforeUnmount(stop);
}
