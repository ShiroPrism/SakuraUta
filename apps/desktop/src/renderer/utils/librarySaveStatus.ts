import { t } from '../i18n/index.js';

export interface LibrarySaveStatusInput {
  summary: string;
  isRebuilding: boolean;
  isIndexing: boolean;
  indexPending: boolean;
  indexDeferredReason: '' | 'dictionary-rebuild-required';
  isApplying: boolean;
  notice: string;
}

/**
 * 媒体库保存条的唯一状态文案优先级（ADR-0068 及 2026-12-12 修订）。
 *
 * 目录增删保持可编辑并会在后台自动排队下一轮增量索引，而「保存并索引」按钮在保存、
 * 防抖与增量索引期间保持加载禁用；「等待当前任务结束后自动索引」仍需独立于一次性 notice 可见；
 * 词典待重建的延迟索引则保留解释性 notice，避免只显示一条无上下文的排队提示。
 */
export function resolveLibrarySaveStatus(input: LibrarySaveStatusInput): string {
  if (input.isRebuilding) {
    return t('common.librarySave.rebuildingStatus');
  }
  if (input.isApplying) {
    return t('common.librarySave.applyingStatus');
  }
  if (input.isIndexing) {
    return t('common.librarySave.indexingStatus');
  }
  if (input.indexPending) {
    return input.indexDeferredReason === 'dictionary-rebuild-required' && input.notice
      ? input.notice
      : t('common.librarySave.pendingStatus');
  }
  if (input.notice) {
    return input.notice;
  }
  return input.summary;
}
