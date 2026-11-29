import type Database from 'better-sqlite3';
import type { MediaKind, RawMatchRange, WordStatsLanguage, WordStatsPosFilter, WordStatsSort } from '@okashi/core';

export type { WordStatsLanguage, WordStatsPosFilter, WordStatsSort } from '@okashi/core';

export type SearchTokenLang = 'ja' | 'ko' | 'zh' | 'en';

export interface SearchHit {
  songId: string;
  time: number;
  rawText?: string;
  /** 媒体类型（ADR-0027）：命中行来自音频条目还是视频条目。 */
  mediaKind: MediaKind;
  tokens: Array<{
    surface: string;
    base: string;
    reading?: string;
    pos?: string;
    /** token 的引擎语种（ja / ko / zh / en）；完整学习面读 ja / en，ko / zh 只服务搜索。 */
    lang: SearchTokenLang;
    matched: boolean;
  }>;
  /** 原文命中的字面范围（JS UTF-16 code unit）；词汇命中不填。 */
  matches?: RawMatchRange[];
}

export interface SearchService {
  search(baseForm: string, options?: SearchAnyOptions): Promise<SearchHit[]>;
  searchAny?(terms: string[], options?: SearchAnyOptions): Promise<SearchHit[]>;
  /** 词汇搜索分页：按歌组切页，只为当前页水合 tokens。 */
  searchPage?(terms: string[], options?: SearchPageOptions): Promise<SearchPageResult>;
  /** 原文搜索：只对 song_lyrics.original_text 做字面连续匹配，不依赖 NLP。 */
  searchRaw(query: string, options?: SearchRawOptions): Promise<SearchHit[]>;
  /** 原文搜索分页：按歌组切页，只为当前页计算 matches。 */
  searchRawPage?(query: string, options?: SearchPageOptions): Promise<SearchPageResult>;
}

/**
 * searchAny 选项（ADR：搜索相关性排序）。
 * primaryTerm 为用户输入的原始查询词，用于判定"整词命中"——
 * 歌词原文包含该词（或某个 token 的 base_form 等于该词）时置顶。
 */
export interface SearchAnyOptions {
  primaryTerm?: string;
  /**
   * 查询词元的词典形（由调用方从 analyzer 的 content tokens 提取）。
   * 用于「精确表面形 > 词典形 > 其它活用形」排序；缺省时退回 primaryTerm。
   */
  primaryBaseForms?: string[];
  /** 只返回指定媒体类型的命中；缺省 = 音频与视频都返回。 */
  mediaKind?: MediaKind;
  /** 排除 `remote:` 在线歌单曲目（ADR-0080：在线歌单默认隐藏时生效）。 */
  excludeRemote?: boolean;
}

/**
 * 分页选项。
 *
 * `cursor` 是后端返回的组游标，调用方必须原样回传，不得解析成 offset。
 * `targetHits` 是目标命中数：页尾整组带入，所以单页可能略多。
 */
export interface SearchPageOptions {
  cursor?: string | null;
  targetHits?: number;
  primaryTerm?: string;
  primaryBaseForms?: string[];
  /** 只返回指定媒体类型的命中；缺省 = 音频与视频都返回。 */
  mediaKind?: MediaKind;
  /** 排除 `remote:` 在线歌单曲目（ADR-0080）。 */
  excludeRemote?: boolean;
}

/** 原文搜索全量选项。 */
export interface SearchRawOptions {
  /** 只返回指定媒体类型的命中；缺省 = 音频与视频都返回。 */
  mediaKind?: MediaKind;
  /** 排除 `remote:` 在线歌单曲目（ADR-0080）。 */
  excludeRemote?: boolean;
}

export interface SearchPageResult {
  hits: SearchHit[];
  totalHits: number;
  totalGroups: number;
  nextCursor: string | null;
  hasMore: boolean;
}

/**
 * 查询失败（ADR-0038 决策 6 之后的 C6 / 审计 A-08）。
 *
 * 此前 `searchAny` / `wordStats` 把任何异常都吞成「零命中 / 空结果」——调用方与用户
 * 无法区分「没有匹配」与「查询坏了」，而本仓已因这类静默降级踩过坑（见
 * `docs/glossary.md` 的「静默降级」与视频命名审计的「静默零命中」）。
 *
 * `code` 只分三类，够调用方决定怎么呈现即可，不做错误码体系：
 * - `db_unavailable`：打不开索引库（缺文件、损坏、权限）；
 * - `not_ready`：派生统计表缺失或 schema 版本不符（ADR-0071，需要重建索引）；
 * - `sql_failed`：库能打开但查询失败。
 */
export class SearchQueryError extends Error {
  readonly code: 'db_unavailable' | 'not_ready' | 'sql_failed';

  constructor(message: string, code: 'db_unavailable' | 'not_ready' | 'sql_failed') {
    super(message);
    this.name = 'SearchQueryError';
    this.code = code;
  }
}

export interface WordStatsOptions {
  /** 统计语言；缺省 `ja`（旧调用兼容）。 */
  lang?: WordStatsLanguage;
  posFilter?: WordStatsPosFilter; // 默认 'content'
  songIds?: string[]; // 提供时只统计这些歌（播放列表范围）
  /** 首字筛选；缺省/空串 = 全部。合法值由调用方校验，service 只按值过滤。 */
  initial?: string;
  /** 只显示出现 1 次的词；不改变 totalSongs / totalCount / totalWords。 */
  singleOnly?: boolean;
  limit?: number; // 默认 500，0/负数 = 不限
  offset?: number; // 分页起点（仅在 limit > 0 时生效）
  sort?: WordStatsSort; // 默认 'songCount'
  /** 排除 `remote:` 在线歌单曲目（ADR-0080）。 */
  excludeRemote?: boolean;
}

export interface WordStatEntry {
  lang: WordStatsLanguage; // 统计语言
  word: string; // base_form（词典形）
  reading: string; // 众数读音（日语平假名；英语为空）
  pos: string; // 众数词性（日语原始 IPADIC 串 / 英语 UPOS）
  songCount: number; // 包含该词典形的不同 song_id 数
  tokenCount: number; // 该词典形的 token 出现次数
}

export interface WordStatsResult {
  entries: WordStatEntry[];
  totalSongs: number; // 当前口径下去重后的 song_id 数（不受 limit 影响）
  totalCount: number; // 当前口径下全部计入 token 数（占比分母，不受 limit 影响）
  totalWords: number; // 去重词典形总数（同口径，忽略 singleOnly）
  matchedWords: number; // 应用 initial + singleOnly 后的词数
  hasMore: boolean; // 分页：当前页之后是否还有条目
}

export interface SqliteSearchServiceOptions {
  dbPath: string;
  limit?: number;
  /** 由调用方提供的连接（如桌面端 `indexDb` 的唯一入口）；提供时 service 不负责关闭。 */
  database?: Database.Database;
}
