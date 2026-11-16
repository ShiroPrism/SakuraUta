import { nextTick, onActivated, onDeactivated, watch, type Ref } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import type { SettingsSectionId } from '../components/settings/settingsSections.js';

const SECTION_SCROLL_SELECTOR = '[data-settings-section-scroll]';
const RESTORE_DELAYS = [0, 60, 180, 380] as const;

interface UseSettingsSectionScrollOptions {
  activeSection: Ref<SettingsSectionId>;
  containerRef: Ref<HTMLElement | null>;
}

/**
 * 设置页的分区滚动位置管理。
 *
 * 必须注册在 SettingsView 这一层：它是顶层 KeepAlive 直接缓存的组件。
 * 如果把 onActivated/onDeactivated 挂在滚动容器子组件上，分区切换不会可靠触发，
 * 返回分区时 scrollTop 会归零。
 */
export function useSettingsSectionScroll(options: UseSettingsSectionScrollOptions) {
  const positions = new Map<SettingsSectionId, number>();
  let detach: (() => void) | null = null;

  const currentElement = (): HTMLElement | null =>
    options.containerRef.value?.querySelector<HTMLElement>(SECTION_SCROLL_SELECTOR) ?? null;

  const save = (force = false) => {
    const element = currentElement();
    if (element && (force || !positions.has(options.activeSection.value) || element.scrollTop > 0)) {
      positions.set(options.activeSection.value, element.scrollTop);
    }
  };

  const syncScrollListener = () => {
    detach?.();
    detach = null;

    const element = currentElement();
    if (!element) {
      return;
    }
    const onScroll = () => {
      if (element.isConnected) {
        positions.set(options.activeSection.value, element.scrollTop);
      }
    };
    element.addEventListener('scroll', onScroll, { passive: true });
    detach = () => element.removeEventListener('scroll', onScroll);
  };

  const restore = (section: SettingsSectionId) => {
    const target = positions.get(section) ?? 0;
    for (const delay of RESTORE_DELAYS) {
      window.setTimeout(() => {
        if (options.activeSection.value !== section) {
          return;
        }
        const element = currentElement();
        if (element) {
          element.scrollTop = target;
        }
      }, delay);
    }
  };

  const selectSection = async (section: SettingsSectionId) => {
    if (section === options.activeSection.value) {
      return;
    }
    save(true);
    options.activeSection.value = section;
    await nextTick();
    restore(section);
  };

  watch([options.activeSection, options.containerRef], syncScrollListener, {
    immediate: true,
    flush: 'post'
  });

  // 顶层路由离开发生在 KeepAlive 隐藏 DOM 之前；这里读到的仍是真实 scrollTop。
  // 不能只依赖 onDeactivated：那时元素已被移出 DOM，scrollTop 可能已经归零。
  onBeforeRouteLeave(() => {
    save(true);
  });

  onActivated(() => {
    syncScrollListener();
    restore(options.activeSection.value);
  });
  onDeactivated(() => {
    const element = currentElement();
    if (element?.isConnected && element.scrollTop > 0) {
      positions.set(options.activeSection.value, element.scrollTop);
    }
    detach?.();
    detach = null;
  });

  return { selectSection };
}
