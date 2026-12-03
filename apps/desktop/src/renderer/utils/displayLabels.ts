/**
 * 渲染层共享展示文案与基础格式化映射（单一来源）。
 */
import { t } from '../i18n/index.js';

export type SupportedDisplayLanguage = 'ja' | 'en' | 'zh' | 'ko';

export function languageLabel(lang?: string | null, fallback = ''): string {
  if (!lang) {
    return fallback;
  }
  if (lang === 'ja' || lang === 'en' || lang === 'zh' || lang === 'ko') {
    return t(`common.languages.${lang}`);
  }
  return fallback;
}

export function platformLabel(provider: string): string {
  if (provider === 'netease' || provider === 'tencent' || provider === 'kuwo' || provider === 'kugou') {
    return t(`common.platforms.${provider}`);
  }
  return provider;
}

/** 网易云会员徽标统一展示口径（设置页与账号面板共用）。 */
export function neteaseVipBadgeLabel(vipType?: number | null): string {
  const value = vipType ?? 0;
  if (value >= 20) {
    return t('common.neteaseVip.svip');
  }
  if (value >= 10) {
    return t('common.neteaseVip.vip');
  }
  if (value > 0) {
    return t('common.neteaseVip.member');
  }
  return '';
}

/** 字节数 → 可读文件大小（1024 进制、带空格单位）。 */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '—';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** 各朗读入口共用的语音引擎提示文案。 */
export function ttsDisconnectedHint(): string {
  return t('common.tts.disconnectedHint');
}

export function ttsStopLabel(): string {
  return t('common.tts.stop');
}
