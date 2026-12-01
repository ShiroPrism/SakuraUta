import { WORD_STATS_EN_INITIALS, WORD_STATS_JA_INITIALS, WORD_STATS_KO_INITIALS } from '@okashi/core';

/**
 * 首字弹窗的视觉网格。
 *
 * 值全部来自 `@okashi/core` 的合法首字集合；这里只保留传统五十音的**位置**
 * （や/わ 行留空），避免弹窗维护第二份 46 音清单。
 */
const JA_ROW_INDEXES: ReadonlyArray<ReadonlyArray<number | null>> = [
  [0, 1, 2, 3, 4],
  [5, 6, 7, 8, 9],
  [10, 11, 12, 13, 14],
  [15, 16, 17, 18, 19],
  [20, 21, 22, 23, 24],
  [25, 26, 27, 28, 29],
  [30, 31, 32, 33, 34],
  [35, null, 36, null, 37],
  [38, 39, 40, 41, 42],
  [43, null, 44, null, 45]
];

export function buildJaInitialGrid(): Array<Array<string | null>> {
  return JA_ROW_INDEXES.map((row) =>
    row.map((index) => (index === null ? null : (WORD_STATS_JA_INITIALS[index] ?? null)))
  );
}

export function buildEnInitialGrid(): Array<Array<string | null>> {
  const rows: Array<Array<string | null>> = [];
  for (let index = 0; index < WORD_STATS_EN_INITIALS.length; index += 6) {
    rows.push([...WORD_STATS_EN_INITIALS.slice(index, index + 6)]);
  }
  return rows;
}

export function buildKoInitialGrid(): Array<Array<string | null>> {
  const rows: Array<Array<string | null>> = [];
  for (let index = 0; index < WORD_STATS_KO_INITIALS.length; index += 5) {
    rows.push([...WORD_STATS_KO_INITIALS.slice(index, index + 5)]);
  }
  return rows;
}
