/**
 * 搜索召回候选编排 —— **单一实现**（ADR-0039 / 审计 A-03 收敛，09-30-search-recall-single）。
 *
 * 桌面端（`apps/desktop/src/main/services/searchEngine.ts`）与 CLI（`packages/cli`
 * 的 `handleSearch`）曾各持一份分层候选编排，且已真实分叉。本模块是两者收敛后的
 * 唯一编排；两侧的**分歧以 flag 组合固化**（见 `SEARCH_CANDIDATE_PRESETS`），
 * 不做裁决 —— `change-log/0.3.0.md`（刻意移除動詞変形）与 `change-log/0.9.0.md`
 * （分层预算含動詞変形）互相矛盾，说明该决策从未被干净做过，裁决需要产品判断。
 *
 * ## 为什么落在 nlp 而不是 packages/search
 *
 * ADR-0017:30 明确拒绝把 `@okashi/nlp` 拉进查询层（会把 Lindera native 绑定
 * 拖进 `packages/search` 与它的单测）。nlp 本来就拥有全部变体原语与
 * `analyzeForSearch`，编排放在原语旁边是最自然的内聚。
 *
 * ## 层序（顺序是可观察行为，不得调整）
 *
 * 调用方会 `slice(0, SEARCH_CANDIDATE_BUDGET)`，所以**插入序决定超预算时谁存活**。
 * 本实现的层序逐位复现两侧收敛前的候选数组，由 golden 门禁
 * `tests/check-search-recall.mjs`（`pnpm check:search-recall`）钉住：
 *
 * - L1 词形层：归一化形态（originalWord → normalizedWord → hiraganaWord，
 *   最后一个**仅当 ≠ normalizedWord** 才入列）→ 对 forms 快照逐个补假名脚本变体
 *   （かわいい ↔ カワイイ，非递归）→ 可选動詞変形（`isLikelyJapaneseText` 闸门）。
 * - L2 token 层：双路来源 `[analyzed, routed]`（jaPath 非空取 jaPath）；每路内
 *   逐 token `base → surface(可选) → 動詞変形(可选)`，token 循环外、source 循环内
 *   补 `expandReadingCandidates`（跨形召回 可愛い ↔ かわいい ↔ カワイイ）。
 * - L3 汉字变体层：对累加器**快照**中含汉字的种子做 `expandKanjiVariants`
 *   （跨输入法互搜 铁/鐵/鉄；depth-2 闭合、上限 12 在原语内）。
 *
 * 去重 = 插入序首次出现（两侧历史实现 desktop 用 Set、CLI 用 seen+array，语义相同；
 * 所有入列值都 trim、空串跳过）。
 *
 * ## 预算截断归调用方（刻意不进 builder）
 *
 * builder 返回**未截断**的完整列表。desktop 正常路径与 CLI 在各自调用点
 * `slice(0, SEARCH_CANDIDATE_BUDGET)`；而 desktop 的「整词优先早退」路径把
 * `wordLayer` **整个不截断**地交给 searchAny、且**刻意不带 primaryTerm**
 * （换了排序键）—— 两条都是既有行为，别顺手"修"。若把截断塞进 builder，
 * 早退路径会被静默改变。（design.md §6 的 `wordLayerOnly` 草案 flag 因此没有落地：
 * 结果恒带 `wordLayer` 字段即可让早退路径只消费 L1，还避免早退判定前二次分析的
 * worker 往返。）
 */

import { isRecallContentPos } from '@okashi/core';
import { expandJapaneseVerbForms, type Token } from './index.js';
import { analyzeEnglish } from './english-analyzer.js';
import { expandKanjiVariants } from './kanji-variants.js';
import { collectEnglishLemmaCandidates, isKnownEnglishWord } from './english-lemma.js';
import { isEnglishFunctionWordPos } from './english-pos.js';
import type { SearchAnalysis } from './lindera-analyzer.js';
import { containsHan, containsHangul, containsLatin, isLikelyJapaneseText } from './language.js';
import { normalizeJapaneseInput, type NormalizedJapaneseInput } from './normalize.js';
import { expandKanaVariants, expandReadingCandidates } from './reading-variants.js';

