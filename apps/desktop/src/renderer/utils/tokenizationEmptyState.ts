import type { TokenizationEmptyState } from '../types/ui.js';

export interface TokenizationEmptyStateInput {
  hasPlayingSong: boolean;
  isLyricsLoading: boolean;
  hasLyrics: boolean;
  hasCurrentLine: boolean;
}

/**
 * 分词面板空态的唯一判定口径。
 *
 * 「有歌但没有当前歌词句」与「当前句没有词元」是两种不同状态：前者不能继续展示
 * 上一句 / 上一首的词元，后者才是正常的纯文本降级。该顺序同时覆盖切歌前奏、
 * 歌词加载与空曲目。
 */
export function resolveTokenizationEmptyState(input: TokenizationEmptyStateInput): TokenizationEmptyState {
  if (!input.hasPlayingSong) {
    return 'no-song';
  }
  if (input.isLyricsLoading) {
    return 'lyrics-loading';
  }
  if (!input.hasLyrics) {
    return 'no-lyrics';
  }
  if (!input.hasCurrentLine) {
    return 'waiting-line';
  }
  return 'no-tokens';
}
