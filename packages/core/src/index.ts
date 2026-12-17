import { parseWebDavVideoSongId } from './webdav.js';
import { stripAudioRootPrefix } from './song-id.js';

// 歌词文字判定（ADR-0017）：入库与词频统计共用的单一口径
export {
  SYMBOL_POS_EXACT,
  SYMBOL_POS_PREFIXES,
  classifyStoredLyricLines,
  classifyTimedLyricLines,
  findTokenTargetRanges,
  isLyricText,
  isLyricToken,
  isSymbolPos,
  timedLyricGroupKey,
  type StoredLyricLineLike,
  type TimedLyricLineLike,
  type LyricTargetTokenLike,
  type LyricTokenLike,
  type TokenTargetRange
} from './lyric-text.js';

// NLP 语种边界（ADR-0057 / ADR-0063 / ADR-0064）：词形学习面 ja/en；完整学习面 ja/en；
// 默认路由与日语读音各自独立；索引允许 ja/ko/zh/en。
export {
  INDEXED_NLP_LANGUAGES,
  FULL_LEARNING_NLP_LANGUAGES,
  DEFAULT_ROUTE_LANGUAGE,
  JAPANESE_READING_LANGUAGE,
  TOKEN_LEARNING_NLP_LANGUAGES,
  isFullLearningNlpLanguage,
  isIndexedNlpLanguage,
  isTokenLearningNlpLanguage,
  type DefaultRouteLanguage,
  type FullLearningNlpLanguage,
  type IndexedNlpLanguage,
  type JapaneseReadingLanguage,
  type TokenLearningNlpLanguage
} from './nlp-scope.js';

// 搜索结果跨进程契约：原文命中范围使用 JS UTF-16 code unit。
export type { RawMatchRange } from './search-contract.js';

// 外链音源曲目（ADR-0077 / ADR-0080）：跨进程唯一来源与多平台外链引用契约。
export {
  EXTERNAL_AUDIO_SOURCE_IDS,
  MULTI_EXTERNAL_SOURCE_ID,
  NETEASE_EXTERNAL_SOURCE_ID,
  NETEASE_MEDIA_REF_PREFIX,
  YOUTUBE_EXTERNAL_SOURCE_ID,
  YOUTUBE_MEDIA_REF_PREFIX,
  audioSourceKindFromSourceId,
  externalAudioCacheKey,
  externalSourceIdFromRef,
  formatCanonicalNeteaseSongUrl,
  formatCanonicalYoutubeUrl,
  formatExternalMediaRef,
  formatYoutubeMediaRef,
  isExternalAudioSourceId,
  normalizeNeteaseSongId,
  parseExternalMediaRef,
  parseYoutubeMediaRef,
  resolveDefaultExternalAudioPreference,
  youtubeAudioCacheKey,
  type ExternalAudioPlatform,
  type ExternalAudioPreference,
  type ExternalAudioSourceRef,
  type SongAudioSourceKind
} from './external-media.js';

// `.suta` 歌词学习包容器契约（ADR-0079）：纯文本 JSON 容器解析与序列化。
export {
  MAX_SUTA_BUNDLE_BYTES,
  SUTA_BUNDLE_EXTENSION,
  SUTA_BUNDLE_FORMAT_VERSION,
  SUTA_BUNDLE_SCHEMA,
  isAudioLyricSourcePath,
  isSutaBundlePath,
  parseSutaContainer,
  serializeSutaBundle,
  type SutaAudioSources,
  type SutaBundleV1,
  type SutaContainerInvalidCode,
  type SutaContainerParseResult
} from './suta-bundle.js';

