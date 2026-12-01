/**
 * 词性口径（POS taxonomy）——「哪些词性算实词」的单一来源。
 *
 * 为什么需要这一层：不同分词词典的**词性体系不同**，而「实词/语法词」是跨词典
 * 都应该成立的领域概念。实测差异（本机 probe，lindera-nodejs 5.0.1）：
 *
 *   な-形容词   IPADIC  → 名詞-形容動詞語幹（首段 名詞，天然被名詞口径吃下）
 *               UniDic  → 形状詞-一般   （首段 形状詞）
 *               Sudachi → 形状詞-*      （首段 形状詞）
 *   标点        IPADIC  → 記号-* / 兜底 名詞-サ変接続
 *               UniDic  → 補助記号-*
 *
 * 若只按 IPADIC 的词性串写口径，换成 UniDic 后**所有 な-形容词会静默漏掉**——
 * 实测 `綺麗`/`静か`/`大切` 三词在 UniDic 下 head 全为 `形状詞`，落在旧的
 * 实词集合之外，既进不了词频统计的默认口径，前端也会把它们降级成「其他」。
 *
 * 英语使用 Universal POS（UPOS），没有「首段」层级，因此同一组谓词也要显式识别
 * `NOUN / VERB / ADJ / ...`。英语词频默认实词口径排除 `PRON` / `NUM`：人称代词与
 * 数词在英语歌词里频次极高、学习价值低；`all` 口径仍可查看它们。
 *
 * 因此把口径常量与分类函数收在此处，由**两个消费方共用**：
 *   - 后端统计：`packages/search` 的 `WORD_STATS_POS_CONDITIONS`（由常量生成 SQL）
 *   - 前端展示：`apps/desktop` 的 `renderer/utils/tokenDisplay.ts`（再导出）
 *
 * 注意本模块**不改写引擎输出**：`Token.pos` 始终是引擎的原始词性。把「原始词性」
 * 与「它算不算实词」分开，才能同时满足 ADR-0019（调试页直出引擎原始输出）与本口径。
 *
 * 相关：ADR-0013（词频统计的实词口径）、ADR-0017（歌词文字判定，另一套独立口径）、
 * ADR-0020（分词词典选择）。
 */

/** 取词性首段。IPADIC 形如 `名詞-普通名詞-一般`，UniDic 形如 `形状詞-一般`，ko-dic 形如 `VV+EP`。 */
export function posHead(pos?: string | null): string {
  if (!pos) {
    return '';
  }
  const [head] = pos.split(/[-+]/);
  return head?.trim() ?? '';
}

/**
 * 日语实词词性的首段集合。
 *
 * `形容動詞` 与 `形状詞` 是同一概念在不同词典体系里的两个名字，二者都必须在列，
 * 否则换词典就会漏掉整类词（IPADIC 实际产出的是 `名詞-形容動詞語幹`，其首段是
 * `名詞`；`形容動詞` 这一项是为体系完整性保留，`形状詞` 则被 UniDic/Sudachi 实际使用）。
 */
export const JAPANESE_CONTENT_POS_HEADS: readonly string[] = ['名詞', '動詞', '形容詞', '形容動詞', '形状詞', '副詞'];

/** 英语实词首段集合（UPOS）：`PRON` / `NUM` 不属于默认实词口径。 */
export const ENGLISH_CONTENT_POS_HEADS: readonly string[] = ['NOUN', 'PROPN', 'VERB', 'ADJ', 'ADV'];

/** 英语名词筛选集合：专有名词与普通名词同组。 */
export const ENGLISH_NOUN_POS_HEADS: readonly string[] = ['NOUN', 'PROPN'];

/** 中文（Jieba）实词标签集合：默认排除代词 `r` 与数词 `m`。 */
export const CHINESE_NOUN_POS_HEADS: readonly string[] = ['n', 'nr', 'ns', 'nt', 'nz', 'ng', 's', 't'];
export const CHINESE_VERB_POS_HEADS: readonly string[] = ['v', 'vn', 'vd', 'vg', 'vi'];
export const CHINESE_ADJECTIVE_POS_HEADS: readonly string[] = ['a', 'ad', 'an', 'ag'];
export const CHINESE_ADVERB_POS_HEADS: readonly string[] = ['d'];
export const CHINESE_CONTENT_POS_HEADS: readonly string[] = [
  ...CHINESE_NOUN_POS_HEADS,
  ...CHINESE_VERB_POS_HEADS,
  ...CHINESE_ADJECTIVE_POS_HEADS,
  ...CHINESE_ADVERB_POS_HEADS
];

