import type { AnkiDuplicatePolicy, AnkiNoteTypeProfile } from './ankiProfile.js';
import type { TtsLanguage } from './tts.js';

/** 词音频合成或登记失败时的非阻断 warning token（前端按 code 本地化）。 */
export const ANKI_WARNING_WORD_AUDIO_UNAVAILABLE = 'anki_word_audio_unavailable';
/** VOICEVOX 未连接时的领域错误码（在写入任何媒体前返回）。 */
export const ANKI_ERROR_WORD_VOICEVOX_OFFLINE = 'anki_word_voicevox_offline';
/** 例句槽与单词音频映射冲突时的领域错误码（追加前拒绝，不写任何字段）。 */
export const ANKI_ERROR_WORD_AUDIO_FIELD_CONFLICT = 'anki_word_audio_field_conflict';

export interface AnkiWordAudioRequest {
  language: TtsLanguage;
  text: string;
}

export interface AnkiPronunciationSource {
  language: TtsLanguage;
  surface: string;
}

/** 制卡用的一行/一段分词结果（`/api/lyrics-metadata` 的 `tokens` 子集）。 */
export interface AnkiToken {
  surface: string;
  base: string;
  reading?: string;
  pos?: string;
}

export const ANKI_PARAGRAPH_BLOCK_ID_MAX_LENGTH = 128;
export const ANKI_PARAGRAPH_TEXT_MAX_LENGTH = 4000;
export const ANKI_WORD_DEFINITION_MAX_LENGTH = 4000;

export interface AnkiLyricLine {
  time: number;
  rawText: string;
  translationText?: string;
  /** 该行的分词结果；制卡用它生成 `SentFuriganaN` 的注音与目标词 `<b>` 高亮。 */
  tokens?: AnkiToken[];
}

/**
 * 完整 Suta 段落的只读快照。
 *
 * 制卡弹窗只展示并提交所选段落，不提供手工改写原文或翻译。`selectedLines` 仍保留
 * 该段落的原始源行、顺序与分词；主进程仅当 `text` 与源行拼接结果一致时复用源分词，
 * 避免任何不一致的文本快照生成错位注音或高亮。
 */
export interface AnkiParagraphDraft {
  blockId: string;
  text: string;
  translation: string;
}

export interface AnkiCardPayload {
  baseForm: string;
  reading: string;
  songId: string;
  selectedLines: AnkiLyricLine[];
  /** 可选：使用完整 Suta 段落及其「整段意思」时的只读快照。 */
  paragraphDraft?: AnkiParagraphDraft;
  deckName: string;
  /** 空字符串 = 自动发现（按字段形状 + 版本号在已装笔记类型里挑选）。 */
  noteType: string;
  ankiConnectUrl: string;
  audioFilePath: string;
  audioStartSec: number;
  audioEndSec: number;
  /** 播放源的有效线性增益（主控 × 音量补偿，已钳位 0..1），切片按其缩放。 */
  songVolumeGain: number;
  /** 目标词的词性（词卡入口带 `selectedToken.pos` 时写入 profile 的 `extras.posField`）。 */
  pos?: string;
  /** 当前歌曲标题（`{source}` 模板标记；无法确定时缺省）。 */
  sourceTitle?: string;
  /**
   * 本次生效的笔记类型 profile（设置页的字段映射结果）。
   *
   * 缺省 = 按字段形状自动发现内置 profile（旧客户端行为不变）。
   * profile 只含意图，不含模板 HTML/CSS；字段名由主进程对实时模型再校验一次。
   */
  profile?: AnkiNoteTypeProfile;
  /** 写卡成功后是否调用 AnkiConnect `sync`（失败只 warning，不回滚卡片）。 */
  syncAfterAdd?: boolean;
  /** 可选：截图时间（秒）。存在即请求附上该本地视频画面；视频路径只能由 Main 解析。 */
  videoStillTimeSec?: number;
  /** 可选：为该词单独合成一份 TTS 音频（新建笔记且存在可用单词音频字段时生效）。 */
  wordAudio?: AnkiWordAudioRequest;
  /** 可选：单词词典释义纯文本（新建笔记写入 profile.extras.definitionField）。 */
  wordDefinition?: string;
}

