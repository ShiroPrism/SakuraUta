/**
 * 是否为同一首歌（ADR-0043 决策 3.3：`isTrackMatch` 假阳性收紧）。
 *
 * 收紧前的规则是「标题互相包含 + 艺人互相包含，任一侧艺人缺失即放行」，实测产生三类误命中：
 * - **同曲不同歌手**：`artist` vs `otherartist` 因双向 `includes` 为 true；
 * - **副歌串 / tag / 乐器版**：`Peaky Peaky` vs `【shsk】peakypeaky`、`感谢祭day2 peaky peaky`、
 *   `Peaky Peaky-KAITO` 全部命中；
 * - **空艺人放行**：任一侧艺人缺失时任意同标题候选都命中。
 *
 * 现在的规则：
 * - 标题：归一化后**相等**，或一方是另一方的**前缀**（`startsWith`，覆盖 `Peaky Peaky (feat. X)` 这类
 *   后缀式变体，但不再让 `感谢祭day2 peaky peaky` 这类前缀污染命中）；
 * - 艺人：**任一侧缺失即判负**（原「缺失即放行」是假阳性的主要来源）；
 * - 艺人：归一化后相等，或一方是另一方的前缀（`Artist` vs `Artist (Band)` 仍命中，
 *   但 `artist` vs `otherartist` 不再命中）。
 *
 * 收紧的代价：确实存在「两端艺人都缺失」的真实同曲会漏命中。这类曲在换源场景下
 * 无法凭元数据确认同一性，漏掉比误配更安全（误配会把无关曲目标成可播）。
 */

/** 归一化：小写 + NFKC + 去空白 + 去标点（中英日混排）。 */
export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[!"#$%&'()*+,./:;<=>?@[\\\]^_`{|}~。，、；：！？（）【】《》「」『』・…—-]/g, '');
}

/** 标题命中：相等，或一方为另一方的前缀（不含后缀污染与任意包含）。 */
function titleMatches(tT: string, cT: string): boolean {
  return tT === cT || tT.startsWith(cT) || cT.startsWith(tT);
}

/** 艺人命中：相等或前缀；任一侧为空即不命中（原实现是「空即放行」）。 */
function artistMatches(tA: string, cA: string): boolean {
  if (!tA || !cA) return false;
  return tA === cA || tA.startsWith(cA) || cA.startsWith(tA);
}

/**
 * 是否为同一首歌：标题须相等或前缀命中**且**艺人须相等或前缀命中。
 * 两侧艺人任一缺失都判负 —— 见本文件顶部说明。
 */
export function isTrackMatch(tTitle: string, tArtist: string, cTitle: string, cArtist: string): boolean {
  const tT = normalizeForMatch(tTitle);
  const cT = normalizeForMatch(cTitle);
  if (!tT || !cT) return false;
  if (!titleMatches(tT, cT)) return false;

  return artistMatches(normalizeForMatch(tArtist), normalizeForMatch(cArtist));
}
