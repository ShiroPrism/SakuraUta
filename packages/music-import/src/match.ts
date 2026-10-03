/**
 * 标题/艺人归一化匹配（自旧分支 listen1_back_end f91fc6b 移植，逻辑原样，见 design.md §4）。
 *
 * 用于换源撞库：把「平台 A 的曲目」与「平台 B 的搜索结果」按归一化后的标题/艺人做包含匹配。
 */

/** 归一化：小写 + NFKC + 去空白 + 去标点（中英日混排）。 */
export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[!"#$%&'()*+,./:;<=>?@[\\\]^_`{|}~。，、；：！？（）【】《》「」『』・…—-]/g, '');
}

/**
 * 是否为同一首歌：
 * - 标题归一化后必须相等或互相包含（空标题直接判负）；
 * - 任一艺人一侧缺失时，标题命中即视为匹配（不做硬约束）；
 * - 两侧都有艺人时，艺人同样需相等或互相包含。
 */
export function isTrackMatch(tTitle: string, tArtist: string, cTitle: string, cArtist: string): boolean {
  const tT = normalizeForMatch(tTitle);
  const cT = normalizeForMatch(cTitle);
  if (!tT || !cT) return false;
  if (!(tT === cT || tT.includes(cT) || cT.includes(tT))) return false;

  const tA = normalizeForMatch(tArtist);
  const cA = normalizeForMatch(cArtist);
  if (!tA || !cA) return true; // 任一方缺失艺人不作硬约束
  return tA === cA || tA.includes(cA) || cA.includes(tA);
}
