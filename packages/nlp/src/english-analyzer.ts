/**
 * 英语语言学分析器（ADR-0063）。
 *
 * wink-nlp + wink-eng-lite-web-model 负责 lossless tokenizer / 上下文 UPOS；
 * node-lemmatizer 补齐 wink 漏判的不规则屈折；这里只做**屈折 lemma**，不做派生 stem。
 */

import winkNLP from 'wink-nlp';
import type { ItemToken } from 'wink-nlp';
import englishModel from 'wink-eng-lite-web-model';

import type { Token } from './index.js';
import {
  ENGLISH_CLITIC_BASES,
  POSSESSIVE_PRONOUNS,
  isEnglishPunctuationPos,
  isUniversalPos,
  lemmaPosForUniversalPos,
  type EnglishLemmaPos
} from './english-pos.js';
import { englishLemmaCandidatesForPos, firstNonSelfLemma, collectEnglishLemmaCandidates } from './english-lemma.js';

/** 英语缓存 engine id：与日语/中文词典 id 隔离，改分词口径时必须显式升级。 */
export const ENGLISH_TOKENIZER_ENGINE_ID = 'wink-en-v1';

interface WinkToken {
  surface: string;
  pos: string;
  lemma: string;
  type: string;
}

interface WorkingToken extends WinkToken {
  base: string;
  contextPos: EnglishLemmaPos | null;
}

let englishNlp: ReturnType<typeof winkNLP> | null = null;

function getEnglishNlp(): ReturnType<typeof winkNLP> {
  if (!englishNlp) {
    // 初始化失败必须显式冒泡；不得静默把英语降级成 `word` token。
    englishNlp = winkNLP(englishModel);
  }
  return englishNlp;
}

function readWinkTokens(text: string): WinkToken[] {
  const nlp = getEnglishNlp();
  const its = nlp.its;
  const tokens: WinkToken[] = [];
  nlp
    .readDoc(text)
    .tokens()
    .each((token: ItemToken) => {
      const surface = String(token.out());
      const rawPos = String(token.out(its.pos) ?? 'X')
        .trim()
        .toUpperCase();
      tokens.push({
        surface,
        pos: rawPos || 'X',
        // wink 的 d.ts 把 lemma 助手签名写成了 index/rdd/addons，与 out() 的
        // (index, token, cache, addons) 不一致；运行时行为正确，故只在类型边界收口。
        lemma: String(token.out(its.lemma as never) ?? surface)
          .trim()
          .toLowerCase(),
        type: String(token.out(its.type) ?? '')
      });
    });
  return tokens;
}

