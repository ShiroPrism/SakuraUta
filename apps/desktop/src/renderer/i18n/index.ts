import { computed, ref } from 'vue';
import { createI18n } from 'vue-i18n';
import { isUiLocale, normalizeOsLocaleToUiLocale, type UiLocale } from '@shared/types/locale.js';
import en from './locales/en.js';
import ja from './locales/ja.js';
import zhCN, { type MessageSchema } from './locales/zh-CN.js';
import zhTW from './locales/zh-TW.js';

export type { MessageSchema };

export function getRendererSystemLocale(): string | undefined {
  return typeof navigator === 'undefined' ? undefined : navigator.language;
}

export function resolveRendererBootstrapLocale(osLocale: string | null | undefined): UiLocale {
  return normalizeOsLocaleToUiLocale(osLocale);
}

const bootstrapUiLocale = resolveRendererBootstrapLocale(getRendererSystemLocale());

export const i18n = createI18n({
  legacy: false,
  locale: bootstrapUiLocale,
  fallbackLocale: 'en',
  messages: {
    'zh-CN': zhCN,
    'zh-TW': zhTW,
    en,
    ja
  }
});

if (typeof document !== 'undefined') {
  document.documentElement.lang = bootstrapUiLocale;
}

// Single renderer-owned preference. Display projection helpers must read the
// effective computed below instead of duplicating locale/flag logic.
const simplifiedContentConversionPreference = ref(false);

export const convertSimplifiedContentToTraditional = computed(() => simplifiedContentConversionPreference.value);

export const shouldConvertSimplifiedContent = computed(
  () => getUiLocale() === 'zh-TW' && simplifiedContentConversionPreference.value
);

export function getUiLocale(): UiLocale {
  const locale = i18n.global.locale.value;
  return isUiLocale(locale) ? locale : resolveRendererBootstrapLocale(getRendererSystemLocale());
}

export function setUiLocale(locale: UiLocale): void {
  i18n.global.locale.value = locale;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

export function setConvertSimplifiedContentToTraditional(value: boolean): void {
  simplifiedContentConversionPreference.value = value;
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