/**
 * ADR-0009：候选分层预算（原文与双路 base 优先，变体填充剩余名额）。
 * 单一来源（收敛前 desktop / CLI 各抄了一份字面量 32）；**截断动作留在调用方**。
 */
export const SEARCH_CANDIDATE_BUDGET = 32;

/**
 * 查询内容的词典形集合：供 `searchAny` 做「精确表面形 > 词典形 > 其它活用」排序。
 *
 * 只收召回口径的实词（排除助詞 / 助動詞 / 記号），否则「壊れた」的助動詞「た」
 * 会把其它无关行抬进词典形层。desktop 与 CLI 共用这一份。
 */
export function collectPrimaryBaseForms(tokens: readonly Token[]): string[] {
  const forms = new Set<string>();
  for (const token of tokens) {
    if (!isRecallContentPos(token.pos)) {
      continue;
    }
    const base = token.base.trim().normalize('NFC');
    if (base) {
      forms.add(base);
    }
  }
  return [...forms];
}

/** token 词性过滤口径：`content` = 仅放行 core 的 `isRecallContentPos`；`none` = 不过滤。 */
export type SearchCandidatePosFilter = 'none' | 'content';

/**
 * 两侧分歧的固化参数。**每个 flag 都是已知的 desktop ↔ CLI 行为差异**，
 * 改任何一边 = 改该侧召回，必须过 golden 门禁并记 change-log。
 */
export interface SearchCandidateOptions {
  /** romaji→假名归一化（wanakana IME）。desktop=true；CLI=true（R6 修复，0.38.0：此前 false，`dev:cli -- search kawaii` 返回 No result）。默认 false。 */
  normalizeRomaji?: boolean;
  /** hangul 输入绕过 wanakana（防谚文被 IME 转换改写）。desktop=true；CLI=false。默认 false。 */
  hangulGuard?: boolean;
  /** 動詞変形扩展（L1 对整词、L2 对每个 token.base，各有一道 isLikelyJapaneseText 闸）。desktop=false；CLI=true。分歧待产品裁决（0.3.0 vs 0.9.0 change-log 矛盾）。默认 false。 */
  expandVerbForms?: boolean;
  /** token 词性过滤：desktop='content'（召回口径，core `isRecallContentPos`）；CLI='none'。默认 'none'。 */
  posFilter?: SearchCandidatePosFilter;
  /** token.surface 是否入候选。desktop=false（只用 base）；CLI=true（而 SQL 只匹配 base_form/reading，surface 纯占预算 —— 现状原样固化）。默认 false。 */
  includeSurface?: boolean;
}

/** 候选编排所需的分析器结构（desktop 的 WorkerAnalyzer 与 CLI 的 LinderaAnalyzer 都满足）。 */
export interface SearchCandidateAnalyzer {
  analyze(text: string): Promise<Token[]>;
  analyzeForSearch?(text: string): Promise<SearchAnalysis>;
}