/** 韩语（ko-dic）实词首段集合：默认排除代词 `NP`、数词 `NR` 与辅助用言 `VX`。 */
export const KOREAN_NOUN_POS_HEADS: readonly string[] = ['NNG', 'NNP', 'NNB'];
export const KOREAN_VERB_POS_HEADS: readonly string[] = ['VV', 'XSV'];
export const KOREAN_ADJECTIVE_POS_HEADS: readonly string[] = ['VA', 'XSA'];
export const KOREAN_ADVERB_POS_HEADS: readonly string[] = ['MAG', 'MAJ'];
export const KOREAN_CONTENT_POS_HEADS: readonly string[] = [
  ...KOREAN_NOUN_POS_HEADS,
  ...KOREAN_VERB_POS_HEADS,
  ...KOREAN_ADJECTIVE_POS_HEADS,
  ...KOREAN_ADVERB_POS_HEADS
];

/** 跨语言实词首段集合（用于 `isContentPos` 等通用判定）。 */
export const CONTENT_POS_HEADS: readonly string[] = [
  ...JAPANESE_CONTENT_POS_HEADS,
  ...ENGLISH_CONTENT_POS_HEADS,
  ...CHINESE_CONTENT_POS_HEADS,
  ...KOREAN_CONTENT_POS_HEADS
];

/** 词频统计语言。 */
export const WORD_STATS_LANGUAGES = ['ja', 'en', 'zh', 'ko'] as const;
export type WordStatsLanguage = (typeof WORD_STATS_LANGUAGES)[number];

export function isWordStatsLanguage(value: unknown): value is WordStatsLanguage {
  return typeof value === 'string' && (WORD_STATS_LANGUAGES as readonly string[]).includes(value);
}

/** 词频统计的 POS 筛选键（不含 `all`）。 */
export type WordStatsPosKey = 'content' | 'noun' | 'verb' | 'adjective' | 'adverb';

/**
 * 词频统计的 POS 口径——按语言唯一来源。
 *
 * 日语沿用 ADR-0013 的 IPADIC / UniDic 首段；英语使用 UPOS；
 * 中文使用 Jieba 词性；韩语使用 ko-dic 首段（不含代词/数词/助词/词尾/辅助用言）。
 */
export const WORD_STATS_POS_HEADS: Record<WordStatsLanguage, Record<WordStatsPosKey, readonly string[]>> = {
  ja: {
    content: JAPANESE_CONTENT_POS_HEADS,
    noun: ['名詞'],
    verb: ['動詞'],
    adjective: ['形容詞'],
    adverb: ['副詞']
  },
  en: {
    content: ENGLISH_CONTENT_POS_HEADS,
    noun: ENGLISH_NOUN_POS_HEADS,
    verb: ['VERB'],
    adjective: ['ADJ'],
    adverb: ['ADV']
  },
  zh: {
    content: CHINESE_CONTENT_POS_HEADS,
    noun: CHINESE_NOUN_POS_HEADS,
    verb: CHINESE_VERB_POS_HEADS,
    adjective: CHINESE_ADJECTIVE_POS_HEADS,
    adverb: CHINESE_ADVERB_POS_HEADS
  },
  ko: {
    content: KOREAN_CONTENT_POS_HEADS,
    noun: KOREAN_NOUN_POS_HEADS,
    verb: KOREAN_VERB_POS_HEADS,
    adjective: KOREAN_ADJECTIVE_POS_HEADS,
    adverb: KOREAN_ADVERB_POS_HEADS
  }
};

/** 语法词（助词/助动词/虚词/词尾）词性的首段集合。 */
export const PARTICLE_POS_HEADS: readonly string[] = [
  '助詞',
  '助動詞',
  // 中文 Jieba 虚词
  'u',
  'uj',
  'ul',
  'ud',
  'ug',
  'uz',
  'uv',
  'p',
  'c',
  'y',
  // 韩语 ko-dic 助词/词尾/系词/辅助用言
  'JKS',
  'JKC',
  'JKG',
  'JKO',
  'JKB',
  'JKV',
  'JKQ',
  'JX',
  'JC',
  'EP',
  'EF',
  'EC',
  'ETN',
  'ETM',
  'VCP',
  'VCN',
  'VX'
];

/** 词性的粗粒度类别：实词 / 语法词 / 其他。 */
export type PosClass = 'content' | 'particle' | 'other';

/**
 * 词性粗分类。只依赖词性首段，因此对 IPADIC / UniDic / SudachiDict 一致成立。
 * 未识别的词性（含空值与引擎兜底的 `unknown`）归为 `other`，不误判为实词。
 */
export function classifyPos(pos?: string | null): PosClass {
  const head = posHead(pos);
  if (CONTENT_POS_HEADS.includes(head)) {
    return 'content';
  }
  if (PARTICLE_POS_HEADS.includes(head)) {
    return 'particle';
  }
  return 'other';
}