/** 弹窗打开时预查目标牌组是否已有同词笔记（只读，不写 Anki）。 */
export interface AnkiWordLookupRequest {
  baseForm: string;
  ankiConnectUrl: string;
  deckName: string;
  /** 空字符串 = 自动发现内置 profile。 */
  noteType: string;
  profile?: AnkiNoteTypeProfile;
}

export interface AnkiExistingNoteInfo {
  noteId: number;
  matchField: string;
  /** 第一个空例句槽的 0-based 下标；没有空槽时为 null。 */
  emptySlotIndex: number | null;
  emptySlotCount: number;
  slotCount: number;
}

export interface AnkiWordLookupResult {
  status: 'ok' | 'error';
  message?: string;
  code?: string;
  params?: Record<string, string | number>;
  modelName?: string;
  duplicatePolicy?: AnkiDuplicatePolicy;
  existing: AnkiExistingNoteInfo | null;
}

/** Main 从索引库解析的视频来源；绝不从客户端 HTTP body 接收路径。 */
export type AnkiResolvedVideoSource = { kind: 'local'; path: string } | { kind: 'webdav' };

export interface AnkiVideoStillCaptureInput {
  videoFilePath: string;
  timeSec: number;
  outputDir: string;
  filename: string;
}

export type AnkiVideoStillCapture = (input: AnkiVideoStillCaptureInput) => Promise<string>;

/** 单词音频合成结果（与 `@okashi/tts` 的 `SynthesizeResult` 结构兼容，避免共享层反向依赖包）。 */
export interface AnkiWordAudioSynthesisResult {
  data: Uint8Array;
  mimeType: string;
}

/** Main-only 提交上下文（第二参数）：用于解析后的媒体来源或内部截图输入，不属于客户端 payload。 */
export interface AnkiCardSubmitContext {
  videoSource?: AnkiResolvedVideoSource | null;
  /** 处理器已确认外链音源未缓存：跳过例句音频的必填/切片校验，仍生成文字卡。 */
  skipSentenceAudio?: boolean;
  /** 内部例句音频切片入口；缺省使用 FFmpeg。 */
  sliceSentenceAudio?: (
    inputPath: string,
    startSec: number,
    endSec: number,
    outputDir: string,
    filename: string,
    volumeGain: number
  ) => Promise<string>;
  /** 内部截图入口；缺省使用 FFmpeg 取帧。 */
  captureVideoStill?: AnkiVideoStillCapture;
  /** 内部单词音频合成入口（测试可注入）；缺省使用 TTS 服务。 */
  synthesizeWordAudio?: (language: TtsLanguage, text: string) => Promise<AnkiWordAudioSynthesisResult>;
}

/**
 * `skipped` = 重复策略为 `skip` 且已存在同词笔记：不是失败，也没有写入任何东西。
 * 渲染层需要把它当作「未提交」的提示，而不是成功关闭弹窗。
 */
export type AnkiSubmitStatus = 'added' | 'appended' | 'skipped' | 'error';

export interface AnkiSubmitResult {
  status: AnkiSubmitStatus;
  message: string;
  code?: string;
  params?: Record<string, string | number>;
  noteId?: number;
  /** 出卡成功但用户需要注意的事项（目标词未命中 / 新词无释义），在结果区逐条展示。 */
  warnings?: string[];
}

export interface DuplicateNoteInfo {
  noteId: number;
  existingSentences: string;
}

export interface AnkiModalTarget {
  baseForm: string;
  reading: string;
  songId: string;
  hitTime: number;
  /** 词卡入口的 token 词性（可选，用于写入 `VocabPoS`）。 */
  pos?: string;
  /** 从 Suta 段落分词视图点词时，记录当前来源块，供重叠段落优先选择。 */
  paragraphBlockId?: string;
  /** 弹窗建议的单词发音来源；Main 渲染层据此填充 `wordAudio` 请求。 */
  pronunciationSource?: AnkiPronunciationSource;
}

export type FfmpegSource = 'system' | 'managed' | 'missing';

export interface FfmpegStatus {
  source: FfmpegSource;
  available: boolean;
  version: string | null;
  managedInstalled: boolean;
  managedPath: string;
  downloadSupported: boolean;
  downloading: boolean;
  progressPercent: number | null;
  receivedBytes: number;
  totalBytes: number;
  error: string | null;
}

export interface FfmpegDownloadResponse {
  accepted: true;
}

export interface FfmpegRemoveResponse {
  removed: true;
}
