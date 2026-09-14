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

/** 取词性首段。IPADIC 形如 `名詞-普通名詞-一般`，UniDic 形如 `形状詞-一般`。 */
export function posHead(pos?: string | null): string {
  if (!pos) {
    return '';
  }
  const [head] = pos.split('-');
  return head?.trim() ?? '';
}

/**
 * 实词词性的首段集合。
 *
 * `形容動詞` 与 `形状詞` 是同一概念在不同词典体系里的两个名字，二者都必须在列，
 * 否则换词典就会漏掉整类词（IPADIC 实际产出的是 `名詞-形容動詞語幹`，其首段是
 * `名詞`；`形容動詞` 这一项是为体系完整性保留，`形状詞` 则被 UniDic/Sudachi 实际使用）。
 */
export const CONTENT_POS_HEADS: readonly string[] = [
  '名詞',
  '動詞',
  '形容詞',
  '形容動詞',
  '形状詞',
  '副詞'
];

/** 语法词（助词/助动词）词性的首段集合。 */
export const PARTICLE_POS_HEADS: readonly string[] = ['助詞', '助動詞'];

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
