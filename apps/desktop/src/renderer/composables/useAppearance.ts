import { ref, watch } from 'vue';

export type ThemeMode = 'dark' | 'light';
export type NowPlayingOpenAnimation = 'dock-morph' | 'editorial-split';

/**
 * 主题底色 —— `frame: false` 窗口在尺寸过渡期露出的区域由**主进程**的窗口 `backgroundColor`
 * 填充，主进程不知道主题，所以这里把当前主题的底色交给它（R2）。
 *
 * ⚠️ **这两个值与 `App.vue` 主题块里的 `--ok-base` 是同一份事实**（暗 `#111113` / 亮 `#fafafa`），
 * 改一处必须同步改另一处；`scripts/probe-35-window-resize.mjs` 的 AC3 会拿页面实时读到的
 * `--ok-base` 与主进程回读值对拍，两处一旦漂移探针会直接变红。
 */
const THEME_BASE_COLOR: Record<ThemeMode, string> = {
  dark: '#111113',
  light: '#fafafa'
};

/**
 * 外观状态：主题模式与 `<html data-theme>` 同步。
 *
 * 只持有状态与派生，不碰 localStorage——读写见 useUiPreferences。
 * `<html>` 上的 data-theme 是 Teleport 到 body 的浮层继承 CSS 变量的前提。
 */
export function useAppearance() {
  const themeMode = ref<ThemeMode>('light');
  const nowPlayingOpenAnimation = ref<NowPlayingOpenAnimation>('dock-morph');

  // Propagate theme to <html> so Teleport-ed elements (portals to body) inherit CSS vars,
  // and hand the matching base color to the main process (window backgroundColor, see R2).
  watch(
    themeMode,
    (mode) => {
      document.documentElement.dataset.theme = mode;
      // `window.okashi` 只在 Electron 里存在（`dev:desktop:browser` 直接开 vite 时没有），故可选链。
      void window.okashi?.windowSetBackgroundColor?.(THEME_BASE_COLOR[mode]);
    },
    { immediate: true }
  );

  return {
    themeMode,
    nowPlayingOpenAnimation
  };
}
