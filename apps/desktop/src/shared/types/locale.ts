export const UI_LOCALES = ['zh-CN', 'en'] as const;

export type UiLocale = (typeof UI_LOCALES)[number];

export function isUiLocale(value: unknown): value is UiLocale {
  return value === 'zh-CN' || value === 'en';
}

export function normalizeOsLocaleToUiLocale(osLocale: string | null | undefined): UiLocale {
  const trimmed = typeof osLocale === 'string' ? osLocale.trim() : '';
  if (!trimmed) {
    return 'zh-CN';
  }
  return /^zh(?:\b|[-_])/i.test(trimmed) ? 'zh-CN' : 'en';
}

export interface UiSettingsPatch {
  locale?: UiLocale;
}
