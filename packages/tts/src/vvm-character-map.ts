/**
 * VVM 文件名 → 官方映射表中的角色 / 风格。
 *
 * 数据来自 `vvm-character-map.generated.ts`（README 生成物，无版本承诺）：
 * 状态判定永远不依赖这里；它只用于给用户看的标签，表外文件返回空。
 */

import { VVM_CHARACTER_MAP, type VvmCharacterStyleEntry } from './vvm-character-map.generated.js';

export function vvmStylesForFile(fileName: string): readonly VvmCharacterStyleEntry[] {
  return VVM_CHARACTER_MAP[fileName] ?? [];
}

/** 按表内首次出现顺序去重的角色名；表外文件返回空数组。 */
export function vvmCharactersForFile(fileName: string): string[] {
  const seen = new Set<string>();
  const characters: string[] = [];
  for (const entry of vvmStylesForFile(fileName)) {
    if (seen.has(entry.speaker)) {
      continue;
    }
    seen.add(entry.speaker);
    characters.push(entry.speaker);
  }
  return characters;
}
