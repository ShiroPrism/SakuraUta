import type { MediaKind, RawMatchRange, SongAudioSourceKind } from '@okashi/core';
import type { TokenLang } from './tokenize.js';

export type SearchMode = 'vocabulary' | 'raw';

/** 搜索媒体筛选：all = 全部；audio / video = 只看该媒体类型。 */
export type SearchMediaFilter = 'all' | MediaKind;

export interface SearchTokenHit {
  surface: string;
  base: string;
  reading?: string;
  pos?: string;
  /** token 的引擎语种；学习面（Anki / TTS / 词详情）认 ja / en，ko / zh 只服务搜索。 */
  lang: TokenLang;
  matched: boolean;
}

export interface SearchHitItem {
  songId: string;
  time: number;
  rawText?: string;
  /** 媒体类型（ADR-0027 §4.4）：命中行来自音频条目还是视频条目。 */
  mediaKind: MediaKind;
  tokens: SearchTokenHit[];
  /** 原文命中的字面范围（JS UTF-16 code unit）；词汇命中不填。 */
  matches?: RawMatchRange[];
}

/**
 * A self-owned playback queue entry: a flattened search hit plus the title of
 * the song it belongs to, so the queue panel can render entries without
 * touching search results.
 *
 * 0.41.0（ADR-0042）：远程曲目的 `songTitle` 来自结果组的 `displayTitle`（主进程解析
 * `remote_tracks`），`displayArtist` 同理；本地条目两字段缺省，沿用既有 songId 派生。
 */
export interface QueueEntry extends SearchHitItem {
  songTitle: string;
  /** 本地曲目的音频来源类型（local / youtube）；远程条目缺省。 */
  audioSource?: SongAudioSourceKind;
  /** 远程曲目的展示标题（主进程解析，ADR-0042）；本地条目缺省（`songTitle` 即派生值）。 */
  displayTitle?: string;
  /** 远程曲目的展示艺人（本地条目缺省）。 */
  displayArtist?: string;
}

export interface GroupedSearchResult {
  songId: string;
  /** 归属条目的媒体类型（组内所有命中同源，故放在组上）。 */
  mediaKind: MediaKind;
  /**
   * 条目来源（ADR-0042）：local = 本地曲库条目；remote = 在线歌单里的远程曲目。
   * 远程组经 `displayTitle` / `displayArtist` 携带展示元数据（来自 `remote_tracks`）——
   * renderer **不得**再把 `remote:` songId 反解析成标题。
   */
  origin: 'local' | 'remote';
  /** 本地条目的音频来源类型（local = 磁盘音频；youtube = LRC 外链 YouTube 音源）；远程曲目缺省。 */
  audioSource?: SongAudioSourceKind;
  /** 远程组的展示标题（主进程解析）；本地组不填（沿用既有 songId 派生，行为逐字不变）。 */
  displayTitle?: string;
  /** 远程组的展示艺人（多艺人以「、」连接）；本地组不填。 */
  displayArtist?: string;
  hits: SearchHitItem[];
}

export interface QueryTokenMeta {
  surface: string;
  base: string;
  pos: string;
  reading?: string;
}

export interface SearchQueryMeta {
  mode: SearchMode;
  originalWord: string;
  word: string;
  normalizedByWanakana: boolean;
  candidates: string[];
  tokens: QueryTokenMeta[];
}

/** 分页目标命中数（主人进程与 renderer 共用）。页尾整组带入，单页可能略多。 */
export const SEARCH_PAGE_DEFAULT_HITS = 200;
export const SEARCH_PAGE_MAX_HITS = 2000;

export interface SearchPageRequest {
  /** 组游标；undefined / null = 第 1 页。前端不得解析。 */
  cursor?: string | null;
  /** 目标命中数；缺省 200，服务端钳制 1..2000。 */
  limit?: number;
  /** 媒体筛选；缺省 / 'all' = 全部。 */
  mediaFilter?: SearchMediaFilter;
}

export interface SearchPageMeta {
  totalHits: number;
  totalGroups: number;
  nextCursor: string | null;
  hasMore: boolean;
  /** 曲库版本；翻页发现变化时 renderer 重置到第 1 页。 */
  revision: number;
}

export interface SearchApiResponse {
  results: GroupedSearchResult[];
  query: SearchQueryMeta;
  page: SearchPageMeta;
}
