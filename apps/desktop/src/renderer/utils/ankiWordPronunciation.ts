import type { AnkiDefinitionSource, WordDetailResponse } from '@shared/types/tokenization.js';
import type { TtsLanguage } from '@shared/types/tts.js';
import { apiGet } from './apiClient.js';
import { withRequestTimeout } from './requestTimeout.js';

const isKana = (text: string): boolean => /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(text);

export interface AnkiWordMetadata {
  /** 词典形读音（用于 VocabFurigana 与弹窗标题）；无法确定时为空，绝不写入活用形读音。 */
  reading: string;
  /** 单词 TTS 合成文本；辞典无法确定时回退到词典形本身。 */
  pronunciation: string;
  /** 首部可用词典的简洁草稿，缺少草稿时用同一词典的完整文本。 */
  definition: string;
  definitionSources: AnkiDefinitionSource[];
  lookupFailed: boolean;
}

function defaultLookup(word: string, surface: string, language?: TtsLanguage | null): Promise<WordDetailResponse> {
  const params = new URLSearchParams({ base: word, anki: '1' });
  if (surface && surface !== word) params.set('surface', surface);
  if (language) {
    params.set('lang', language);
  }
  return withRequestTimeout(
    apiGet<WordDetailResponse>(`/api/word-detail?${params}`),
    2_500,
    'Word detail lookup timed out'
  );
}

function extractUnambiguousJapaneseReading(word: string, result: WordDetailResponse | null | undefined): string | null {
  if (!result) {
    return null;
  }
  const readings = new Set<string>();
  for (const dictionary of result.results ?? []) {
    for (const entry of dictionary.entries ?? []) {
      const candidate = (entry.reading ?? '').trim().normalize('NFKC');
      if ((entry.expression ?? '').trim().normalize('NFC') === word && isKana(candidate)) {
        readings.add(candidate);
      }
    }
  }
  return readings.size === 1 ? [...readings][0] : null;
}

/**
 * 弹窗预览与制卡共用的词典取数：一次查询同时得到词典形读音、
 * 单词发音文本和独立单词释义，避免词语原型读音与释义来自不同请求。
 */
export async function resolveAnkiWordMetadata(
  baseForm: string,
  surface: string,
  tokenReading: string,
  language?: TtsLanguage | null,
  lookup: (word: string, surface: string) => Promise<WordDetailResponse> = (word, surfaceText) =>
    defaultLookup(word, surfaceText, language)
): Promise<AnkiWordMetadata> {
  const word = (baseForm ?? '').trim().normalize('NFC');
  const rawReading = (tokenReading ?? '').trim();
  const normalizedReading = rawReading.normalize('NFKC');
  const tokenKana = isKana(normalizedReading) ? rawReading : '';
  const surfaceText = (surface ?? '').trim().normalize('NFC');
  const sameSurface = Boolean(surfaceText) && word === surfaceText;
  const isJapanese = language === 'ja';
  const fallbackReading = isJapanese ? (isKana(word) ? word : sameSurface && tokenKana ? tokenKana : '') : rawReading;

  if (!word) {
    return { reading: fallbackReading, pronunciation: '', definition: '', definitionSources: [], lookupFailed: false };
  }

  let detail: WordDetailResponse | null;
  try {
    detail = await lookup(word, surfaceText);
  } catch {
    detail = null;
  }

  const dictionaryReading = isJapanese ? extractUnambiguousJapaneseReading(word, detail) : null;
  const reading = isJapanese
    ? isKana(word)
      ? word
      : sameSurface && tokenKana
        ? tokenKana
        : (dictionaryReading ?? '')
    : rawReading;
  const pronunciation = isJapanese
    ? isKana(word)
      ? word
      : sameSurface && tokenKana
        ? tokenKana
        : (dictionaryReading ?? word)
    : word;

  const definitionSources = detail?.ankiDefinitions ?? [];
  const firstSource = definitionSources[0];
  return {
    reading,
    pronunciation,
    definition: firstSource?.draft || firstSource?.text || '',
    definitionSources,
    lookupFailed: detail === null
  };
}

/** Prefer an unambiguous reading of the dictionary form over that of an inflected lyric token. */
export async function resolveAnkiWordPronunciation(
  baseForm: string,
  surface: string,
  tokenReading: string,
  language: TtsLanguage,
  lookup = (word: string) => {
    const params = new URLSearchParams({ base: word, lang: 'ja' });
    return withRequestTimeout(
      apiGet<WordDetailResponse>(`/api/word-detail?${params}`),
      2_500,
      'Word reading lookup timed out'
    );
  }
): Promise<string> {
  const word = baseForm.trim().normalize('NFC');
  if (!word || language !== 'ja' || isKana(word)) return word;

  const reading = tokenReading.trim().normalize('NFKC');
  if (word === surface.trim().normalize('NFC') && isKana(reading)) return reading;

  try {
    const result = await lookup(word);
    return extractUnambiguousJapaneseReading(word, result) ?? word;
  } catch {
    return word;
  }
}
