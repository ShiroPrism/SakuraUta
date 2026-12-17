import type { AnkiWordLookupResult } from '@shared/types/anki.js';

export type AnkiWordLookupMode = 'checking' | 'unknown' | 'new' | 'append' | 'append-full' | 'skip' | 'allow-existing';

/**
 * 把预查结果收敛成弹窗交互状态。
 *
 * 只有 AnkiConnect 明确返回“已有词条 + append”时才进入追加态；
 * 检查中或预查失败都保持未知态，不能猜测已有词条后隐藏新词选项。
 */
export function resolveAnkiWordLookupMode(result: AnkiWordLookupResult | null, loading: boolean): AnkiWordLookupMode {
  if (loading) {
    return 'checking';
  }
  if (!result || result.status !== 'ok') {
    return 'unknown';
  }
  const existing = result.existing;
  if (!existing) {
    return 'new';
  }
  const policy = result.duplicatePolicy ?? 'skip';
  if (policy === 'allow') {
    return 'allow-existing';
  }
  if (policy === 'append') {
    return existing.emptySlotCount > 0 && existing.emptySlotIndex !== null ? 'append' : 'append-full';
  }
  return 'skip';
}

export function showsNewWordOptions(mode: AnkiWordLookupMode): boolean {
  return mode === 'new' || mode === 'allow-existing' || mode === 'unknown';
}

export function canSubmitForWordLookupMode(mode: AnkiWordLookupMode): boolean {
  return mode !== 'checking' && mode !== 'append-full' && mode !== 'skip';
}

export function requiresWordDefinitionForMode(mode: AnkiWordLookupMode): boolean {
  return mode === 'new' || mode === 'allow-existing';
}