export interface SearchCandidateBuild {
  /**
   * L1 词形层候选（未截断）。desktop 的「整词优先早退」路径直接把它交给 searchAny
   * （不带 primaryTerm、不做预算截断 —— 既有行为，勿改）。
   */
  wordLayer: string[];
  /** 完整候选（L1+L2+L3，插入序去重，**未截断** —— 截断归调用方，见 SEARCH_CANDIDATE_BUDGET）。 */
  candidates: string[];
  /**
   * 窄候选（未截断）：完整候选去掉由**单字 token** 派生的项，供“无空白长词”的
   * 首轮查询使用；无命中时调用方回退 `candidates`。
   *
   * 只按分析 token 的 base 判单字（`[...token.base].length === 1`），**不按候选字符串
   * 长度**：`爱 / 风 / 梦 / 铁` 等单字跨形查询的 wordLayer 与汉字变体必须保留。
   * 该字段不改变 `candidates` / `wordLayer`（golden 继续逐位钉住旧数组）。
   */
  narrowCandidates: string[];
  /** 归一化结果（normalizeRomaji=false 时三字段皆为 trimmed 输入；desktop 的响应 meta 与 primaryTerm 同源）。 */
  normalized: NormalizedJapaneseInput;
  /** 双路分析的取用路：jaPath 非空取 jaPath，否则 routed（desktop 的 queryTokens 与早退判定同源）。 */
  analyzed: Token[];
  /**
   * 拉丁输入的英语分析结果（ADR-0063）。日文 romaji 查询仍保留原 `analyzed`；
   * 调用方用它与 `analyzed` 合并计算 `primaryBaseForms`，避免丢掉英语词典形。
   */
  englishTokens: Token[];
}

/**
 * 是否应对本次查询先用 `narrowCandidates` 做首轮检索。
 *
 * 条件（desktop / CLI 共用，避免第二份策略）：
 * - 归一化输入无空白且长度 > 1（单字跨形查询保持完整候选）；
 * - 取用路恰有 1 个召回实词 token（多词 `/` 形态查询不压缩）。
 *
 * 窄候选零命中时由调用方回退完整 `candidates`。
 */
export function shouldPreferNarrowCandidates(tokens: readonly Token[], normalizedWord: string): boolean {
  const trimmed = normalizedWord.trim();
  if (!trimmed || /\s/.test(trimmed) || [...trimmed].length <= 1) {
    return false;
  }
  return tokens.filter((token) => isRecallContentPos(token.pos)).length === 1;
}

/**
 * desktop / CLI **当前**的 flag 组合 —— 分歧的唯一固化点（R2）。
 * golden 门禁（tests/check-search-recall.mjs）直接消费这两个 preset，
 * 因此改 preset = 改 golden，必须显式、单独 commit。
 */
export const SEARCH_CANDIDATE_PRESETS: Readonly<Record<'desktop' | 'cli', SearchCandidateOptions>> = {
  desktop: {
    normalizeRomaji: true,
    hangulGuard: true,
    expandVerbForms: false,
    posFilter: 'content',
    includeSurface: false
  },
  cli: {
    // R6（09-30-search-recall-single 步骤 5，已批准的行为改变例外）：romaji 归一化
    // 打开后 `dev:cli -- search kawaii` 与 desktop 一致。golden 证明既有 13 个
    // 非 romaji 词的候选零变化（归一化未溢出），romaji 三探针（kawaii/damasu/itai）
    // 的 cli 条目在独立 commit 内更新。
    normalizeRomaji: true,
    hangulGuard: false,
    expandVerbForms: true,
    posFilter: 'none',
    includeSurface: true
  }
};

/**
 * 构造搜索召回候选（纯编排：无 DB、无 IO —— 分析器由调用方注入）。
 *
 * 层序与去重语义见模块头注释；输出与两侧收敛前的实现**逐位相同**，
 * 由 `pnpm check:search-recall` 的 golden 钉住（golden 变了绝不许改 golden，
 * 先逐位 diff 找第一个不同下标、回 design.md §3bis 核对层序）。
 */