/** 词性是否属于实词口径。 */
export function isContentPos(pos?: string | null): boolean {
  return classifyPos(pos) === 'content';
}

/**
 * **召回口径**（ADR-0039）：token 词性是否进入搜索候选。
 *
 * ⚠️ 本文件从此**刻意并存两个词性谓词**，不得合并 —— 合并会静默改变搜索召回：
 * - `isContentPos`（上方）= **包含式**白名单（ADR-0013/0017 词频统计与展示口径），
 *   只认 `CONTENT_POS_HEADS`，`unknown` / `接続詞` / `感動詞` 一律排除；
 * - `isRecallContentPos`（本函数）= **排除式**规则（召回口径），只排除
 *   `助詞` / `助動詞` / `記号`，因此 `unknown` / `接続詞` / `感動詞` 会**放行**。
 *
 * 它由桌面端 `searchEngine.ts` 的本地 `isContentTokenPos` 原样搬入（2026-09-30 收口，
 * 零行为改变），消费方：`@okashi/nlp` 的 `buildSearchCandidates`（posFilter='content'）
 * 与桌面端的「整词优先早退」判定（`shouldPreferWholeWordSearch`）。
 *
 * 三步语义都必须保留（少任何一步都会改变召回）：
 * ① `pos?.trim() ?? ''` ② **空串返回 `false`**（pos 缺失的 token 被排除，不放行）
 * ③ 排除 助詞 / 助動詞 / 記号 前缀。
 *
 * 已知债务（Q27，**有意不修**）：排除式规则不覆盖 UniDic 的 `補助記号` / `空白`
 * 与引擎的 symbol 类词性 —— 换 UniDic 时标点会漏进候选。修它会改变 UniDic 下的召回，
 * 落在「不改变搜索行为」禁区内；已由 `packages/core/tests/pos-taxonomy.test.ts`
 * 把现状钉成「有意为之」而不是「没人发现」。
 */
const CHINESE_RECALL_EXCLUDED_POS = new Set([
  'u',
  'uj',
  'ul',
  'ud',
  'ug',
  'uz',
  'uv',
  'y',
  'p',
  'c',
  'e',
  'o',
  'x',
  'w'
]);

const KOREAN_RECALL_EXCLUDED_SEGMENT = /^(J[A-Z]*|E[A-Z]*|VCP|VCN|VX|SF|SE|SSO|SSC|SC|SY|SP)$/;

export function isRecallContentPos(pos?: string | null): boolean {
  const normalized = pos?.trim() ?? '';
  if (!normalized) {
    return false;
  }

  if (
    normalized.startsWith('助詞') ||
    normalized.startsWith('助動詞') ||
    normalized.startsWith('記号') ||
    normalized === 'AUX' ||
    normalized === 'DET' ||
    normalized === 'ADP' ||
    normalized === 'CCONJ' ||
    normalized === 'SCONJ' ||
    normalized === 'PART' ||
    normalized === 'PUNCT' ||
    normalized === 'SYM' ||
    CHINESE_RECALL_EXCLUDED_POS.has(normalized)
  ) {
    return false;
  }

  // 韩语复合词性（如 `EP+EF`）全部由助词/词尾/标点组成时排除；含实词首段（`VV+EP` / `NNG`）放行。
  if (/^[A-Z]{2,3}(\+[A-Z]{2,3})*$/.test(normalized)) {
    const parts = normalized.split('+');
    if (parts.every((part) => KOREAN_RECALL_EXCLUDED_SEGMENT.test(part))) {
      return false;
    }
  }

  return true;
}

/**
 * 词性的**展示色组**：名詞 / 動詞 / 形容詞系 / 修飾 / 付属語 / その他。
 *
 * ⚠️ 本类型只服务**界面着色**，与上面两个谓词刻意分开，不得混用：
 * - 不改 `PosClass` / `isContentPos` / `isRecallContentPos`（改它们会静默改变词频统计与搜索召回）；
 * - 不落库、不改 `Token.pos`、不改 schema —— 它只是每次渲染时从原始词性串重新派生。
 *
 * 之所以不能复用 `PosClass` 的三档：`other` 同时装了接続詞・感動詞（自立語）、
 * 連体詞（修饰）与記号・unknown（非词），着色时会得到一片同色；而颜色预算上限
 * （见 DESIGN.md 的 Semantic POS Palette）又不足以铺开 8+ 色，故取 5 个语义色相 + 中性。
 */
export type PosCategory = 'noun' | 'verb' | 'adjective' | 'modifier' | 'function' | 'other';

