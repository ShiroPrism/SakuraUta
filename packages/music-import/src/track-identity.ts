/**
 * 跨平台同曲判定的新口径（ADR-0044 决策 3）：**Vocal 异名对齐 + 艺人集合有交集 + 时长校验**。
 *
 * ⚠️ **为什么与 `match.ts` 并存而不改它**：`isTrackMatch` 是 ADR-0043 决策 3.3 的
 * **假阳性修复产物**，其「艺人整串相等/前缀」口径有反向用例钉住。本模块服务的是
 * **另一个场景**（跨平台路由），需要的是不同的取舍：外部平台的 Vocal 署名是中文、
 * 网易云是日文，且多艺人排列顺序不稳定—— 这两条都不是「匹配放宽」能解决的，
 * 而是「同一性判据不同」。改 `isTrackMatch` 会连带放松换源路径的假阳性防线。
 *
 * 三条判据的关系（缺一不可）：
 * 1. **标题严格**：相等或前缀（复用 `match.ts` 的归一化与前缀规则）。**不放宽** ——
 *    放宽会引入副歌串 / tag / 乐器版误配（ADR-0043 记录的三类假阳性）。
 * 2. **艺人集合有交集**：逐个比对，顺序无关。来源侧先做 Vocal 异名对齐。
 * 3. **时长差异 < `DURATION_TOLERANCE`**：作为**否决项**而非加分项。它是防假阳性的
 *    最强闸门（两侧时长来源互不相干，同时对上标题与艺人的概率极低），且两源均有时长、零成本。
 *
 * ⚠️ **单位陷阱（实测踩过）**：网易云搜索结果的 `dt` 是**毫秒**（实测 `dt=156972`
 * 表示 157 秒）。当秒用会让码率算成 1kbps，进而把完整性判定全部带偏
 * （本轮实测首版就因此只得到 33% 命中）。故本模块显式区分两个字段名。
 */

import { normalizeForMatch } from './match.js';

/**
 * Vocal 署名的**中日异名对照**（源侧名字 → 目标侧名字）。
 *
 * 只收实测中真实出现的对照，**刻意不做宽泛模糊匹配**（如罗马音→假名转换）：
 * 无法枚举，且必然重新引入 ADR-0043 决策 3.3 记录的假阳性。新增条目须附实测依据
 * （哪个平台、哪首歌）。
 *
 * ⚠️ **两类异名，性质相同**：
 * ① Vocal 署名：QQ 用中文（`初音未来`），网易云用日文（`初音ミク`）。
 *② **同一人的跨语言写法**：QQ 用 `若林直美`（本名），网易云用 `中島美嘉`（艺名，
 *    且可能是cover 原唱而 QQ 记的是翻唱者）。实测：`桜色舞うころ` 这首两侧标题与
 *   时长（差 0.2%）都对得上，**只因艺人写法不同被判负**。
 */
const VOCAL_ALIAS: Readonly<Record<string, string>> = {
  // ① Vocal 署名
  初音未来: '初音ミク',
  镜音铃: '鏡音リン',
  // ② 同一人的跨语言写法（实测 `桜色舞うころ` 卡在这里）
  若林直美: '中島美嘉'
};

/** 时长差异容忍上限。低于 5% 视为同一首的时长差；高于则判负。 */
export const DURATION_TOLERANCE = 0.05;

/**
 * 把艺人在归一化后对齐到目标侧形态（应用 Vocal 异名对照）。
 *
 * 处理两种实测形态：
 * 1. **纯中文名**：`初音未来` → 查表映射为 `初音ミク`。
 * 2. **中日名并列**：`初音未来 (初音ミク)` 归一化后是 `初音未来初音ミク`。这类
 *    无法整体映射，改为**先映射再拆分**：把对照表的日文名当作分隔标记，从串里
 *    切出各段，使「中文名」「日文名」成为两个独立艺人。
 *
 * ⚠️ 拆分是**按对照表里的已知日文名**切的，不是按字符类型猜边界 —— 后者会把
 * 正常艺人名切碎。
 */
function alignArtists(artists: readonly string[]): string[] {
  // 对照表的目标侧名字（归一化后），用作拆分标记。
  const targets = Object.values(VOCAL_ALIAS)
    .map((v) => normalizeForMatch(v))
    .filter(Boolean);

  const aligned: string[] = [];
  for (const artist of artists) {
    const normalized = normalizeForMatch(artist);
    if (!normalized) continue;

    // 逐个对照候选：整名命中即映射为日文名。
    let mapped: string | null = null;
    for (const [from, to] of Object.entries(VOCAL_ALIAS)) {
      if (normalizeForMatch(from) === normalized) {
        mapped = normalizeForMatch(to);
        break;
      }
    }
    if (mapped) {
      aligned.push(mapped);
      continue;
    }

    // 拆出串中出现的已知日文名（可多个），剩余部分作为独立艺人保留。
    let rest = normalized;
    const foundTargets: string[] = [];
    for (const target of targets) {
      if (rest.includes(target)) {
        foundTargets.push(target);
        rest = rest.split(target).join('');
      }
    }
    if (foundTargets.length === 0) {
      aligned.push(normalized);
      continue;
    }
    if (rest) aligned.push(rest);
    aligned.push(...foundTargets);
  }
  return aligned;
}