export async function buildSearchCandidates(
  input: string,
  analyzer: SearchCandidateAnalyzer,
  options: SearchCandidateOptions = {}
): Promise<SearchCandidateBuild> {
  const normalizeRomaji = options.normalizeRomaji ?? false;
  const hangulGuard = options.hangulGuard ?? false;
  const expandVerbForms = options.expandVerbForms ?? false;
  const posFilter = options.posFilter ?? 'none';
  const includeSurface = options.includeSurface ?? false;

  const trimmed = input.trim();
  const originalEnglishTokens = containsLatin(trimmed) ? analyzeEnglish(trimmed) : [];
  // 英语判据：功能词（you / the / and）、WordNet 已知词（love / build），
  // 或任何屈折形（built / better）。三者都是明确英语，不得走日语 romaji 归一化。
  const isEnglishInput =
    originalEnglishTokens.length > 0 &&
    originalEnglishTokens.some(
      (token) =>
        isEnglishFunctionWordPos(token.pos) ||
        isKnownEnglishWord(token.surface) ||
        isKnownEnglishWord(token.base) ||
        token.base.trim().toLowerCase() !== token.surface.trim().toLowerCase()
    );

  // 归一化：hangul 守卫优先（绕过 wanakana）；normalizeRomaji=false 时恒等
  // （CLI 现状：不做 romaji 归一化，三字段即 trimmed 输入）。
  const normalizedRaw: NormalizedJapaneseInput =
    normalizeRomaji && !(hangulGuard && containsHangul(trimmed)) && !isEnglishInput
      ? normalizeJapaneseInput(input)
      : { originalWord: trimmed, normalizedWord: trimmed, hiraganaWord: trimmed, normalizedByWanakana: false };
  // wanakana 对英语常产生「ぶいld」这类半转换结果；只要结果里仍有拉丁字母，
  // 就说明它不是一个可用的 romaji 词形，保留原文，避免英语查询被拆成假名碎片。
  const normalized: NormalizedJapaneseInput =
    normalizedRaw.normalizedWord !== trimmed && containsLatin(normalizedRaw.normalizedWord)
      ? {
          originalWord: trimmed,
          normalizedWord: trimmed,
          hiraganaWord: trimmed,
          normalizedByWanakana: false
        }
      : normalizedRaw;

  // 分析文本：desktop 历史上分析 normalizedWord；CLI 分析原始输入
  // （analyzeForSearch 内部 trim，两者对已 trim 输入等价）。
  const analysisText = normalizeRomaji ? normalized.normalizedWord : input;
  const analysis: SearchAnalysis = analyzer.analyzeForSearch
    ? await analyzer.analyzeForSearch(analysisText)
    : { routed: await analyzer.analyze(analysisText), jaPath: null };
  // 双路取用：jaPath 非空优先，否则 routed。desktop 历史写 [analyzed, routed]、
  // CLI 写 [jaPath, routed]，经插入序去重后两者等价（design.md §4）。
  const analyzed = analysis.jaPath && analysis.jaPath.length > 0 ? analysis.jaPath : analysis.routed;
  const englishTokens = originalEnglishTokens;

  // 插入序去重累加器：slice(0, 32) 使插入序成为可观察行为。同时记录“由单字 token
  // 直接派生”的项；窄候选据此剔除它们而不误伤 wordLayer / 汉字变体。
  const candidates: string[] = [];
  const narrowCandidates: string[] = [];
  const seen = new Set<string>();
  const narrowSeen = new Set<string>();
  const singleCharTokenTerms = new Set<string>();
  const singleCharTokenReadings = new Set<string>();
  const add = (term?: string | null, narrowEligible = true): void => {
    const cleaned = term?.trim();
    if (!cleaned) {
      return;
    }
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      candidates.push(cleaned);
    }
    // 窄列表独立去重：同一候选可能先以“仅完整候选”身份加入（如单字 token base），
    // 之后又由更宽的路径产生（如 wordLayer 的汉字变体）——后者应补进窄候选。
    // 完整列表的插入序不受影响。
    if (narrowEligible && !narrowSeen.has(cleaned)) {
      narrowSeen.add(cleaned);
      narrowCandidates.push(cleaned);
    }
  };

  // —— L1 词形层 ——
  if (normalizeRomaji) {
    add(normalized.originalWord);
    add(normalized.normalizedWord);
    // hiraganaWord 仅当 ≠ normalizedWord 才入列（无条件加会改变插入序，
    // 进而影响 slice(0,32) 的存活者 —— searchEngine.ts 历史实现的条件，勿丢）。
    if (normalized.hiraganaWord !== normalized.normalizedWord) {
      add(normalized.hiraganaWord);
    }
  } else {
    add(trimmed);
  }
  // 遍历快照 ⇒ 变体自身不再被展开（非递归，两侧历史实现同）。
  for (const form of [...candidates]) {
    for (const variant of expandKanaVariants(form)) {
      add(variant);
    }
  }
  // CLI 的動詞変形闸①：对整词（isLikelyJapaneseText 内部自带 trim+NFC）。
  if (expandVerbForms && isLikelyJapaneseText(input)) {
    for (const variant of expandJapaneseVerbForms(input)) {
      add(variant);
    }
  }
  const wordLayer = [...candidates];

  // —— L2 token 层（双路：analyzed 优先，routed 兜底；dedup 使重复路等价单路）——
  for (const tokenSource of [analyzed, analysis.routed, englishTokens]) {
    const tokens = tokenSource ?? [];
    const filtered = posFilter === 'content' ? tokens.filter((token) => isRecallContentPos(token.pos)) : tokens;
    for (const token of filtered) {
      // 顺序 = base → surface(可选) → 動詞変形(可选)，与 CLI 历史实现逐位一致；
      // desktop（includeSurface=false、expandVerbForms=false）只消费 base 分支。
      // 单字 token 的 base 只进入完整候选；窄候选留给“长词首轮”过滤低信息量噪声。
      const isSingleCharToken = [...token.base].length === 1;
      const isSingleCharSurface = [...token.surface].length === 1;
      if (isSingleCharToken) {
        singleCharTokenTerms.add(token.base.trim());
      }
      // surface 单字的读音也属于低信息量项（CLI 的 includeSurface=true 会走这条）；
      // 只把它们从窄候选剔除，完整候选与 golden 不变。
      if (isSingleCharToken || isSingleCharSurface) {
        const reading = token.reading?.trim();
        if (reading) {
          singleCharTokenReadings.add(reading);
          for (const variant of expandKanaVariants(reading)) {
            singleCharTokenReadings.add(variant);
          }
        }
      }
      add(token.base, !isSingleCharToken);
      // 英语查询侧按常见词性展开屈折 lemma（ADR-0063）：歧义形必须同时保留，
      // 例如 rose → rose / rise、saw → saw / see。只对 en token 生效，日语/Golden 不变。
      if (token.lang === 'en') {
        for (const lemma of collectEnglishLemmaCandidates(token.surface, token.pos)) {
          add(lemma, !isSingleCharToken);
        }
      }
      if (includeSurface) {
        add(token.surface, !isSingleCharSurface);
      }
      // CLI 的動詞変形闸②：对每个 token.base（漏掉会让非日语 token 多展开一批变体、挤占预算）。
      if (expandVerbForms && isLikelyJapaneseText(token.base)) {
        for (const variant of expandJapaneseVerbForms(token.base)) {
          add(variant, !isSingleCharToken);
        }
      }
    }
    // 读音候选在 token 循环外、source 循环内（两侧历史实现同构）；
    // desktop 喂过滤后的 content tokens、CLI 喂全部 tokens —— posFilter 差异。
    // 单字 token 的读音同样只服务完整候选；其余读音仍保留。
    for (const reading of expandReadingCandidates(filtered)) {
      add(reading, !singleCharTokenReadings.has(reading.trim()));
    }
  }

  // —— L3 汉字变体层（遍历快照 ⇒ 非递归）——
  // snapshot 取完整候选；单字 token 的种子只进完整候选（如 `的` 的异体），
  // wordLayer 产生的单字跨形查询（爱/风/梦/铁）不受影响。
  for (const seed of [...candidates]) {
    if (!containsHan(seed)) {
      continue;
    }
    for (const variant of expandKanjiVariants(seed)) {
      add(variant, !singleCharTokenTerms.has(seed.trim()));
    }
  }

  return { wordLayer, candidates, narrowCandidates, normalized, analyzed, englishTokens };
}
