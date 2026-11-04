import { JA_TOKENIZER_DICTIONARIES, TOKENIZER_DICTIONARIES, type TokenizerDictionarySpec } from '@okashi/jp-nlp';

export type DictionaryScope = 'official' | 'all';

/**
 * 官方设置页只展示四套日语词典；分词调试页 / 开发者工具用 all。
 * 该规则必须发生在数据层，不能只在 renderer 过滤（ADR-0054）。
 */
export function tokenizerDictionarySpecs(scope: DictionaryScope = 'official'): readonly TokenizerDictionarySpec[] {
  return scope === 'all' ? TOKENIZER_DICTIONARIES : JA_TOKENIZER_DICTIONARIES;
}
