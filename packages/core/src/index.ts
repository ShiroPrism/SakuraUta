// 歌词文字判定（ADR-0017）：入库与词频统计共用的单一口径
export {
  SYMBOL_POS_EXACT,
  SYMBOL_POS_PREFIXES,
  isLyricText,
  isLyricToken,
  isSymbolPos,
  type LyricTokenLike
} from './lyric-text.js';

// 词性口径（ADR-0013/0020）：跨分词词典都成立的「实词/语法词」分类，单一来源。
// ⚠️ 两个谓词刻意并存（ADR-0039）：isContentPos = 词频统计口径（包含式）、
// isRecallContentPos = 搜索召回口径（排除式），合并会静默改变召回。
export {
  CONTENT_POS_HEADS,
  PARTICLE_POS_HEADS,
  classifyPos,
  isContentPos,
  isRecallContentPos,
  posHead,
  type PosClass
} from './pos-taxonomy.js';

// 索引库 schema 标识符的迁移（ADR-0030 §3）：跨进程共享的持久化契约，单点实现
export {
  LEGACY_SUBTITLE_TABLE,
  SONG_STATE_RENAMES,
  SUBTITLE_RENAMES,
  SUBTITLE_TABLE,
  migrateIndexSchemaIdentifiers,
  type SchemaMigrationDb,
  type SchemaMigrationReport,
  type SchemaRenamePair
} from './schema-migration.js';

// 曲库路径解析（ADR-0038 决策 6）：桌面端与 CLI 共用的优先级 / 默认值 / env 变量名单点实现
export {
  DEFAULT_AUDIO_DIR,
  DEFAULT_DB_RELATIVE_PATH,
  DEFAULT_DICTIONARY_DB_RELATIVE_PATH,
  resolveWorkspacePaths,
  type ResolveWorkspacePathsInput,
  type ResolvedWorkspacePaths,
  type RuntimeLibraryPaths,
  type WorkspacePathSettings
} from './workspace-settings.js';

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

/** `songId` 是否为视频条目（ADR-0027）。 */
export function isVideoSongId(songId: string): boolean {
  return songId.startsWith(VIDEO_SONG_ID_PREFIX);
}

/**
 * 剥掉媒体命名空间前缀，得到「`Artist - Title`」形态的展示用标识（ADR-0027）。
 * 展示层凡解析 songId 的地方都必须先过这一步，否则视频条目的标题会带 `video:`。
 */
export function stripMediaPrefix(songId: string): string {
  return isVideoSongId(songId) ? songId.slice(VIDEO_SONG_ID_PREFIX.length) : songId;
}

/** 由 `songId` 前缀推出媒体类型（与 `song_state.media_kind` 同源，见 ADR-0027）。 */
export function mediaKindOfSongId(songId: string): MediaKind {
  return isVideoSongId(songId) ? 'video' : 'audio';
}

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