// 歌词语法分析 v4：纯正文 Schema、顺序行 ID、contentHash 与严格文本锚定的单一契约。
export {
  LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA,
  LYRICS_GRAMMAR_ANALYSIS_SCHEMA,
  LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION,
  LYRICS_GRAMMAR_LINE_ID_VERSION,
  LYRICS_GRAMMAR_MIN_REPETITION_CODE_POINTS,
  LYRICS_GRAMMAR_PROJECTION_VERSION,
  anchorGrammarAnalysisToLrc,
  buildLrcContentProjection,
  codePointLength,
  computeGrammarContentHash,
  grammarInvalid,
  grammarLineId,
  grammarSidecarInvalidMessage,
  joinSegmentTexts,
  sliceByCodePoint,
  validateGrammarAnalysisV4,
  type GrammarAlignment,
  type GrammarAnalysisV4,
  type GrammarAnchorResult,
  type GrammarBlockMeaning,
  type GrammarBlockV4,
  type GrammarContentProjection,
  type GrammarLabel,
  type GrammarLineInput,
  type GrammarMeaningOverride,
  type GrammarMeaningPart,
  type GrammarMeaningUnit,
  type GrammarMeaningUnitOccurrence,
  type GrammarNoteV4,
  type GrammarPhraseKind,
  type GrammarPhraseOccurrence,
  type GrammarPhraseOverride,
  type GrammarPhraseV4,
  type GrammarProjectionLine,
  type GrammarRelationV4,
  type GrammarRepetitionGroup,
  type GrammarRepetitionOccurrence,
  type GrammarSchemaValidationResult,
  type GrammarScopeV4,
  type GrammarSidecarInvalidCode,
  type GrammarSidecarResult,
  type GrammarSourceSegment,
  type GrammarUncertaintyKind,
  type GrammarUncertaintyV4,
  type HydratedGrammarAnalysisLineV4,
  type HydratedGrammarAnalysisV4,
  type HydratedGrammarBlockV4,
  type HydratedGrammarMeaningUnit,
  type HydratedGrammarMeaningUnitOccurrence,
  type HydratedGrammarPhraseOccurrence,
  type HydratedGrammarPhraseV4,
  type HydratedGrammarRepetitionGroup,
  type HydratedGrammarRepetitionOccurrence,
  type HydratedGrammarSourceSegment
} from './lyrics-grammar.js';

// 词性口径（ADR-0013/0020/0082）：跨分词词典都成立的「实词/语法词」分类，单一来源。
// ⚠️ 两个谓词刻意并存（ADR-0039）：isContentPos = 词频统计口径（包含式）、
// isRecallContentPos = 搜索召回口径（排除式），合并会静默改变召回。
export {
  CHINESE_ADJECTIVE_POS_HEADS,
  CHINESE_ADVERB_POS_HEADS,
  CHINESE_CONTENT_POS_HEADS,
  CHINESE_NOUN_POS_HEADS,
  CHINESE_VERB_POS_HEADS,
  CONTENT_POS_HEADS,
  ENGLISH_CONTENT_POS_HEADS,
  ENGLISH_NOUN_POS_HEADS,
  JAPANESE_CONTENT_POS_HEADS,
  KOREAN_ADJECTIVE_POS_HEADS,
  KOREAN_ADVERB_POS_HEADS,
  KOREAN_CONTENT_POS_HEADS,
  KOREAN_NOUN_POS_HEADS,
  KOREAN_VERB_POS_HEADS,
  PARTICLE_POS_HEADS,
  WORD_STATS_LANGUAGES,
  WORD_STATS_POS_HEADS,
  classifyPos,
  isContentPos,
  isRecallContentPos,
  isWordStatsLanguage,
  posCategory,
  posHead,
  type PosCategory,
  type PosClass,
  type WordStatsLanguage,
  type WordStatsPosKey
} from './pos-taxonomy.js';

// 词频统计的跨进程规则（ADR-0071 / ADR-0082）：首字归一 + 词性筛选 + 统计词语言归属。
export {
  WORD_STATS_EN_INITIALS,
  WORD_STATS_JA_INITIALS,
  WORD_STATS_KO_INITIALS,
  WORD_STATS_OTHER_INITIAL,
  WORD_STATS_SCHEMA_VERSION,
  isWordStatsWordForLanguage,
  normalizeWordStatsInitial,
  posMatchesWordStatsFilter,
  type WordStatsEnInitial,
  type WordStatsInitial,
  type WordStatsJaInitial,
  type WordStatsKoInitial,
  type WordStatsPosFilter,
  type WordStatsSort
} from './word-stats.js';

