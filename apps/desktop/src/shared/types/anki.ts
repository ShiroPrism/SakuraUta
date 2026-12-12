import type { AnkiNoteTypeProfile } from './ankiProfile.js';

/** 制卡用的一行/一段分词结果（`/api/lyrics-metadata` 的 `tokens` 子集）。 */
export interface AnkiToken {
  surface: string;
  base: string;
  reading?: string;
  pos?: string;
}

export interface AnkiLyricLine {
  time: number;
  rawText: string;
  translationText?: string;
  /** 该行的分词结果；制卡用它生成 `SentFuriganaN` 的注音与目标词 `<b>` 高亮。 */
  tokens?: AnkiToken[];
}

export interface AnkiCardPayload {
  baseForm: string;
  reading: string;
  songId: string;
  selectedLines: AnkiLyricLine[];
  deckName: string;
  /** 空字符串 = 自动发现（按字段形状 + 版本号在已装笔记类型里挑选）。 */
  noteType: string;
  ankiConnectUrl: string;
  audioFilePath: string;
  audioStartSec: number;
  audioEndSec: number;
  /** 播放时的有效线性增益（主控 × 歌曲音量补偿，已钳位 0..1）；切片按它缩放，所听即所得。 */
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