/**
 * 单个艺人名是否同命中：相等或互为前缀（沿用 ADR-0043 的口径）。
 *
 * ⚠️ **刻意不加「子串包含」兜底**：`初音未来 (初音ミク)` 归一化后为 `初音未来初音ミク`，
 * 与 `初音ミク` 确是包含关系，但**子串判定会把 `artist` 与 `otherartist` 判同**
 * （实测：`artist` ⊂ `otherartist`），正是 ADR-0043 决策 3.3 记录的第一类假阳性。
 * 「QQ 侧 Vocal 艺人把中日名并列在括号里」这一形态，由 `alignArtists` 的
 * **逐段拆分**处理，而不是靠放宽匹配规则。
 */
function singleArtistMatches(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a === b || a.startsWith(b) || b.startsWith(a);
}

/** 艺人集合是否有交集（顺序无关）。任一侧为空即判负 —— 沿用 ADR-0043「缺失即放行是假阳性主因」。 */
function artistSetsOverlap(source: readonly string[], candidate: readonly string[]): boolean {
  if (source.length === 0 || candidate.length === 0) return false;
  return source.some((a) => candidate.some((b) => singleArtistMatches(a, b)));
}

/** 标题命中：相等或互为前缀（**不放宽**，与 ADR-0043 同口径）。 */
function titleStrictlyMatches(sourceTitle: string, candidateTitle: string): boolean {
  const s = normalizeForMatch(sourceTitle);
  const c = normalizeForMatch(candidateTitle);
  if (!s || !c) return false;
  return s === c || s.startsWith(c) || c.startsWith(s);
}

/**
 * 时长是否在容忍范围内。
 *
 * ⚠️ **两侧单位必须一致**，本函数不负责换算 —— 调用方用不同的字段名（`durationSec` /
 * `durationMs`）表达，意图就是让单位错误在编译期或review 期暴露，而不是在这里被静默吸收。
 *
 * 任一侧缺失或非正数 ⇒ **判负**：无法确认时长时不能声称同曲。
 */
function durationsAgree(sourceSec: number, candidateSec: number): boolean {
  if (!Number.isFinite(sourceSec) || !Number.isFinite(candidateSec)) return false;
  if (sourceSec <= 0 || candidateSec <= 0) return false;
  const diff = Math.abs(sourceSec - candidateSec) / Math.max(sourceSec, candidateSec);
  return diff < DURATION_TOLERANCE;
}

/** 来源侧曲目（外部平台读到的元数据）。时长单位**秒**。 */
export interface IdentitySource {
  title: string;
  artists: readonly string[];
  /** 标称时长，**秒**（QQ `interval` / 酷我 `duration` 均为秒）。 */
  durationSec: number;
}

/** 候选侧曲目（通常来自网易云搜索）。 */
export interface IdentityCandidate {
  title: string;
  artists: readonly string[];
  /** 候选时长。**毫秒**（网易云 `dt`）⇒ 比对前须除以 1000，见 `msToSec`。 */
  durationMs: number;
}

/** 毫秒 → 秒。未定义值原样透传，让 `durationsAgree` 判负而非误算。 */
export function msToSec(ms: number | undefined): number {
  return typeof ms === 'number' ? ms / 1000 : Number.NaN;
}

/**
 * 是否为同一首歌（ADR-0044 口径）。
 *
 * 三条判据全部满足才为同曲：标题严格命中、艺人集合有交集、时长差异在容忍内。
 *
 * @param source 来源侧（外部平台元数据，时长为秒）
 * @param candidate 候选侧（网易云搜索结果，时长为毫秒）
 */
export function matchTrackIdentity(source: IdentitySource, candidate: IdentityCandidate): boolean {
  if (!titleStrictlyMatches(source.title, candidate.title)) return false;

  const sourceArtists = alignArtists(source.artists);
  const candidateArtists = candidate.artists.map((a) => normalizeForMatch(a)).filter(Boolean);
  if (!artistSetsOverlap(sourceArtists, candidateArtists)) return false;

  return durationsAgree(source.durationSec, msToSec(candidate.durationMs));
}