// songId 兜底展示解析与根前缀契约（浏览器安全单一实现）
export {
  LOCAL_AUDIO_ROOT_SONG_ID_PREFIX,
  buildScopedAudioSongId,
  isScopedAudioSongId,
  parseSongIdFallback,
  stripAudioRootPrefix,
  type ParseSongIdFallbackOptions
} from './song-id.js';

/**
 * 媒体类型的**取值集合**（ADR-0027 / ADR-0030 N8）：唯一的真源。
 *
 * 曲库从 0.29.0 起同时容纳「音频条目」与「视频条目」，两者共用 `song_lyrics` /
 * `lyric_tokens` / 搜索链，只在这一列上分叉。`MediaKind` 类型由本集合派生，不得
 * 在调用方写字面量，也不得再引入第二个「媒体种类」词汇（如 `mediaType`）。
 *
 * ⚠️ 与 `packages/indexer` 扫描期的 `StatJob.jobKind`（`'lrc' | 'subtitle' | 'audio' | 'video'`）
 * **不是一回事**：后者是扫描阶段的文件分类，取值域重合纯属巧合，两者不得合并。
 */
export const MEDIA_KINDS = ['audio', 'video'] as const;

/** 媒体类型（ADR-0027）：媒体条目的判别维度。取值由 `MEDIA_KINDS` 派生。 */
export type MediaKind = (typeof MEDIA_KINDS)[number];

/**
 * `media_kind` 的运行时断言（ADR-0030 N8）。
 *
 * DB 列为裸 `TEXT`（刻意不加 `CHECK`，理由见 ADR-0030 §4），因此跨层读回来后必须过这一步。
 * 它是**谓词函数**，供调用方做类型收窄；调用方对非法值的处置约定见 `packages/indexer`
 * 的 `readSongStates`（按 `'audio'` 兜底 + 告警一次，不静默、不抛错）。
 */
export function isMediaKind(value: unknown): value is MediaKind {
  return typeof value === 'string' && (MEDIA_KINDS as readonly string[]).includes(value);
}

/**
 * 视频条目 `songId` 的命名空间前缀（ADR-0027）。
 *
 * 视频条目的 songId = `'video:' + <视频文件相对视频根的去扩展名正斜杠路径>`，
 * **以视频文件为基准**（换一份字幕不换身份）。加前缀的两个作用：
 * ① 三个以 songId 为键的既有派生缓存（歌词行 / 歌词元信息 / 行缓存）天然不命中视频条目；
 * ② 日志与 DOM 上一眼可辨。
 *
 * ⚠️ **故意没有 `AUDIO_SONG_ID_PREFIX` 对称常量**，`stripMediaPrefix` / `mediaKindOfSongId`
 * 也故意用 `Media` 泛称而非 `Video` 专称。理由：前缀是 video 专有的，audio 侧**没有**
 * 命名空间，因此不存在「缺一个对称常量」；而泛称函数对任意 songId 都安全（无前缀即原样返回），
 * 若改叫 `stripVideoPrefix` 会暗示它对音频不安全。这个不对称是有意为之，不要「修正」它。
 */
export const VIDEO_SONG_ID_PREFIX = 'video:';

export {
  WEBDAV_ROOT_ROLES,
  WEBDAV_VIDEO_SONG_ID_PREFIX,
  buildWebDavVideoSongId,
  defaultWebDavConnectionLabel,
  findWebDavConnectionByEndpoint,
  hasEnabledWebDavRoots,
  isWebDavConnection,
  isWebDavRootRole,
  isWebDavVideoSongId,
  normalizeWebDavBaseUrl,
  normalizeWebDavConnectionId,
  normalizeWebDavRemotePath,
  parseWebDavVideoSongId,
  type WebDavConnection,
  type WebDavConnectionRoot,
  type WebDavRootRole,
  type WebDavVideoSongId
} from './webdav.js';

/** `songId` 是否为视频条目（ADR-0027）。 */
export function isVideoSongId(songId: string): boolean {
  return songId.startsWith(VIDEO_SONG_ID_PREFIX);
}

/**
 * 剥掉媒体命名空间前缀，得到「`Artist - Title`」形态的展示用标识（ADR-0027）。
 * 展示层凡解析 songId 的地方都必须先过这一步，否则视频条目的标题会带 `video:`。
 */
