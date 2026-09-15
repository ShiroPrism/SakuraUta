import { computed, ref, watch, type Ref } from 'vue';

/**
 * 背景模式枚举。
 *
 * ADR-0012 移除装饰渐变后，原 'gradient' 分支只剩「无封面图 → 纯色底」一种含义，
 * 枚举值随之更名 'flat'（localStorage 里旧的 'gradient' 在加载处一并归一到 'flat'）。
 */
export type BackgroundMode = 'album-cover' | 'flat';
export type ThemeMode = 'dark' | 'light';

// ADR-0012: decorative gradient backgrounds (radial glow spots + diagonal base gradient) were removed.
// The flat page background comes from the `--ok-base` token; only the album-cover image branch remains.
const FLAT_BACKGROUND = 'none';

interface UseAppearanceOptions {
  playingSongId: Ref<string>;
}

/**
 * 外观状态：主题、背景模式与模糊强度、背景图层样式，以及 `<html data-theme>` 同步。
 *
 * 只持有状态与派生，不碰 localStorage——读写与旧格式迁移见 useUiPreferences。
 * `<html>` 上的 data-theme 是 Teleport 到 body 的浮层继承 CSS 变量的前提。
 */
export function useAppearance(options: UseAppearanceOptions) {
  const themeMode = ref<ThemeMode>('dark');
  const backgroundMode = ref<BackgroundMode>('album-cover');
  const backgroundBlur = ref(18);
  const backgroundImage = ref(FLAT_BACKGROUND);

  const refreshBackgroundImage = () => {
    if (backgroundMode.value === 'album-cover' && options.playingSongId.value) {
      backgroundImage.value = `url("http://localhost:3001/api/cover-file?songId=${encodeURIComponent(options.playingSongId.value)}")`;
      return;
    }
    // Flat single-color background: the visible color comes from the --ok-base token.
    backgroundImage.value = FLAT_BACKGROUND;
  };

  const backgroundLayerKey = computed(
    () => `${themeMode.value}:${backgroundMode.value}:${options.playingSongId.value || 'none'}`
  );

  const backgroundLayerStyle = computed(() => {
    return {
      backgroundImage: backgroundImage.value,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
      filter: `blur(${backgroundBlur.value}px)`,
      transform: 'scale(1.08)'
    };
  });

  watch(
    [themeMode, backgroundMode, options.playingSongId],
    () => {
      refreshBackgroundImage();
    },
    { immediate: true }
  );

  // Propagate theme to <html> so Teleport-ed elements (portals to body) inherit CSS vars
  watch(
    themeMode,
    (mode) => {
      document.documentElement.dataset.theme = mode;
    },
    { immediate: true }
  );

  return {
    themeMode,
    backgroundMode,
    backgroundBlur,
    backgroundLayerKey,
    backgroundLayerStyle
  };
}
