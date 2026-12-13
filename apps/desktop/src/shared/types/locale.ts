export const UI_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja'] as const;

export type UiLocale = (typeof UI_LOCALES)[number];

export function isUiLocale(value: unknown): value is UiLocale {
  return UI_LOCALES.includes(value as UiLocale);
}

export function normalizeOsLocaleToUiLocale(osLocale: string | null | undefined): UiLocale {
  const trimmed = typeof osLocale === 'string' ? osLocale.trim() : '';
  if (!trimmed) {
    return 'en';
  }

  const parts = trimmed.toLowerCase().replaceAll('_', '-').split('-');
  if (parts[0] === 'ja') {
    return 'ja';
  }
  if (parts[0] !== 'zh') {
    return 'en';
  }

  // Explicit script/region markers take precedence. Generic `zh` keeps the existing
  // Simplified Chinese default, while Traditional-language regions map to zh-TW.
  if (parts.includes('hant')) {
    return 'zh-TW';
  }
  if (parts.includes('hans')) {
    return 'zh-CN';
  }
  if (parts.some((part) => part === 'tw' || part === 'hk' || part === 'mo')) {
    return 'zh-TW';
  }
  return 'zh-CN';
}

export interface UiSettingsPatch {
  locale?: UiLocale;
  convertSimplifiedContentToTraditional?: boolean;
}

export interface UiSettings {
  locale: UiLocale;
  convertSimplifiedContentToTraditional: boolean;
}
