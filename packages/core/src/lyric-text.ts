/**
 * 歌词文字（Lyric Text）判定——歌词内容的领域规则（ADR-0017）。
 *
 * 「什么算歌词文字」在入库与统计两侧必须**同一口径**：只有含歌词文字的 token
 * 才是歌词内容，标点、符号、空格、长音符/叠字符等非歌词内容既不统计也不入库。
 *
 * 判定为两步合取：
 *   1. 词性不属记号类：IPADIC `記号-*` / `補助記号-*` / `空白-*`、en tokenizer 的
 *      `symbol`、ko-dic 的 `SY`/`SF`/`SE`/`SSO`/`SSC`/`SP`；
 *   2. 词典形去掉长音符与叠字符后，仍含至少一个字母或数字（Unicode `L`/`N`，
 *      语言无关：拉丁、西里尔、希腊、谚文等一律通过）。
 *
 * 为什么不是纯词性黑名单：Lindera 对 ASCII 符号串会给 IPADIC unk.def 兜底词性
 * `名詞-サ変接続`（`(` `)` `-` `?` `/` `♪` 实测均如此），纯词性判定全部漏网。
 * 为什么不是纯字符白名单：孤立 `々`（`記号-一般`）、孤立 `ー`（`名詞-一般`）
 * 都含"像文字"的字符却无语义，必须由词性/去标记两步一起挡下。
 * `pos = 'unknown'` 不在黑名单内：它是两阶段入库（ADR-0007）的占位 token，
 * 由调用方按各自口径另行排除（词频统计口径排除，见 ADR-0013）。
 */

/** 长音符与叠字符：自身不表意，判定前先剔除 */
const IGNORABLE_MARKS_PATTERN = /[\u3005\u309d\u309e\u30fb\u30fc\u30fd\u30fe]/gu;

/** 字母（含表意文字）或数字——语言无关的文字字符判定 */
const LETTER_OR_DIGIT_PATTERN = /[\p{L}\p{N}]/u;

/** 记号类词性前缀（IPADIC / UniDic 词汇表） */
export const SYMBOL_POS_PREFIXES: readonly string[] = ['記号', '補助記号', '空白'];

/** 记号类词性的完整取值（en tokenizer 与 ko-dic 的符号 tag） */
export const SYMBOL_POS_EXACT: readonly string[] = ['symbol', 'SY', 'SF', 'SE', 'SSO', 'SSC', 'SP'];

/** 词性是否为记号类（标点/符号/空白）。 */
export function isSymbolPos(pos?: string | null): boolean {
  const normalized = pos?.trim() ?? '';
  if (!normalized) {
    return false;
  }
  if (SYMBOL_POS_EXACT.includes(normalized)) {
    return true;
  }
  return SYMBOL_POS_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

/** 文本是否含歌词文字（标点、符号、空格、纯长音符/叠字符均不算）。 */
export function isLyricText(text: string): boolean {
  const stripped = (text ?? '').replace(IGNORABLE_MARKS_PATTERN, '');
  return stripped.length > 0 && LETTER_OR_DIGIT_PATTERN.test(stripped);
}

/** 参与歌词文字判定的 token 最小形状（`base` 为词典形，`pos` 为引擎词性）。 */
export interface LyricTokenLike {
  base: string;
  pos?: string | null;
}

/** token 是否为歌词内容（词性非记号类 且 词典形含歌词文字）。 */
export function isLyricToken(token: LyricTokenLike): boolean {
  return !isSymbolPos(token.pos) && isLyricText(token.base);
}

/** 同一时间戳歌词分组所需的最小形状。 */
export interface TimedLyricLineLike {
  time: number;
  rawText: string;
}

const KANA_CHAR_PATTERN = /[\u3040-\u30ff]/;

/**
 * 时间戳分组键统一到毫秒，避免 1 与 1.0004 这类浮点尾差被拆成两组。
 * 索引器的历史清理也消费它，保证分组口径只有一份。
 */
export function timedLyricGroupKey(time: number): string {
  return String(Math.round(time * 1000));
}

/**
 * 把同一时间戳的歌词行分成「可索引正文」与「仅展示译文」。
 *
 * 规则必须与展示层的同时间戳归并保持一致（ADR-0029 / ADR-0033）：
 * - 组内第一条含假名的行作正文；没有假名时第一条作正文；
 * - 已有正文后，其余不含假名的行是译文；
 * - 无假名组中第一条始终是正文，其余行是译文。
 *
 * 返回的 `text` 是**所有非译文行**（包括额外的含假名行），保持保守边界：
 * 只有明确判为译文的行才应获得零 token。输出顺序沿用输入顺序。
 */
export function classifyTimedLyricLines<T extends TimedLyricLineLike>(
  lines: readonly T[]
): { text: T[]; translation: T[] } {
  const grouped = new Map<string, number[]>();
  for (let index = 0; index < lines.length; index += 1) {
    const key = timedLyricGroupKey(lines[index].time);
    const group = grouped.get(key);
    if (group) {
      group.push(index);
    } else {
      grouped.set(key, [index]);
    }
  }

  const translationIndexes = new Set<number>();
  for (const group of grouped.values()) {
    if (group.length === 0) {
      continue;
    }

    const japaneseIndex = group.find((index) => KANA_CHAR_PATTERN.test(lines[index].rawText));
    if (japaneseIndex === undefined) {
      for (let position = 1; position < group.length; position += 1) {
        translationIndexes.add(group[position]);
      }
      continue;
    }

    for (const index of group) {
      if (index !== japaneseIndex && !KANA_CHAR_PATTERN.test(lines[index].rawText)) {
        translationIndexes.add(index);
      }
    }
  }

  return {
    text: lines.filter((_, index) => !translationIndexes.has(index)),
    translation: lines.filter((_, index) => translationIndexes.has(index))
  };
}