export function stripMediaPrefix(songId: string): string {
  const webDavVideo = parseWebDavVideoSongId(songId);
  if (webDavVideo) {
    return webDavVideo.remotePath.slice(1);
  }
  if (isVideoSongId(songId)) {
    return songId.slice(VIDEO_SONG_ID_PREFIX.length);
  }
  return stripAudioRootPrefix(songId);
}

/** 由 `songId` 前缀推出媒体类型（与 `song_state.media_kind` 同源，见 ADR-0027）。 */
export function mediaKindOfSongId(songId: string): MediaKind {
  return isVideoSongId(songId) ? 'video' : 'audio';
}

/**
 * 远程曲目 `songId` 的命名空间前缀（ADR-0042）。
 *
 * 在线歌单导入的远程曲目使用 `'remote:' + <provider> + ':' + <平台曲目 id>` 作为
 * songId（例：`remote:netease:35847388`），与 `video:` 前缀同构、同为**身份的唯一来源**：
 * ① `mediaKindOfSongId` 对 `remote:` 天然返回 `'audio'`（远程曲目是音频条目）；
 * ② 以 songId 为键的既有派生缓存（歌词行 / 歌词元信息 / 行缓存）按前缀天然区分本地与远程；
 * ③ 远程曲目的歌词在 `song_lyrics` / `lyric_tokens` 中以该 songId 投影，走同一条搜索链。
 *
 * ⚠️ 远程曲目的**展示标题**来自 `remote_tracks` 元数据，**不得**用 `stripMediaPrefix`
 * 解析（后者只服务 `video:`，对 `remote:` 原样返回，会把内部 id 泄漏到界面）。
 */
export const REMOTE_SONG_ID_PREFIX = 'remote:';

/** `songId` 是否为远程曲目（ADR-0042）。 */
export function isRemoteSongId(songId: string): boolean {
  return songId.startsWith(REMOTE_SONG_ID_PREFIX);
}

/** 由 provider 与平台曲目 id 构造远程曲目 songId（ADR-0042）。 */
export function buildRemoteSongId(provider: string, externalId: string): string {
  return `${REMOTE_SONG_ID_PREFIX}${provider}:${externalId}`;
}

export interface RemoteSongIdRef {
  provider: string;
  externalId: string;
}

/**
 * 解析远程曲目 songId → `{ provider, externalId }`；非法形态返回 `null`。
 *
 * 分隔符取**第一个** `:`：provider 是受控枚举（netease/tencent/…），不含量词分隔符，
 * 而平台曲目 id 形态不受我们控制（历史上出现过数字 id），允许其包含 `:` 更不容易误伤。
 */
export function parseRemoteSongId(songId: string): RemoteSongIdRef | null {
  if (!isRemoteSongId(songId)) {
    return null;
  }
  const rest = songId.slice(REMOTE_SONG_ID_PREFIX.length);
  const separator = rest.indexOf(':');
  if (separator <= 0 || separator === rest.length - 1) {
    return null;
  }
  return {
    provider: rest.slice(0, separator),
    externalId: rest.slice(separator + 1)
  };
}

/**
 * 远程曲目的歌词状态（ADR-0042）——跨包契约（indexer 落库 / music-import 产出 / worker 映射）。
 *
 * - `ok`：已收**时间轴歌词**（LRC），写入 `remote_tracks.lyric_lrc` 并投影进搜索语料；
 * - `missing`：未取到歌词（UI 显式「✗」，不伪装成完整在线歌曲）；
 * - `untimed`：取到歌词但**无时间轴**（纯文本）——现有歌词模型（`song_lyrics.timestamp NOT NULL`）
 *   无承载形态，不收；UI 显式「✗（无时间轴）」。
 */
export const REMOTE_LYRIC_STATES = ['ok', 'missing', 'untimed'] as const;
export type RemoteLyricState = (typeof REMOTE_LYRIC_STATES)[number];

export interface LyricLine {
  songId: string;
  time: number;
  rawText: string;
}

export interface TokenIndex {
  songId: string;
  time: number;
  surface: string;
  base: string;
  pos: string;
  reading?: string;
  matched?: boolean;
}
