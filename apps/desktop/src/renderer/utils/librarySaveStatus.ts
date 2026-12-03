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
 * 媒体库保存条的唯一状态文案优先级（ADR-0068）。
 *
 * 索引运行中允许继续保存，因此「等待当前任务结束后自动索引」必须独立于一次性 notice 可见；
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
