/**
 * 兼容入口：旧调用方仍可用 `tokenizeEnglish`，实际实现只有 `english-analyzer`。
 * 不要再在此文件维护第二套英语切分。
 */

import type { Token } from './index.js';
import { analyzeEnglish } from './english-analyzer.js';

export function tokenizeEnglish(text: string): Token[] {
  return analyzeEnglish(text);
}
