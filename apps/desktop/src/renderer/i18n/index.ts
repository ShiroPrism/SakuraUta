import { createI18n } from 'vue-i18n';
import type { UiLocale } from '@shared/types/locale.js';
import en from './locales/en.js';
import zhCN, { type MessageSchema } from './locales/zh-CN.js';

export type { MessageSchema };

export const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN' as UiLocale,
  fallbackLocale: 'zh-CN',
  messages: {
    'zh-CN': zhCN,
    en
  }
});

export function getUiLocale(): UiLocale {
  return i18n.global.locale.value === 'en' ? 'en' : 'zh-CN';
}

export function setUiLocale(locale: UiLocale): void {
  i18n.global.locale.value = locale;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

export function hasTranslation(key: string): boolean {
  return i18n.global.te(key);
}

export function t(key: string, params?: Record<string, string | number>): string {
  return params ? i18n.global.t(key, params) : i18n.global.t(key);
}

export function translateErrorCode(
  code: string | null | undefined,
  params?: Record<string, string | number> | null
): string | null {
  if (!code) {
    return null;
  }
  const key = `errors.${code}`;
  if (!hasTranslation(key)) {
    return null;
  }
  return t(key, params ?? undefined);
}