function splitLegacyClitic(token: WinkToken): WinkToken[] {
  if (token.type !== 'word') {
    return [token];
  }
  // wink 已拆分 Don't / You're / It's；实测仅 I'm / I’m 仍合并。
  const match = token.surface.match(/^([Ii])(['’]m)$/);
  if (!match) {
    return [token];
  }
  return [
    { surface: match[1], pos: 'PRON', lemma: 'i', type: 'word' },
    { surface: match[2], pos: 'AUX', lemma: 'be', type: 'word' }
  ];
}

function continuesVerbContext(previous: readonly WorkingToken[]): boolean {
  const last = previous.at(-1);
  if (!last) {
    return false;
  }
  if (last.pos === 'AUX' || last.contextPos === 'verb') {
    return true;
  }
  if (last.pos === 'PRON' && !POSSESSIVE_PRONOUNS.has(last.surface.toLowerCase())) {
    return true;
  }
  if (last.pos !== 'CCONJ' && last.pos !== 'SCONJ') {
    return false;
  }
  for (let index = previous.length - 2; index >= 0; index -= 1) {
    const earlier = previous[index];
    if (isEnglishPunctuationPos(earlier.pos)) {
      return false;
    }
    if (earlier.pos === 'AUX' || earlier.contextPos === 'verb') {
      return true;
    }
    if (earlier.pos === 'PRON' && !POSSESSIVE_PRONOUNS.has(earlier.surface.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function selectBase(
  token: WinkToken,
  previous: readonly WorkingToken[]
): {
  base: string;
  contextPos: EnglishLemmaPos | null;
} {
  const surface = token.surface.trim().toLowerCase();
  if (!surface) {
    return { base: '', contextPos: null };
  }

  const cliticBase = ENGLISH_CLITIC_BASES[surface];
  if (cliticBase) {
    // 'd 的 would/had、let's 的 's→us 由 wink 上下文给出；只有 wink 仍返回
    // 自身词形时才用本地 clitic 表兜底。
    return {
      base: token.lemma && token.lemma !== surface ? token.lemma : cliticBase,
      contextPos: null
    };
  }
  if (isEnglishPunctuationPos(token.pos) || !isUniversalPos(token.pos)) {
    return { base: token.lemma || surface, contextPos: null };
  }

  const directPos = lemmaPosForUniversalPos(token.pos);
  const last = previous.at(-1);
  const afterDeterminerOrAdjective = last?.pos === 'DET' || last?.pos === 'ADJ';
  const afterPossessivePronoun = last?.pos === 'PRON' && POSSESSIVE_PRONOUNS.has(last.surface.toLowerCase());
  const verbContext = !afterDeterminerOrAdjective && !afterPossessivePronoun && continuesVerbContext(previous);

  if (token.pos === 'NOUN' || token.pos === 'PROPN' || token.pos === 'NUM') {
    if (verbContext) {
      const verbCandidate = firstNonSelfLemma(englishLemmaCandidatesForPos(token.surface, 'verb'), token.surface);
      if (verbCandidate) {
        return { base: verbCandidate, contextPos: 'verb' };
      }
    }
    const nounCandidate = firstNonSelfLemma(englishLemmaCandidatesForPos(token.surface, 'noun'), token.surface);
    return {
      base: nounCandidate ?? (token.lemma || surface),
      contextPos: 'noun'
    };
  }

  if (token.pos === 'VERB') {
    const verbCandidate = firstNonSelfLemma(englishLemmaCandidatesForPos(token.surface, 'verb'), token.surface);
    return { base: verbCandidate ?? (token.lemma || surface), contextPos: 'verb' };
  }

  if (token.pos === 'ADJ') {
    const adjectiveCandidate = firstNonSelfLemma(englishLemmaCandidatesForPos(token.surface, 'adj'), token.surface);
    return { base: adjectiveCandidate ?? (token.lemma || surface), contextPos: 'adj' };
  }

  if (token.pos === 'ADV') {
    const adverbCandidate = firstNonSelfLemma(englishLemmaCandidatesForPos(token.surface, 'adv'), token.surface);
    return { base: adverbCandidate ?? (token.lemma || surface), contextPos: 'adv' };
  }

  return {
    base: token.lemma || surface,
    contextPos: directPos
  };
}

/**
 * 分析英语文本。标点与符号仍是 token（供调试页观察），入库/展示由 core 的
 * `isLyricToken` 与 renderer 的 `isDisplayableToken` 过滤。
 */
export function analyzeEnglish(text: string): Token[] {
  const cleaned = text.trim();
  if (!cleaned) {
    return [];
  }

  const rawTokens = readWinkTokens(cleaned).flatMap(splitLegacyClitic);
  const working: WorkingToken[] = [];
  const result: Token[] = [];

  for (const raw of rawTokens) {
    const selected = selectBase(raw, working);
    const token: WorkingToken = {
      ...raw,
      base: selected.base,
      contextPos: selected.contextPos
    };
    working.push(token);
    if (!raw.surface.trim()) {
      continue;
    }
    result.push({
      surface: raw.surface,
      base: selected.base || raw.surface.toLowerCase(),
      pos: raw.pos,
      lang: 'en'
    });
  }

  return result;
}

export { collectEnglishLemmaCandidates };
