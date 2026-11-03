/**
 * 分词调试页的请求/响应契约（POST /api/tokenize）。
 *
 * 与 `/api/line-tokens` 的关键差异：该链路读 `lyric_tokens` 表（建库期入库的分词），
 * 本链路**实时**调用引擎分析任意文本，不读库、不写库、不影响曲库版本。
 */

import type { TokenDetail } from './tokenization.js';

/**
 * 引擎路由语种。
 *
 * 与 `@okashi/jp-nlp` 的 `LanguageCode` 取值一致；此处重新声明是为了保持
 * `shared/types` 为纯类型层（现有其它 shared 类型均不引用 `@okashi/*`）。
 * 二者的等价性由 `main/services/searchRuntime.ts` 的编译期断言锁定，
 * 不要只改这一处。
 */
export type TokenLang = 'ja' | 'ko' | 'zh' | 'en';

export interface TokenizeApiRequest {
  /** 待分析文本；服务端按 `\n` / `\r\n` 切行、逐行分词（语种由所选词典整段强制，不逐行独立判定）。 */
  text: string;
  /**
   * 用该词典解析本页**全部**文本：词典的语种（ja/ko/zh）决定整段强制路由。
   *
   * 日语候选词典同时是 ADR-0020 的"词典试跑"：换日语词典要付一次全库重建，
   * 先在这里看候选词典的切分效果再决定是否切换。已安装的中/韩词典只切换本页
   * 解析语种，与索引无关。
   * **零副作用**：不写库、不改词典选择、不推进曲库版本，也不写任何缓存。
   * 省略（或未知 id）时用当前生效的日语词典，语种 `ja`。
   */
  previewDictionary?: string;
}

export interface TokenizeLineResult {
  /** 该行在输入中的 0-based 行号（含空行，与输入行序严格对齐）。 */
  lineIndex: number;
  /** 输入原文（未 trim），供显示。 */
  text: string;
  /**
   * 该行分词实际路由到的语种。
   *
   * 取该行首个 token 的 `lang`；该行为空或只有符号（未被任何语种引擎接管）时为 `null`。
   */
  lang: TokenLang | null;
  /** 引擎直出的 token（含标点/`記号`/`unknown`，不做展示过滤）。 */
  tokens: TokenDetail[];
}

export interface TokenizeApiResponse {
  lines: TokenizeLineResult[];
  /** 输入总行数（含空行）。 */
  lineCount: number;
  /** 全部行的 token 总数。 */
  tokenCount: number;
  /**
   * 当前引擎口径（只读展示，页面不提供 mode 切换）。
   *
   * `dictionary` / `language` 是本次实际使用的词典与整段强制语种（调试页按词典的
   * 语种解析）；`previewDictionary` 只表示**日语试跑**（ADR-0020）：它是预览而非
   * 已生效的选择——界面必须据此标注"索引未重建"。中/韩词典只影响本页，此处为 null。
   */
  engine: {
    mode: 'normal';
    /** 本次实际使用的词典 id。 */
    dictionary: string;
    /** 本次整段强制语种。 */
    language: TokenLang;
    /** 日语试跑词典 id；非日语词典或未试跑为 null（ADR-0020 语义）。 */
    previewDictionary: string | null;
  };
  /** 服务端本次分析耗时（ms），调试信息。 */
  elapsedMs: number;
}