/** IPADIC 把 な-形容词的语干标成 `名詞-形容動詞語幹`，首段是 `名詞` —— 见下方坍缩说明。 */
const NA_ADJECTIVE_STEM_SEGMENT = '形容動詞語幹';

/** 构词成分：不是可独立指称的名词/动词，展示上不冒充任一类（IPADIC 接頭詞 / UniDic 接尾辞…）。 */
const DERIVATIONAL_FIRST_SEGMENTS: readonly string[] = ['接頭詞', '接頭辞', '接尾辞'];

/**
 * 词性 → 展示色组。与 `classifyPos` 同源（都认词性首段），但按**完整词性串**先做两次拦截：
 *
 * ① 任一段为 `形容動詞語幹` → `adjective`。IPADIC 的 `名詞-形容動詞語幹` /
 *    `名詞-非自立-形容動詞語幹` 首段坍缩成 `名詞`，只按首段分色会把「静か」「綺麗」
 *    误染成名词色 —— 这是正确性要求，不是可选优化；
 * ② `名詞-接尾` / `接頭詞` / `接頭辞` / `接尾辞` → `other`，构造成分不冒充名词。
 *
 * `連体詞` 在 `PosClass` 下仍是 `other`（不在 `CONTENT_POS_HEADS`），本函数只把它归到
 * `modifier`，**不改 `PosClass`**。
 */
export function posCategory(pos?: string | null): PosCategory {
  const normalized = pos?.trim() ?? '';
  if (!normalized) {
    return 'other';
  }

  switch (normalized) {
    case 'NOUN':
    case 'PROPN':
    case 'PRON':
    case 'NUM':
      return 'noun';
    case 'VERB':
      return 'verb';
    case 'ADJ':
      return 'adjective';
    case 'ADV':
      return 'modifier';
    case 'AUX':
    case 'DET':
    case 'ADP':
    case 'CCONJ':
    case 'SCONJ':
    case 'PART':
      return 'function';
    case 'INTJ':
    case 'PUNCT':
    case 'SYM':
    case 'X':
      return 'other';
    // 中文 Jieba 单级词性
    case 'n':
    case 'nr':
    case 'ns':
    case 'nt':
    case 'nz':
    case 'ng':
    case 's':
    case 't':
    case 'f':
    case 'r':
    case 'm':
    case 'q':
      return 'noun';
    case 'v':
    case 'vn':
    case 'vd':
    case 'vg':
    case 'vi':
      return 'verb';
    case 'a':
    case 'ad':
    case 'an':
    case 'ag':
    case 'b':
    case 'z':
      return 'adjective';
    case 'd':
      return 'modifier';
    case 'u':
    case 'uj':
    case 'ul':
    case 'ud':
    case 'ug':
    case 'uz':
    case 'uv':
    case 'p':
    case 'c':
    case 'y':
      return 'function';
    case 'x':
    case 'w':
    case 'e':
    case 'o':
    case 'zg':
    case 'g':
      return 'other';
    default:
      break;
  }

  // 韩语世宗词性（含复合标签，按首段归类）
  if (/^[A-Z]{2,3}(\+[A-Z]{2,3})*$/.test(normalized)) {
    const koHead = posHead(normalized);
    switch (koHead) {
      case 'NNG':
      case 'NNP':
      case 'NNB':
      case 'NP':
      case 'NR':
        return 'noun';
      case 'VV':
      case 'XSV':
        return 'verb';
      case 'VA':
      case 'XSA':
        return 'adjective';
      case 'MAG':
      case 'MAJ':
      case 'MM':
        return 'modifier';
      case 'JKS':
      case 'JKC':
      case 'JKG':
      case 'JKO':
      case 'JKB':
      case 'JKV':
      case 'JKQ':
      case 'JX':
      case 'JC':
      case 'EP':
      case 'EF':
      case 'EC':
      case 'ETN':
      case 'ETM':
      case 'VCP':
      case 'VCN':
      case 'VX':
        return 'function';
      default:
        return 'other';
    }
  }

  const segments = normalized.split('-').map((segment) => segment.trim());
  if (segments.includes(NA_ADJECTIVE_STEM_SEGMENT)) {
    return 'adjective';
  }

  const [head = '', second = ''] = segments;
  if (head === '名詞' && second === '接尾') {
    return 'other';
  }
  if (DERIVATIONAL_FIRST_SEGMENTS.includes(head)) {
    return 'other';
  }

  switch (head) {
    case '名詞':
      return 'noun';
    case '動詞':
      return 'verb';
    case '形容詞':
    case '形容動詞':
    case '形状詞':
      return 'adjective';
    case '副詞':
    case '連体詞':
      return 'modifier';
    case '助詞':
    case '助動詞':
      return 'function';
    default:
      return 'other';
  }
}
