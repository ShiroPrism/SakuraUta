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
    return '正在后台重建索引，完成后列表会自动刷新…';
  }
  if (input.isApplying) {
    return '正在保存目录…';
  }
  if (input.isIndexing) {
    return '正在索引…';
  }
  if (input.indexPending) {
    return input.indexDeferredReason === 'dictionary-rebuild-required' && input.notice
      ? input.notice
      : '已保存，等待当前任务结束后自动索引…';
  }
  if (input.notice) {
    return input.notice;
  }
  return input.summary;
}
