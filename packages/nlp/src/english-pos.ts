/** Universal POS 与英语 clitic 的本地口径（ADR-0063）。 */

export type EnglishLemmaPos = 'noun' | 'verb' | 'adj' | 'adv';

const UPOS_CONTENT = new Set(['NOUN', 'PROPN', 'PRON', 'NUM', 'VERB', 'ADJ', 'ADV']);
const UPOS_FUNCTION = new Set(['AUX', 'DET', 'ADP', 'CCONJ', 'SCONJ', 'PART']);

export function isUniversalPos(pos: string): boolean {
  return (
    UPOS_CONTENT.has(pos) || UPOS_FUNCTION.has(pos) || pos === 'INTJ' || pos === 'PUNCT' || pos === 'SYM' || pos === 'X'
  );
}

export function isEnglishPunctuationPos(pos: string): boolean {
  return pos === 'PUNCT' || pos === 'SYM';
}

/**
 * 英语功能词词性。它们通常不在 WordNet 词表里（you / the / and / they），
 * 但仍是明确的英语输入，不能走日语 romaji→假名归一化。
 */
export function isEnglishFunctionWordPos(pos: string): boolean {
  return (
    pos === 'PRON' ||
    pos === 'DET' ||
    pos === 'AUX' ||
    pos === 'ADP' ||
    pos === 'CCONJ' ||
    pos === 'SCONJ' ||
    pos === 'PART' ||
    pos === 'INTJ'
  );
}

/** UPOS → node-lemmatizer 支持的词性；功能词返回 null。 */
export function lemmaPosForUniversalPos(pos: string): EnglishLemmaPos | null {
  switch (pos) {
    case 'NOUN':
    case 'PROPN':
    case 'PRON':
    case 'NUM':
      return 'noun';
    case 'VERB':
      return 'verb';
    case 'ADJ':
      return 'adj';
    case 'ADV':
      return 'adv';
    default:
      return null;
  }
}

/** 屈折 clitic 的基础形态；词卡与搜索同源。 */
export const ENGLISH_CLITIC_BASES: Readonly<Record<string, string>> = {
  "n't": 'not',
  "'m": 'be',
  "'re": 'be',
  "'s": 'be',
  "'ve": 'have',
  "'ll": 'will',
  "'d": 'would',
  '’m': 'be',
  '’re': 'be',
  '’s': 'be',
  '’ve': 'have',
  '’ll': 'will',
  '’d': 'would'
};

export const POSSESSIVE_PRONOUNS = new Set(['my', 'your', 'his', 'her', 'its', 'our', 'their', 'whose']);
