/**
 * 分词显示模块相关类型定义
 */

/** 单个分词的基本信息 */
export interface TokenDetail {
  /** 表层形式（原文中的写法） */
  surface: string;
  /** 基本形（词典形式） */
  base: string;
  /** 读音（平假名） */
  reading?: string;
  /** 词性 */
  pos?: string;
  /** 罗马音 */
  romaji?: string;
  /** JMDict 英语释义 */
  glosses?: string[];
}

/** 单个分词的完整 JMDict 词条信息（用于弹窗） */
export interface WordEntry {
  /** 汉字写法列表 */
  kanji: string[];
  /** 平假名写法列表 */
  kana: string[];
  /** 词性标注 */
  pos?: string[];
  /** 全部释义 */
  glosses: string[];
  /** JLPT 等级（如有） */
  jlptLevel?: string;
}

/** /api/line-tokens 端点返回结构 */
export interface LineTokensResponse {
  /** 歌曲 ID */
  songId: string;
  /** 时间戳（秒） */
  time: number;
  /** 原文 */
  rawText: string;
  /** 带注音的 HTML */
  rubyText?: string;
  /** 罗马音（整句） */
  romajiText?: string;
  /** 翻译文本 */
  translationText?: string;
  /** 分词列表 */
  tokens: TokenDetail[];
}

/** /api/word-detail 端点返回结构 */
export interface WordDetailResponse {
  /** 查询词 */
  term: string;
  /** 词条列表（可能有多个匹配） */
  entries: WordEntry[];
}
