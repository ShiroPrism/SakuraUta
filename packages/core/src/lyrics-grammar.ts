/**
 * Lyrics Grammar Sidecar v4 的跨层契约。
 *
 * 本文件是 Schema v4、纯正文身份（无时间轴、无文件名/songId）、contentHash 与
 * 严格正文锚定的唯一来源。reader 只接受 Schema v4；renderer 只消费这里导出的类型。
 */

import { classifyTimedLyricLines } from './lyric-text.js';

export const LYRICS_GRAMMAR_ANALYSIS_SCHEMA = 'sakurauta.lyrics-grammar-analysis';
export const LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION = 4 as const;
export const LYRICS_GRAMMAR_PROJECTION_VERSION = 'sakurauta-lrc-content-projection-v3';
export const LYRICS_GRAMMAR_LINE_ID_VERSION = 'sakurauta-lyric-line-id-v3';
export const LYRICS_GRAMMAR_MIN_REPETITION_CODE_POINTS = 8;

export interface GrammarLabel {
  namespace: string;
  key: string;
  display?: string;
}

/** 磁盘态源码片段；正文由当前 LRC 投影在补水阶段恢复。 */
export interface GrammarSourceSegment {
  lineId: string;
  start: number;
  end: number;
}

/** 运行态源码片段；text 由投影按码点区间切片得到。 */
export interface HydratedGrammarSourceSegment extends GrammarSourceSegment {
  text: string;
}

/** 运行态歌词行（由主进程在内存中从 LRC 投影注入）。 */
export interface HydratedGrammarAnalysisLineV4 {
  lineId: string;
  sourceOrder: number;
  timeMs: number;
  text: string;
  role: 'text';
  language: string;
}

export interface GrammarRepetitionOccurrence {
  occurrenceId: string;
  blockId: string;
  sourceSegments: GrammarSourceSegment[];
}

export interface GrammarRepetitionGroup {
  repetitionId: string;
  occurrences: GrammarRepetitionOccurrence[];
}

export type HydratedGrammarRepetitionOccurrence = Omit<GrammarRepetitionOccurrence, 'sourceSegments'> & {
  sourceSegments: HydratedGrammarSourceSegment[];
};

export interface HydratedGrammarRepetitionGroup extends Omit<GrammarRepetitionGroup, 'occurrences'> {
  occurrences: HydratedGrammarRepetitionOccurrence[];
}

export interface GrammarMeaningOverride {
  reason: string;
  text: string;
}

export interface GrammarMeaningUnitOccurrence {
  occurrenceId: string;
  blockId: string;
  sourceSegments: GrammarSourceSegment[];
  semanticOverride?: GrammarMeaningOverride;
}

export interface GrammarMeaningUnit {
  meaningUnitId: string;
  text: string;
  labels: GrammarLabel[];
  confidence: number;
  occurrences: GrammarMeaningUnitOccurrence[];
}

export type HydratedGrammarMeaningUnitOccurrence = Omit<GrammarMeaningUnitOccurrence, 'sourceSegments'> & {
  sourceSegments: HydratedGrammarSourceSegment[];
};

export interface HydratedGrammarMeaningUnit extends Omit<GrammarMeaningUnit, 'occurrences'> {
  occurrences: HydratedGrammarMeaningUnitOccurrence[];
}

export interface GrammarMeaningPart {
  meaningUnitOccurrenceId: string;
  textBefore?: string;
}

export interface GrammarBlockMeaning {
  parts: GrammarMeaningPart[];
}

/** Schema v4 磁盘块（不含起止时间字段）。 */
export interface GrammarBlockV4 {
  blockId: string;
  lineIds: string[];
  meaning: GrammarBlockMeaning;
  register?: string;
  labels: GrammarLabel[];
  confidence: number;
  notes?: string;
}

/** 运行态补水后的学习块（由主进程在内存中从 LRC 注入起止时间）。 */
export type HydratedGrammarBlockV4 = GrammarBlockV4 & {
  startTimeMs: number;
  endTimeMs: number;
};

export type GrammarPhraseKind = 'token' | 'phrase' | 'clause' | 'sentence' | 'discourse';

export interface GrammarPhraseOverride {
  reason: string;
  role?: string;
  labels?: GrammarLabel[];
  explanation?: string;
  gloss?: string;
  notes?: string;
  alternatives?: string[];
}

export interface GrammarPhraseOccurrence {
  occurrenceId: string;
  blockId: string;
  sourceSegments: GrammarSourceSegment[];
  semanticOverride?: GrammarPhraseOverride;
}

export interface GrammarPhraseV4 {
  phraseId: string;
  kind: GrammarPhraseKind;
  surface: string;
  role: string;
  labels: GrammarLabel[];
  explanation: string;
  gloss?: string;
  confidence: number;
  alternatives?: string[];
  notes?: string;
  occurrences: GrammarPhraseOccurrence[];
}

export type HydratedGrammarPhraseOccurrence = Omit<GrammarPhraseOccurrence, 'sourceSegments'> & {
  sourceSegments: HydratedGrammarSourceSegment[];
};

export interface HydratedGrammarPhraseV4 extends Omit<GrammarPhraseV4, 'occurrences'> {
  occurrences: HydratedGrammarPhraseOccurrence[];
}

export interface GrammarRelationV4 {
  relationId: string;
  fromPhraseId: string;
  toPhraseId: string;
  type: string;
  labels: GrammarLabel[];
  explanation?: string;
  confidence: number;
}

export interface GrammarScopeV4 {
  blockIds: string[];
  phraseId?: string;
  occurrenceIds?: string[];
}

export interface GrammarNoteV4 {
  noteId: string;
  scope: GrammarScopeV4;
  explanation: string;
  labels: GrammarLabel[];
  confidence: number;
}

export type GrammarUncertaintyKind = 'ambiguity' | 'translation' | 'syntax' | 'register' | 'cultural' | 'other';

export interface GrammarUncertaintyV4 {
  uncertaintyId: string;
  scope: GrammarScopeV4;
  kind: GrammarUncertaintyKind;
  message: string;
  alternatives: string[];
  confidence?: number;
}

/** Schema v4 磁盘数据结构（无 lines、时间轴、lrcFile / songId）。 */
export interface GrammarAnalysisV4 {
  schema: typeof LYRICS_GRAMMAR_ANALYSIS_SCHEMA;
  schemaVersion: typeof LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION;
  source: {
    sourceLanguages: string[];
    lineCount: number;
    contentHash: string;
  };
  repetitionGroups: GrammarRepetitionGroup[];
  meaningUnits: GrammarMeaningUnit[];
  blocks: GrammarBlockV4[];
  phrases: GrammarPhraseV4[];
  relations: GrammarRelationV4[];
  grammarNotes: GrammarNoteV4[];
  uncertainties: GrammarUncertaintyV4[];
  extensions: Record<string, unknown> & {
    learnerLanguage: string;
  };
}

/** 主进程按当前 LRC 锚定并补水后的运行态分析对象（供 IPC / renderer 消费）。 */
export interface HydratedGrammarAnalysisV4 extends Omit<
  GrammarAnalysisV4,
  'repetitionGroups' | 'meaningUnits' | 'blocks' | 'phrases'
> {
  lines: HydratedGrammarAnalysisLineV4[];
  repetitionGroups: HydratedGrammarRepetitionGroup[];
  meaningUnits: HydratedGrammarMeaningUnit[];
  blocks: HydratedGrammarBlockV4[];
  phrases: HydratedGrammarPhraseV4[];
}

export interface GrammarLineInput {
  time: number;
  rawText: string;
}

export interface GrammarProjectionLine {
  lineId: string;
  sourceOrder: number;
  timeMs: number;
  text: string;
  role: 'text';
}

export interface GrammarContentProjection {
  lineCount: number;
  contentHash: string;
  lines: GrammarProjectionLine[];
}

export type GrammarAlignment = 'full';

export type GrammarSidecarInvalidCode =
  | 'lrc-unreadable'
  | 'lrc-too-large'
  | 'lrc-invalid-utf8'
  | 'sidecar-unreadable'
  | 'sidecar-too-large'
  | 'sidecar-invalid-utf8'
  | 'sidecar-symlink'
  | 'sidecar-escaped'
  | 'json-parse'
  | 'unsupported-bundle-version'
  | 'bundle-invalid'
  | 'unsupported-schema-version'
  | 'schema-invalid'
  | 'source-mismatch'
  | 'reference-invalid';

export type GrammarSidecarResult =
  | {
      status: 'ready';
      contentHash: string;
      alignment: GrammarAlignment;
      matchedLineCount: number;
      totalLineCount: number;
      unmatchedLineCount: number;
      analysis: HydratedGrammarAnalysisV4;
    }
  | { status: 'missing'; contentHash: string }
  | { status: 'unsupported'; reason: 'video' | 'non-lrc' | 'remote' }
  | { status: 'invalid'; code: GrammarSidecarInvalidCode; message: string }
  | { status: 'unmatched'; expected: string; actual: string };

const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;
const ID_PATTERN = /^[a-z][a-z0-9_-]{2,63}$/;
const SOURCE_LANGUAGE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/;
const LANGUAGE_PATTERN = /^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/;
const LABEL_NAMESPACE_PATTERN = /^[a-z][a-z0-9:-]{1,31}$/;
const HTML_TAG_PATTERN = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/u;
const HTML_DECL_PATTERN = /<![A-Za-z]|<\?/iu;
const HTML_ENTITY_PATTERN = /&(?:#\d+|#[xX][0-9A-Fa-f]+|[A-Za-z][A-Za-z0-9]+);/u;
const ABSOLUTE_PATH_PATTERN = /^(?:[A-Za-z]:[\\/]|\\\\|\/(?:[^/\s]+\/)+|file:\/\/)/iu;
const WINDOWS_ABSOLUTE_PATH_PATTERN = /[A-Za-z]:[\\/]/u;
const FILE_URI_PATTERN = /file:\/\//iu;
const FORBIDDEN_TRANSLATION_KEY_PATTERN = /translat/iu;
const CJK_LEARNER_LANGUAGE_PREFIXES = new Set(['zh', 'ja', 'ko', 'yue']);
const CJK_TEXT_PATTERN = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/u;
const ASCII_LETTER_PATTERN = /^[A-Za-z]$/u;
const UNICODE_LETTER_PATTERN = /^\p{L}$/u;
const MAX_CONTENT_GUARD_DEPTH = 64;

/**
 * v4 的规范 JSON Schema。读取器执行这份对象，不另写结构字段清单。
 * 只支持本协议实际使用的 JSON Schema 子集；遇到未知关键字 fail closed。
 */
export const LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA: Readonly<Record<string, unknown>> = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://sakurauta.app/schemas/lyrics-grammar-sidecar/v4.json',
  title: 'Lyrics Grammar Analysis Sidecar v4',
  description:
    'A timestamp-free, content-only grammar analysis sidecar with canonical entities, exact occurrences, and composed block meaning.',
  type: 'object',
  additionalProperties: false,
  required: [
    'schema',
    'schemaVersion',
    'source',
    'repetitionGroups',
    'meaningUnits',
    'blocks',
    'phrases',
    'relations',
    'grammarNotes',
    'uncertainties',
    'extensions'
  ],
  properties: {
    schema: { const: LYRICS_GRAMMAR_ANALYSIS_SCHEMA },
    schemaVersion: { const: LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION },
    source: {
      type: 'object',
      additionalProperties: false,
      required: ['sourceLanguages', 'lineCount', 'contentHash'],
      properties: {
        sourceLanguages: {
          type: 'array',
          minItems: 1,
          items: { type: 'string', pattern: SOURCE_LANGUAGE_PATTERN.source }
        },
        lineCount: { type: 'integer', minimum: 1 },
        contentHash: { $ref: '#/$defs/hash' }
      }
    },
    repetitionGroups: {
      type: 'array',
      items: { $ref: '#/$defs/repetitionGroup' }
    },
    meaningUnits: {
      type: 'array',
      items: { $ref: '#/$defs/meaningUnit' }
    },
    blocks: {
      type: 'array',
      minItems: 1,
      items: { $ref: '#/$defs/block' }
    },
    phrases: { type: 'array', items: { $ref: '#/$defs/phrase' } },
    relations: { type: 'array', items: { $ref: '#/$defs/relation' } },
    grammarNotes: { type: 'array', items: { $ref: '#/$defs/grammarNote' } },
    uncertainties: { type: 'array', items: { $ref: '#/$defs/uncertainty' } },
    extensions: {
      type: 'object',
      additionalProperties: true,
      required: ['learnerLanguage'],
      properties: {
        learnerLanguage: { type: 'string', pattern: LANGUAGE_PATTERN.source }
      }
    }
  },
  $defs: {
    hash: { type: 'string', pattern: HASH_PATTERN.source },
    id: { type: 'string', pattern: ID_PATTERN.source },
    label: {
      type: 'object',
      additionalProperties: false,
      required: ['namespace', 'key'],
      properties: {
        namespace: { type: 'string', pattern: LABEL_NAMESPACE_PATTERN.source },
        key: { type: 'string', minLength: 1, maxLength: 64 },
        display: { type: 'string', maxLength: 120 }
      }
    },
    segment: {
      type: 'object',
      additionalProperties: false,
      required: ['lineId', 'start', 'end'],
      properties: {
        lineId: { $ref: '#/$defs/id' },
        start: { type: 'integer', minimum: 0 },
        end: { type: 'integer', minimum: 1 }
      }
    },
    repetitionOccurrence: {
      type: 'object',
      additionalProperties: false,
      required: ['occurrenceId', 'blockId', 'sourceSegments'],
      properties: {
        occurrenceId: { $ref: '#/$defs/id' },
        blockId: { $ref: '#/$defs/id' },
        sourceSegments: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/$defs/segment' }
        }
      }
    },
    repetitionGroup: {
      type: 'object',
      additionalProperties: false,
      required: ['repetitionId', 'occurrences'],
      properties: {
        repetitionId: { $ref: '#/$defs/id' },
        occurrences: {
          type: 'array',
          minItems: 2,
          items: { $ref: '#/$defs/repetitionOccurrence' }
        }
      }
    },
    meaningOverride: {
      type: 'object',
      additionalProperties: false,
      required: ['reason', 'text'],
      properties: {
        reason: { type: 'string', minLength: 1, maxLength: 240 },
        text: { type: 'string', minLength: 1, maxLength: 2000 }
      }
    },
    meaningUnitOccurrence: {
      type: 'object',
      additionalProperties: false,
      required: ['occurrenceId', 'blockId', 'sourceSegments'],
      properties: {
        occurrenceId: { $ref: '#/$defs/id' },
        blockId: { $ref: '#/$defs/id' },
        sourceSegments: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/$defs/segment' }
        },
        semanticOverride: { $ref: '#/$defs/meaningOverride' }
      }
    },
    meaningUnit: {
      type: 'object',
      additionalProperties: false,
      required: ['meaningUnitId', 'text', 'labels', 'confidence', 'occurrences'],
      properties: {
        meaningUnitId: { $ref: '#/$defs/id' },
        text: { type: 'string', minLength: 1, maxLength: 2000 },
        labels: { type: 'array', items: { $ref: '#/$defs/label' } },
        confidence: { type: 'number', minimum: 0, maximum: 1 },
        occurrences: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/$defs/meaningUnitOccurrence' }
        }
      }
    },
    meaningPart: {
      type: 'object',
      additionalProperties: false,
      required: ['meaningUnitOccurrenceId'],
      properties: {
        meaningUnitOccurrenceId: { $ref: '#/$defs/id' },
        textBefore: { type: 'string', maxLength: 120 }
      }
    },
    blockMeaning: {
      type: 'object',
      additionalProperties: false,
      required: ['parts'],
      properties: {
        parts: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/$defs/meaningPart' }
        }
      }
    },
    block: {
      type: 'object',
      additionalProperties: false,
      required: ['blockId', 'lineIds', 'meaning', 'labels', 'confidence'],
      properties: {
        blockId: { $ref: '#/$defs/id' },
        lineIds: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/$defs/id' }
        },
        meaning: { $ref: '#/$defs/blockMeaning' },
        register: { type: 'string', maxLength: 80 },
        labels: { type: 'array', items: { $ref: '#/$defs/label' } },
        confidence: { type: 'number', minimum: 0, maximum: 1 },
        notes: { type: 'string' }
      }
    },
    phraseOverride: {
      type: 'object',
      additionalProperties: false,
      required: ['reason'],
      properties: {
        reason: { type: 'string', minLength: 1, maxLength: 240 },
        role: { type: 'string', minLength: 1, maxLength: 60 },
        labels: { type: 'array', items: { $ref: '#/$defs/label' } },
        explanation: { type: 'string', minLength: 1 },
        gloss: { type: 'string' },
        notes: { type: 'string' },
        alternatives: { type: 'array', items: { type: 'string' } }
      }
    },
    phraseOccurrence: {
      type: 'object',
      additionalProperties: false,
      required: ['occurrenceId', 'blockId', 'sourceSegments'],
      properties: {
        occurrenceId: { $ref: '#/$defs/id' },
        blockId: { $ref: '#/$defs/id' },
        sourceSegments: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/$defs/segment' }
        },
        semanticOverride: { $ref: '#/$defs/phraseOverride' }
      }
    },
    phrase: {
      type: 'object',
      additionalProperties: false,
      required: ['phraseId', 'kind', 'surface', 'role', 'labels', 'explanation', 'confidence', 'occurrences'],
      properties: {
        phraseId: { $ref: '#/$defs/id' },
        kind: { enum: ['token', 'phrase', 'clause', 'sentence', 'discourse'] },
        surface: { type: 'string', minLength: 1 },
        role: { type: 'string', minLength: 1, maxLength: 60 },
        labels: { type: 'array', items: { $ref: '#/$defs/label' } },
        explanation: { type: 'string', minLength: 1 },
        gloss: { type: 'string' },
        confidence: { type: 'number', minimum: 0, maximum: 1 },
        alternatives: { type: 'array', items: { type: 'string' } },
        notes: { type: 'string' },
        occurrences: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/$defs/phraseOccurrence' }
        }
      }
    },
    relation: {
      type: 'object',
      additionalProperties: false,
      required: ['relationId', 'fromPhraseId', 'toPhraseId', 'type', 'labels', 'confidence'],
      properties: {
        relationId: { $ref: '#/$defs/id' },
        fromPhraseId: { $ref: '#/$defs/id' },
        toPhraseId: { $ref: '#/$defs/id' },
        type: { type: 'string', minLength: 1, maxLength: 64 },
        labels: { type: 'array', items: { $ref: '#/$defs/label' } },
        explanation: { type: 'string' },
        confidence: { type: 'number', minimum: 0, maximum: 1 }
      }
    },
    scope: {
      type: 'object',
      additionalProperties: false,
      required: ['blockIds'],
      properties: {
        blockIds: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/$defs/id' }
        },
        phraseId: { $ref: '#/$defs/id' },
        occurrenceIds: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/$defs/id' }
        }
      }
    },
    grammarNote: {
      type: 'object',
      additionalProperties: false,
      required: ['noteId', 'scope', 'explanation', 'labels', 'confidence'],
      properties: {
        noteId: { $ref: '#/$defs/id' },
        scope: { $ref: '#/$defs/scope' },
        explanation: { type: 'string', minLength: 1 },
        labels: { type: 'array', items: { $ref: '#/$defs/label' } },
        confidence: { type: 'number', minimum: 0, maximum: 1 }
      }
    },
    uncertainty: {
      type: 'object',
      additionalProperties: false,
      required: ['uncertaintyId', 'scope', 'kind', 'message', 'alternatives'],
      properties: {
        uncertaintyId: { $ref: '#/$defs/id' },
        scope: { $ref: '#/$defs/scope' },
        kind: { enum: ['ambiguity', 'translation', 'syntax', 'register', 'cultural', 'other'] },
        message: { type: 'string', minLength: 1 },
        alternatives: { type: 'array', items: { type: 'string' } },
        confidence: { type: 'number', minimum: 0, maximum: 1 }
      }
    }
  }
};

const INVALID_MESSAGES: Record<GrammarSidecarInvalidCode, string> = {
  'lrc-unreadable': '当前歌词文件无法读取',
  'lrc-too-large': '当前歌词文件过大',
  'lrc-invalid-utf8': '当前歌词文件不是有效的 UTF-8',
  'sidecar-unreadable': '歌词学习包无法读取',
  'sidecar-too-large': '歌词学习包过大',
  'sidecar-invalid-utf8': '歌词学习包不是有效的 UTF-8',
  'sidecar-symlink': '歌词学习包不能是符号链接',
  'sidecar-escaped': '歌词学习包路径无效',
  'json-parse': '歌词学习包不是有效的 JSON',
  'unsupported-bundle-version': '歌词学习包格式版本不受支持',
  'bundle-invalid': '歌词学习包容器格式无效',
  'unsupported-schema-version': '内嵌语法分析不是 Schema v4（旧版 v1/v2/v3 需迁移或重新生成）。',
  'schema-invalid': '内嵌语法分析不符合 Schema v4',
  'source-mismatch': '内嵌语法分析与当前歌曲不匹配',
  'reference-invalid': '内嵌语法分析包含无效的行、occurrence 或引用'
};

export function grammarSidecarInvalidMessage(code: GrammarSidecarInvalidCode): string {
  return INVALID_MESSAGES[code];
}

export function grammarInvalid(code: GrammarSidecarInvalidCode): Extract<GrammarSidecarResult, { status: 'invalid' }> {
  return { status: 'invalid', code, message: grammarSidecarInvalidMessage(code) };
}

export function codePointLength(text: string): number {
  return [...text].length;
}

export function sliceByCodePoint(text: string, start: number, end: number): string {
  return [...text].slice(start, end).join('');
}

const LEFT_SPACE_PUNCTUATION = new Set([...',.!?;:…)]}"\'”’»']);
const RIGHT_SPACE_PUNCTUATION = new Set([...'([{"\'`“‘’«¡¿']);
const NO_SPACE_AFTER_CHARS = new Set([...'([{-/「『（【']);
const NO_SPACE_BEFORE_CHARS = new Set([...',.!?;:…)]}、。！？』」）】']);
const WHITESPACE_CHAR_PATTERN = /^\s$/u;
const COMBINING_MARK_PATTERN = /^\p{M}$/u;
const LETTER_OR_NUMBER_PATTERN = /^[\p{L}\p{N}]$/u;

function isNoSpaceScriptChar(ch: string): boolean {
  const code = ch.codePointAt(0);
  if (code === undefined) {
    return false;
  }
  return (
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0x3040 && code <= 0x309f) ||
    (code >= 0x30a0 && code <= 0x30ff) ||
    (code >= 0x3100 && code <= 0x312f) ||
    (code >= 0x31a0 && code <= 0x31bf) ||
    (code >= 0x31f0 && code <= 0x31ff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff01 && code <= 0xff60) ||
    (code >= 0xff65 && code <= 0xff9f) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x0e00 && code <= 0x0e7f) ||
    (code >= 0x0e80 && code <= 0x0eff) ||
    (code >= 0x0f00 && code <= 0x0fff) ||
    (code >= 0x1000 && code <= 0x109f) ||
    (code >= 0x1780 && code <= 0x17ff) ||
    (code >= 0x20000 && code <= 0x2fa1f) ||
    (code >= 0x30000 && code <= 0x323af)
  );
}

function isSpacedWordChar(ch: string): boolean {
  return LETTER_OR_NUMBER_PATTERN.test(ch) && !isNoSpaceScriptChar(ch);
}

function lastBaseChar(text: string): string {
  const points = [...text];
  for (let index = points.length - 1; index >= 0; index -= 1) {
    if (!COMBINING_MARK_PATTERN.test(points[index])) {
      return points[index];
    }
  }
  return '';
}

function needsJoinSpace(left: string, right: string): boolean {
  const leftPoints = [...left];
  const rightPoints = [...right];
  if (leftPoints.length === 0 || rightPoints.length === 0) {
    return false;
  }
  const lastLeft = leftPoints[leftPoints.length - 1];
  const firstRight = rightPoints[0];
  if (WHITESPACE_CHAR_PATTERN.test(lastLeft) || WHITESPACE_CHAR_PATTERN.test(firstRight)) {
    return false;
  }
  if (COMBINING_MARK_PATTERN.test(firstRight)) {
    return false;
  }
  const lastBase = lastBaseChar(left);
  if (!lastBase) {
    return false;
  }
  const leftOk = isSpacedWordChar(lastBase) || LEFT_SPACE_PUNCTUATION.has(lastBase);
  const rightOk = isSpacedWordChar(firstRight) || RIGHT_SPACE_PUNCTUATION.has(firstRight);
  return leftOk && rightOk;
}

/**
 * 按文字脚本与标点衔接相邻文本片段：英语等有词距文字自动补一个空格，
 * 中日文等无词距文字不额外插空格；已有边界空白或贴靠标点不重复补空格。
 */
export function joinSegmentTexts(texts: Iterable<string>): string {
  const parts: string[] = [];
  for (const text of texts) {
    if (!text) {
      continue;
    }
    if (parts.length > 0 && needsJoinSpace(parts[parts.length - 1], text)) {
      parts.push(' ');
    }
    parts.push(text);
  }
  return parts.join('');
}

function isValidPhraseSurface(surface: string, texts: Iterable<string>): boolean {
  const rawItems: string[] = [];
  for (const text of texts) {
    if (text) {
      rawItems.push(text);
    }
  }
  if (!surface || rawItems.length === 0) {
    return false;
  }

  const merged: string[] = [rawItems[0]];
  for (let index = 1; index < rawItems.length; index += 1) {
    const item = rawItems[index];
    const firstPoint = [...item][0];
    if (firstPoint && COMBINING_MARK_PATTERN.test(firstPoint)) {
      merged[merged.length - 1] += item;
    } else {
      merged.push(item);
    }
  }

  const chunks = merged.map((chunk) => chunk.normalize('NFC'));
  const normalizedSurface = surface.normalize('NFC');
  if (!normalizedSurface.startsWith(chunks[0])) {
    return false;
  }
  let cursor = chunks[0].length;

  for (let index = 1; index < chunks.length; index += 1) {
    const prev = chunks[index - 1];
    const curr = chunks[index];
    const prevPoints = [...prev];
    const currPoints = [...curr];
    const prevLast = prevPoints[prevPoints.length - 1];
    const currFirst = currPoints[0];

    if (needsJoinSpace(prev, curr)) {
      if (!normalizedSurface.startsWith(' ', cursor)) {
        return false;
      }
      cursor += 1;
    } else if (
      WHITESPACE_CHAR_PATTERN.test(prevLast) ||
      WHITESPACE_CHAR_PATTERN.test(currFirst) ||
      NO_SPACE_AFTER_CHARS.has(prevLast) ||
      NO_SPACE_BEFORE_CHARS.has(currFirst)
    ) {
      // Existing boundary whitespace or attaching punctuation requires direct concatenation.
    } else if (normalizedSurface.startsWith(' ', cursor)) {
      // CJK / no-space cross-line boundaries permit an optional single ASCII space.
      cursor += 1;
    }

    if (!normalizedSurface.startsWith(curr, cursor)) {
      return false;
    }
    cursor += curr.length;
  }

  return cursor === normalizedSurface.length;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** 1-based 补零顺序行 ID（`l_001`, `l_002`, ...）。 */
export function grammarLineId(sourceOrder: number): string {
  return `l_${String(sourceOrder + 1).padStart(3, '0')}`;
}

export async function computeGrammarContentHash(texts: readonly string[]): Promise<string> {
  const payload = [
    LYRICS_GRAMMAR_PROJECTION_VERSION,
    String(texts.length),
    ...texts.map((text) => text.normalize('NFC'))
  ].join('\n');
  return `sha256:${await sha256Hex(payload)}`;
}

/**
 * 从已按 ADR-0017 过滤的 LRC 解析行建立纯正文规范投影（无 songId/文件名依赖）。
 *
 * 输入保持解析器的物理文件顺序；同时间戳第 1 条为正文、其余为译文（core 的
 * `classifyTimedLyricLines`）。空文本行不进入投影。
 */
export async function buildLrcContentProjection(
  linesInput: readonly GrammarLineInput[]
): Promise<GrammarContentProjection> {
  const ordered = linesInput.filter((line) => line.rawText.trim().length > 0);
  const textLines = classifyTimedLyricLines(ordered).text;
  const lines: GrammarProjectionLine[] = [];

  for (const line of textLines) {
    const sourceOrder = lines.length;
    const timeMs = Math.max(0, Math.round(line.time * 1000));
    const lineId = grammarLineId(sourceOrder);
    lines.push({
      lineId,
      sourceOrder,
      timeMs,
      text: line.rawText,
      role: 'text'
    });
  }

  return {
    lineCount: lines.length,
    contentHash: await computeGrammarContentHash(lines.map((line) => line.text)),
    lines
  };
}

interface SchemaIssue {
  path: string;
  keyword: string;
}

interface BlockView {
  blockId: string;
  lineIds: string[];
  lineRawRanges: Map<string, { start: number; end: number }>;
  lineIndexes: Map<string, number>;
  normalizedText: string;
  rawToNormalized: Array<number | null>;
}

interface OccurrenceRange {
  ownerId: string;
  occurrenceId: string;
  blockId: string;
  start: number;
  end: number;
  normalizedText: string;
  lineIds: string[];
}

const ALLOWED_SCHEMA_KEYWORDS = new Set([
  '$schema',
  '$id',
  'title',
  'description',
  '$defs',
  '$ref',
  'type',
  'additionalProperties',
  'required',
  'properties',
  'const',
  'enum',
  'minimum',
  'maximum',
  'minItems',
  'maxItems',
  'minLength',
  'maxLength',
  'pattern',
  'items'
]);

function schemaIssue(path: string, keyword: string): SchemaIssue {
  return { path, keyword };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasDuplicates<T>(values: readonly T[]): boolean {
  return new Set(values).size !== values.length;
}

function resolveJsonPointer(root: Readonly<Record<string, unknown>>, ref: string): unknown {
  if (!ref.startsWith('#/')) {
    return undefined;
  }
  let cursor: unknown = root;
  for (const rawPart of ref.slice(2).split('/')) {
    const part = rawPart.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!isRecord(cursor) || !(part in cursor)) {
      return undefined;
    }
    cursor = cursor[part];
  }
  return cursor;
}

function hasType(value: unknown, type: string): boolean {
  if (type === 'null') return value === null;
  if (type === 'object') return isRecord(value);
  if (type === 'array') return Array.isArray(value);
  if (type === 'string') return typeof value === 'string';
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (type === 'boolean') return typeof value === 'boolean';
  return false;
}

function validateSchemaValue(
  value: unknown,
  schema: unknown,
  root: Readonly<Record<string, unknown>>,
  path: string,
  issues: SchemaIssue[]
): void {
  if (schema === true) {
    return;
  }
  if (schema === false) {
    issues.push(schemaIssue(path, 'false-schema'));
    return;
  }
  if (!isRecord(schema)) {
    issues.push(schemaIssue(path, 'invalid-schema'));
    return;
  }

  for (const keyword of Object.keys(schema)) {
    if (!ALLOWED_SCHEMA_KEYWORDS.has(keyword)) {
      issues.push(schemaIssue(path, `unsupported-keyword:${keyword}`));
      return;
    }
  }

  if (typeof schema.$ref === 'string') {
    const referenced = resolveJsonPointer(root, schema.$ref);
    if (referenced === undefined) {
      issues.push(schemaIssue(path, 'unresolved-ref'));
      return;
    }
    validateSchemaValue(value, referenced, root, path, issues);
  }

  if ('const' in schema && !Object.is(value, schema.const)) {
    issues.push(schemaIssue(path, 'const'));
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((candidate) => Object.is(value, candidate))) {
    issues.push(schemaIssue(path, 'enum'));
  }

  if ('type' in schema) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => typeof type === 'string' && hasType(value, type))) {
      issues.push(schemaIssue(path, 'type'));
      return;
    }
  }

  if (typeof value === 'string') {
    const length = codePointLength(value);
    if (typeof schema.minLength === 'number' && length < schema.minLength) {
      issues.push(schemaIssue(path, 'minLength'));
    }
    if (typeof schema.maxLength === 'number' && length > schema.maxLength) {
      issues.push(schemaIssue(path, 'maxLength'));
    }
    if (typeof schema.pattern === 'string' && !new RegExp(schema.pattern, 'u').test(value)) {
      issues.push(schemaIssue(path, 'pattern'));
    }
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      issues.push(schemaIssue(path, 'minimum'));
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      issues.push(schemaIssue(path, 'maximum'));
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      issues.push(schemaIssue(path, 'minItems'));
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      issues.push(schemaIssue(path, 'maxItems'));
    }
    if (schema.items !== undefined) {
      value.forEach((item, index) => validateSchemaValue(item, schema.items, root, `${path}[${index}]`, issues));
    }
  }

  if (isRecord(value)) {
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const key of required) {
      if (typeof key === 'string' && !(key in value)) {
        issues.push(schemaIssue(`${path}.${key}`, 'required'));
      }
    }

    const properties = isRecord(schema.properties) ? schema.properties : {};
    for (const [key, child] of Object.entries(value)) {
      if (key in properties) {
        validateSchemaValue(child, properties[key], root, `${path}.${key}`, issues);
      } else if (schema.additionalProperties === false) {
        issues.push(schemaIssue(`${path}.${key}`, 'additionalProperties'));
      } else if (isRecord(schema.additionalProperties)) {
        validateSchemaValue(child, schema.additionalProperties, root, `${path}.${key}`, issues);
      }
    }
  }
}

interface ContentGuardEntries {
  strings: Array<{ path: string; text: string }>;
  keys: Array<{ path: string; key: string }>;
  depthExceeded: boolean;
}

function collectContentGuardEntries(root: Record<string, unknown>): ContentGuardEntries {
  const strings: ContentGuardEntries['strings'] = [];
  const keys: ContentGuardEntries['keys'] = [];
  const pending: Array<{ value: unknown; path: string; depth: number }> = [{ value: root, path: '$', depth: 0 }];
  let depthExceeded = false;

  while (pending.length > 0) {
    const entry = pending.pop()!;
    if (entry.depth > MAX_CONTENT_GUARD_DEPTH) {
      depthExceeded = true;
      continue;
    }
    if (typeof entry.value === 'string') {
      strings.push({ path: entry.path, text: entry.value });
      continue;
    }
    if (Array.isArray(entry.value)) {
      for (let index = entry.value.length - 1; index >= 0; index -= 1) {
        pending.push({
          value: entry.value[index],
          path: `${entry.path}[${index}]`,
          depth: entry.depth + 1
        });
      }
      continue;
    }
    if (isRecord(entry.value)) {
      for (const [key, child] of Object.entries(entry.value)) {
        keys.push({ path: entry.path, key });
        pending.push({
          value: child,
          path: `${entry.path}.${key}`,
          depth: entry.depth + 1
        });
      }
    }
  }

  return { strings, keys, depthExceeded };
}

function collectContentGuards(value: Record<string, unknown>, issues: SchemaIssue[]): void {
  const entries = collectContentGuardEntries(value);
  if (entries.depthExceeded) {
    issues.push(schemaIssue('$', 'content-nesting-too-deep'));
  }
  for (const entry of entries.strings) {
    const lower = entry.text.toLowerCase();
    if (
      lower.includes('<!doctype') ||
      lower.includes('<![cdata[') ||
      lower.includes('<?xml') ||
      entry.text.includes('<!--') ||
      HTML_DECL_PATTERN.test(entry.text) ||
      HTML_TAG_PATTERN.test(entry.text) ||
      HTML_ENTITY_PATTERN.test(entry.text)
    ) {
      issues.push(schemaIssue(entry.path, 'html'));
    }
    const pathish = /path|file/iu.test(entry.path);
    if (
      WINDOWS_ABSOLUTE_PATH_PATTERN.test(entry.text) ||
      FILE_URI_PATTERN.test(entry.text) ||
      entry.text.startsWith('\\\\') ||
      entry.text.startsWith('//') ||
      (pathish && ABSOLUTE_PATH_PATTERN.test(entry.text))
    ) {
      issues.push(schemaIssue(entry.path, 'absolute-path'));
    }
  }

  for (const entry of entries.keys) {
    if (FORBIDDEN_TRANSLATION_KEY_PATTERN.test(entry.key) && entry.key !== 'kind') {
      issues.push(schemaIssue(entry.path, 'per-line-translation'));
    }
  }
}

function learnerTextEntries(value: GrammarAnalysisV4): Array<{ path: string; text: string; kind: string }> {
  const entries: Array<{ path: string; text: string; kind: string }> = [];
  const add = (path: string, text: string | undefined, kind: string): void => {
    if (text !== undefined) {
      entries.push({ path, text, kind });
    }
  };
  const addLabels = (labels: readonly GrammarLabel[], path: string): void => {
    labels.forEach((label, index) => add(`${path}[${index}].display`, label.display, 'label_display'));
  };

  value.blocks.forEach((block, blockIndex) => {
    add(`$.blocks[${blockIndex}].notes`, block.notes, 'notes');
    addLabels(block.labels, `$.blocks[${blockIndex}].labels`);
    block.meaning.parts.forEach((part, partIndex) => {
      add(`$.blocks[${blockIndex}].meaning.parts[${partIndex}].textBefore`, part.textBefore, 'connective');
    });
  });
  value.meaningUnits.forEach((unit, unitIndex) => {
    add(`$.meaningUnits[${unitIndex}].text`, unit.text, 'meaning');
    addLabels(unit.labels, `$.meaningUnits[${unitIndex}].labels`);
    unit.occurrences.forEach((occurrence, occurrenceIndex) => {
      add(
        `$.meaningUnits[${unitIndex}].occurrences[${occurrenceIndex}].semanticOverride.reason`,
        occurrence.semanticOverride?.reason,
        'override'
      );
      add(
        `$.meaningUnits[${unitIndex}].occurrences[${occurrenceIndex}].semanticOverride.text`,
        occurrence.semanticOverride?.text,
        'override'
      );
    });
  });
  value.phrases.forEach((phrase, phraseIndex) => {
    add(`$.phrases[${phraseIndex}].gloss`, phrase.gloss, 'gloss');
    add(`$.phrases[${phraseIndex}].explanation`, phrase.explanation, 'explanation');
    add(`$.phrases[${phraseIndex}].notes`, phrase.notes, 'notes');
    phrase.alternatives?.forEach((text, index) => {
      add(`$.phrases[${phraseIndex}].alternatives[${index}]`, text, 'alternatives');
    });
    addLabels(phrase.labels, `$.phrases[${phraseIndex}].labels`);
    phrase.occurrences.forEach((occurrence, occurrenceIndex) => {
      const override = occurrence.semanticOverride;
      const path = `$.phrases[${phraseIndex}].occurrences[${occurrenceIndex}].semanticOverride`;
      add(`${path}.reason`, override?.reason, 'override');
      add(`${path}.explanation`, override?.explanation, 'explanation');
      add(`${path}.gloss`, override?.gloss, 'gloss');
      add(`${path}.notes`, override?.notes, 'notes');
      override?.alternatives?.forEach((text, index) => add(`${path}.alternatives[${index}]`, text, 'alternatives'));
      if (override?.labels) {
        addLabels(override.labels, `${path}.labels`);
      }
    });
  });
  value.relations.forEach((relation, index) => {
    add(`$.relations[${index}].explanation`, relation.explanation, 'explanation');
    addLabels(relation.labels, `$.relations[${index}].labels`);
  });
  value.grammarNotes.forEach((note, index) => {
    add(`$.grammarNotes[${index}].explanation`, note.explanation, 'explanation');
    addLabels(note.labels, `$.grammarNotes[${index}].labels`);
  });
  value.uncertainties.forEach((uncertainty, index) => {
    add(`$.uncertainties[${index}].message`, uncertainty.message, 'explanation');
    uncertainty.alternatives.forEach((text, alternativeIndex) => {
      add(`$.uncertainties[${index}].alternatives[${alternativeIndex}]`, text, 'alternatives');
    });
  });
  return entries;
}

function validateLearnerLanguage(value: GrammarAnalysisV4, issues: SchemaIssue[]): void {
  const learnerLanguage = value.extensions.learnerLanguage.toLowerCase();
  const learnerLanguagePrefix = learnerLanguage.split('-', 1)[0];
  const requiresCjk = CJK_LEARNER_LANGUAGE_PREFIXES.has(learnerLanguagePrefix);
  for (const entry of learnerTextEntries(value)) {
    if (!entry.text.trim()) {
      issues.push(schemaIssue(entry.path, 'blank-learner-text'));
      continue;
    }
    if (!requiresCjk || CJK_TEXT_PATTERN.test(entry.text)) {
      continue;
    }
    const minimumLength = entry.kind === 'gloss' || entry.kind === 'override' ? 1 : 12;
    const letters = [...entry.text].filter((character) => UNICODE_LETTER_PATTERN.test(character));
    const isAsciiProse = letters.length > 0 && letters.every((character) => ASCII_LETTER_PATTERN.test(character));
    if (codePointLength(entry.text) >= minimumLength && isAsciiProse) {
      issues.push(schemaIssue(entry.path, 'learner-text-not-in-target-language'));
    }
  }
}

function validateGlobalIds(value: GrammarAnalysisV4, issues: SchemaIssue[]): void {
  const seen = new Map<string, string>();
  const register = (entityId: string, path: string, owner: string): void => {
    const previous = seen.get(entityId);
    if (previous !== undefined) {
      issues.push(schemaIssue(path, 'duplicate-id'));
    } else {
      seen.set(entityId, owner);
    }
  };

  value.repetitionGroups.forEach((group, groupIndex) => {
    register(group.repetitionId, `$.repetitionGroups[${groupIndex}].repetitionId`, 'repetitionGroups');
    group.occurrences.forEach((occurrence, occurrenceIndex) => {
      register(
        occurrence.occurrenceId,
        `$.repetitionGroups[${groupIndex}].occurrences[${occurrenceIndex}].occurrenceId`,
        'repetitionGroups'
      );
    });
  });
  value.meaningUnits.forEach((unit, unitIndex) => {
    register(unit.meaningUnitId, `$.meaningUnits[${unitIndex}].meaningUnitId`, 'meaningUnits');
    unit.occurrences.forEach((occurrence, occurrenceIndex) => {
      register(
        occurrence.occurrenceId,
        `$.meaningUnits[${unitIndex}].occurrences[${occurrenceIndex}].occurrenceId`,
        'meaningUnits'
      );
    });
  });
  value.blocks.forEach((block, index) => register(block.blockId, `$.blocks[${index}].blockId`, 'blocks'));
  value.phrases.forEach((phrase, phraseIndex) => {
    register(phrase.phraseId, `$.phrases[${phraseIndex}].phraseId`, 'phrases');
    phrase.occurrences.forEach((occurrence, occurrenceIndex) => {
      register(
        occurrence.occurrenceId,
        `$.phrases[${phraseIndex}].occurrences[${occurrenceIndex}].occurrenceId`,
        'phrases'
      );
    });
  });
  value.relations.forEach((relation, index) => {
    register(relation.relationId, `$.relations[${index}].relationId`, 'relations');
  });
  value.grammarNotes.forEach((note, index) => {
    register(note.noteId, `$.grammarNotes[${index}].noteId`, 'grammarNotes');
  });
  value.uncertainties.forEach((uncertainty, index) => {
    register(uncertainty.uncertaintyId, `$.uncertainties[${index}].uncertaintyId`, 'uncertainties');
  });
}

interface StructuralBlock {
  grammarBlock: GrammarBlockV4;
  lineOrderById: ReadonlyMap<string, number>;
}

interface StructuralOccurrence {
  block: StructuralBlock;
  firstSourceOrder: number;
}

function canonicalSourceOrderFromLineId(lineId: string, lineCount: number): number | null {
  const match = /^l_(\d+)$/u.exec(lineId);
  if (!match) {
    return null;
  }
  const oneBasedOrder = Number(match[1]);
  if (!Number.isSafeInteger(oneBasedOrder) || oneBasedOrder < 1 || oneBasedOrder > lineCount) {
    return null;
  }
  const sourceOrder = oneBasedOrder - 1;
  return grammarLineId(sourceOrder) === lineId ? sourceOrder : null;
}

function validateSourcesAndBlocks(
  value: GrammarAnalysisV4,
  issues: SchemaIssue[]
): {
  blocksById: ReadonlyMap<string, GrammarBlockV4>;
  structuresById: ReadonlyMap<string, StructuralBlock>;
} {
  if (hasDuplicates(value.source.sourceLanguages)) {
    issues.push(schemaIssue('$.source.sourceLanguages', 'unique'));
  }

  const blocksById = new Map<string, GrammarBlockV4>();
  const structuresById = new Map<string, StructuralBlock>();
  const coveredSourceOrders = new Set<number>();

  value.blocks.forEach((block, blockIndex) => {
    const path = `$.blocks[${blockIndex}]`;
    blocksById.set(block.blockId, block);
    if (hasDuplicates(block.lineIds)) {
      issues.push(schemaIssue(`${path}.lineIds`, 'duplicate-block-line'));
    }

    const lineOrderById = new Map<string, number>();
    let previousSourceOrder: number | null = null;
    block.lineIds.forEach((lineId, lineIndex) => {
      const sourceOrder = canonicalSourceOrderFromLineId(lineId, value.source.lineCount);
      if (sourceOrder === null) {
        issues.push(schemaIssue(`${path}.lineIds[${lineIndex}]`, 'unresolved-line'));
        return;
      }
      lineOrderById.set(lineId, sourceOrder);
      coveredSourceOrders.add(sourceOrder);
      if (previousSourceOrder !== null && sourceOrder <= previousSourceOrder) {
        issues.push(schemaIssue(`${path}.lineIds`, 'non-monotonic-block'));
      }
      previousSourceOrder = sourceOrder;
    });

    structuresById.set(block.blockId, {
      grammarBlock: block,
      lineOrderById
    });
  });

  for (let sourceOrder = 0; sourceOrder < value.source.lineCount; sourceOrder += 1) {
    if (!coveredSourceOrders.has(sourceOrder)) {
      issues.push(schemaIssue('$.blocks', 'uncovered-source-line'));
      break;
    }
  }

  return { blocksById, structuresById };
}

function validateStructuralSegments(
  segments: readonly GrammarSourceSegment[],
  block: StructuralBlock,
  lineCount: number,
  path: string,
  issues: SchemaIssue[]
): StructuralOccurrence | null {
  if (segments.length === 0) {
    issues.push(schemaIssue(path, 'shared-occurrence-incomplete'));
    return null;
  }

  let firstSourceOrder: number | null = null;
  let previousSourceOrder: number | null = null;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const segmentPath = `${path}[${index}]`;
    const sourceOrder = canonicalSourceOrderFromLineId(segment.lineId, lineCount);
    if (sourceOrder === null) {
      issues.push(schemaIssue(`${segmentPath}.lineId`, 'unresolved-line'));
      return null;
    }
    if (!block.lineOrderById.has(segment.lineId)) {
      issues.push(schemaIssue(`${segmentPath}.lineId`, 'occurrence-block-mismatch'));
      return null;
    }
    if (segment.start < 0 || segment.end <= segment.start) {
      issues.push(schemaIssue(segmentPath, 'invalid-codepoint-span'));
      return null;
    }
    if (previousSourceOrder !== null && (sourceOrder !== previousSourceOrder + 1 || segment.start !== 0)) {
      issues.push(schemaIssue(segmentPath, 'source-segments-not-contiguous'));
      return null;
    }
    firstSourceOrder ??= sourceOrder;
    previousSourceOrder = sourceOrder;
  }

  return {
    block,
    firstSourceOrder: firstSourceOrder!
  };
}

function validateStructuralOccurrence(
  occurrence: { blockId: string; sourceSegments: GrammarSourceSegment[] },
  structuresById: ReadonlyMap<string, StructuralBlock>,
  lineCount: number,
  path: string,
  issues: SchemaIssue[]
): StructuralOccurrence | null {
  const block = structuresById.get(occurrence.blockId);
  if (!block) {
    issues.push(schemaIssue(`${path}.blockId`, 'unresolved-block'));
    return null;
  }
  return validateStructuralSegments(occurrence.sourceSegments, block, lineCount, `${path}.sourceSegments`, issues);
}

function isMetadataBlock(block: GrammarBlockV4): boolean {
  return block.labels.some((label) => label.namespace === 'discourse' && label.key === 'metadata');
}

function validateRepetitionReferences(
  value: GrammarAnalysisV4,
  structuresById: ReadonlyMap<string, StructuralBlock>,
  issues: SchemaIssue[]
): void {
  value.repetitionGroups.forEach((group, groupIndex) => {
    const path = `$.repetitionGroups[${groupIndex}]`;
    const seenBlocks = new Set<string>();
    let previousAnchorOrder = -1;

    group.occurrences.forEach((occurrence, occurrenceIndex) => {
      const occurrencePath = `${path}.occurrences[${occurrenceIndex}]`;
      if (seenBlocks.has(occurrence.blockId)) {
        issues.push(schemaIssue(`${occurrencePath}.blockId`, 'repetition-duplicate-block'));
        return;
      }
      seenBlocks.add(occurrence.blockId);
      const range = validateStructuralOccurrence(
        occurrence,
        structuresById,
        value.source.lineCount,
        occurrencePath,
        issues
      );
      if (!range) {
        return;
      }
      if (isMetadataBlock(range.block.grammarBlock)) {
        issues.push(schemaIssue(`${occurrencePath}.blockId`, 'metadata-repetition-block'));
      }
      if (range.firstSourceOrder < previousAnchorOrder) {
        issues.push(schemaIssue(occurrencePath, 'repetition-occurrence-order'));
      }
      previousAnchorOrder = range.firstSourceOrder;
    });
  });
}

function validateMeaningUnitReferences(
  value: GrammarAnalysisV4,
  structuresById: ReadonlyMap<string, StructuralBlock>,
  issues: SchemaIssue[]
): ReadonlyMap<string, string> {
  const blockIdByOccurrenceId = new Map<string, string>();
  value.meaningUnits.forEach((unit, unitIndex) => {
    const path = `$.meaningUnits[${unitIndex}]`;
    if (!unit.text.trim()) {
      issues.push(schemaIssue(`${path}.text`, 'blank-learner-text'));
    }
    unit.occurrences.forEach((occurrence, occurrenceIndex) => {
      const reference = validateStructuralOccurrence(
        occurrence,
        structuresById,
        value.source.lineCount,
        `${path}.occurrences[${occurrenceIndex}]`,
        issues
      );
      if (reference) {
        blockIdByOccurrenceId.set(occurrence.occurrenceId, reference.block.grammarBlock.blockId);
      }
    });
  });
  return blockIdByOccurrenceId;
}

function validatePhraseReferences(
  value: GrammarAnalysisV4,
  structuresById: ReadonlyMap<string, StructuralBlock>,
  issues: SchemaIssue[]
): ReadonlyMap<string, GrammarPhraseV4> {
  const phrasesById = new Map<string, GrammarPhraseV4>();
  value.phrases.forEach((phrase, phraseIndex) => {
    const path = `$.phrases[${phraseIndex}]`;
    phrasesById.set(phrase.phraseId, phrase);
    phrase.occurrences.forEach((occurrence, occurrenceIndex) => {
      validateStructuralOccurrence(
        occurrence,
        structuresById,
        value.source.lineCount,
        `${path}.occurrences[${occurrenceIndex}]`,
        issues
      );
    });
  });
  return phrasesById;
}

function validateBlockMeaningReferences(
  value: GrammarAnalysisV4,
  blockIdByOccurrenceId: ReadonlyMap<string, string>,
  issues: SchemaIssue[]
): void {
  value.blocks.forEach((block, blockIndex) => {
    const path = `$.blocks[${blockIndex}].meaning.parts`;
    block.meaning.parts.forEach((part, partIndex) => {
      const blockId = blockIdByOccurrenceId.get(part.meaningUnitOccurrenceId);
      if (!blockId) {
        issues.push(schemaIssue(`${path}[${partIndex}].meaningUnitOccurrenceId`, 'unresolved-meaning-unit-occurrence'));
        return;
      }
      if (blockId !== block.blockId) {
        issues.push(schemaIssue(`${path}[${partIndex}].meaningUnitOccurrenceId`, 'meaning-occurrence-block-mismatch'));
      }
    });
  });
}

function buildBlockView(
  block: GrammarBlockV4,
  linesById: ReadonlyMap<string, GrammarProjectionLine>
): BlockView | null {
  const lineIds = block.lineIds.filter((lineId) => linesById.has(lineId));
  if (lineIds.length !== block.lineIds.length) {
    return null;
  }
  const lineRawRanges = new Map<string, { start: number; end: number }>();
  const lineIndexes = new Map<string, number>();
  const rawParts: string[] = [];
  let cursor = 0;
  let previousText = '';
  lineIds.forEach((lineId, index) => {
    const text = linesById.get(lineId)!.text;
    if (index > 0 && needsJoinSpace(previousText, text)) {
      rawParts.push(' ');
      cursor += 1;
    }
    const length = codePointLength(text);
    lineRawRanges.set(lineId, { start: cursor, end: cursor + length });
    lineIndexes.set(lineId, index);
    rawParts.push(text);
    cursor += length;
    previousText = text;
  });
  const rawText = rawParts.join('');
  const normalizedText = rawText.normalize('NFC');
  const rawToNormalized: Array<number | null> = Array.from({ length: codePointLength(rawText) + 1 }, () => null);
  const rawPoints = [...rawText];
  for (let rawEnd = 0; rawEnd <= rawPoints.length; rawEnd += 1) {
    const normalizedPrefix = rawPoints.slice(0, rawEnd).join('').normalize('NFC');
    if (!normalizedText.startsWith(normalizedPrefix)) {
      continue;
    }
    rawToNormalized[rawEnd] = codePointLength(normalizedPrefix);
  }
  return {
    blockId: block.blockId,
    lineIds,
    lineRawRanges,
    lineIndexes,
    normalizedText,
    rawToNormalized
  };
}

function resolveSegmentRange(
  segments: readonly GrammarSourceSegment[],
  blockId: string,
  view: BlockView,
  linesById: ReadonlyMap<string, GrammarProjectionLine>,
  path: string,
  issues: SchemaIssue[]
): OccurrenceRange | null {
  if (segments.length === 0) {
    issues.push(schemaIssue(path, 'shared-occurrence-incomplete'));
    return null;
  }

  const resolved: Array<{ lineId: string; start: number; end: number; text: string; sourceOrder: number }> = [];
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const segmentPath = `${path}[${index}]`;
    const line = linesById.get(segment.lineId);
    if (!line) {
      issues.push(schemaIssue(`${segmentPath}.lineId`, 'unresolved-line'));
      return null;
    }
    if (!view.lineRawRanges.has(segment.lineId)) {
      issues.push(schemaIssue(`${segmentPath}.lineId`, 'occurrence-block-mismatch'));
      return null;
    }
    if (segment.start < 0 || segment.end <= segment.start || segment.end > codePointLength(line.text)) {
      issues.push(schemaIssue(segmentPath, 'invalid-codepoint-span'));
      return null;
    }
    const text = sliceByCodePoint(line.text, segment.start, segment.end);
    resolved.push({
      lineId: segment.lineId,
      start: segment.start,
      end: segment.end,
      text,
      sourceOrder: line.sourceOrder
    });
  }

  for (let index = 1; index < resolved.length; index += 1) {
    const previous = resolved[index - 1];
    const current = resolved[index];
    const previousText = linesById.get(previous.lineId)!.text;
    if (
      current.sourceOrder !== previous.sourceOrder + 1 ||
      previous.end !== codePointLength(previousText) ||
      current.start !== 0
    ) {
      issues.push(schemaIssue(`${path}[${index}]`, 'source-segments-not-contiguous'));
      return null;
    }
  }

  const first = resolved[0];
  const last = resolved.at(-1)!;
  const rawStart = view.lineRawRanges.get(first.lineId)!.start + first.start;
  const rawEnd = view.lineRawRanges.get(last.lineId)!.start + last.end;
  if (rawEnd <= rawStart) {
    issues.push(schemaIssue(path, 'invalid-codepoint-span'));
    return null;
  }
  const normalizedStart = view.rawToNormalized[rawStart];
  const normalizedEnd = view.rawToNormalized[rawEnd];
  if (normalizedStart == null || normalizedEnd == null || normalizedEnd <= normalizedStart) {
    issues.push(schemaIssue(path, 'invalid-normalization-boundary'));
    return null;
  }
  const sourceText = joinSegmentTexts(resolved.map((segment) => segment.text));
  const expectedNormalized = sliceByCodePoint(view.normalizedText, normalizedStart, normalizedEnd);
  if (expectedNormalized !== sourceText.normalize('NFC')) {
    issues.push(schemaIssue(path, 'segment-text-mismatch'));
    return null;
  }
  return {
    ownerId: '',
    occurrenceId: '',
    blockId,
    start: normalizedStart,
    end: normalizedEnd,
    normalizedText: expectedNormalized,
    lineIds: resolved.map((segment) => segment.lineId)
  };
}

function occurrenceRange(
  occurrence: { blockId: string; sourceSegments: GrammarSourceSegment[] },
  view: BlockView,
  linesById: ReadonlyMap<string, GrammarProjectionLine>,
  path: string,
  issues: SchemaIssue[]
): OccurrenceRange | null {
  if (occurrence.blockId !== view.blockId) {
    issues.push(schemaIssue(`${path}.blockId`, 'occurrence-block-mismatch'));
    return null;
  }
  return resolveSegmentRange(
    occurrence.sourceSegments,
    occurrence.blockId,
    view,
    linesById,
    `${path}.sourceSegments`,
    issues
  );
}

function validateOverrideRules(value: GrammarAnalysisV4, issues: SchemaIssue[]): void {
  value.meaningUnits.forEach((unit, unitIndex) => {
    unit.occurrences.forEach((occurrence, occurrenceIndex) => {
      const override = occurrence.semanticOverride;
      if (!override) {
        return;
      }
      const path = `$.meaningUnits[${unitIndex}].occurrences[${occurrenceIndex}].semanticOverride`;
      if (!override.reason.trim()) {
        issues.push(schemaIssue(`${path}.reason`, 'empty-override-reason'));
      }
      if (!override.text.trim()) {
        issues.push(schemaIssue(`${path}.text`, 'empty-override-text'));
      }
    });
  });
  value.phrases.forEach((phrase, phraseIndex) => {
    phrase.occurrences.forEach((occurrence, occurrenceIndex) => {
      const override = occurrence.semanticOverride;
      if (!override) {
        return;
      }
      const path = `$.phrases[${phraseIndex}].occurrences[${occurrenceIndex}].semanticOverride`;
      if (!override.reason.trim()) {
        issues.push(schemaIssue(`${path}.reason`, 'empty-override-reason'));
      }
    });
  });
}

function validateRepetitions(
  value: GrammarAnalysisV4,
  blocksById: ReadonlyMap<string, GrammarBlockV4>,
  views: ReadonlyMap<string, BlockView>,
  linesById: ReadonlyMap<string, GrammarProjectionLine>,
  issues: SchemaIssue[]
): ReadonlyMap<string, ReadonlyMap<string, OccurrenceRange>> {
  const result = new Map<string, ReadonlyMap<string, OccurrenceRange>>();
  value.repetitionGroups.forEach((group, groupIndex) => {
    const path = `$.repetitionGroups[${groupIndex}]`;
    const groupRanges = new Map<string, OccurrenceRange>();
    let groupText: string | null = null;
    let previousAnchorOrder = -1;

    group.occurrences.forEach((occurrence, occurrenceIndex) => {
      const occurrencePath = `${path}.occurrences[${occurrenceIndex}]`;
      const block = blocksById.get(occurrence.blockId);
      const view = views.get(occurrence.blockId);
      if (!block || !view) {
        issues.push(schemaIssue(`${occurrencePath}.blockId`, 'unresolved-block'));
        return;
      }
      if (isMetadataBlock(block)) {
        issues.push(schemaIssue(`${occurrencePath}.blockId`, 'metadata-repetition-block'));
      }
      if (groupRanges.has(occurrence.blockId)) {
        issues.push(schemaIssue(`${occurrencePath}.blockId`, 'repetition-duplicate-block'));
        return;
      }
      const range = occurrenceRange(occurrence, view, linesById, occurrencePath, issues);
      if (!range) {
        return;
      }
      if (codePointLength(range.normalizedText) < LYRICS_GRAMMAR_MIN_REPETITION_CODE_POINTS) {
        issues.push(schemaIssue(occurrencePath, 'repetition-too-short'));
      }
      if (groupText === null) {
        groupText = range.normalizedText;
      } else if (range.normalizedText !== groupText) {
        issues.push(schemaIssue(occurrencePath, 'repetition-text-mismatch'));
      }
      const firstLine = linesById.get(occurrence.sourceSegments[0].lineId);
      const anchorOrder = firstLine?.sourceOrder ?? -1;
      if (anchorOrder < previousAnchorOrder) {
        issues.push(schemaIssue(occurrencePath, 'repetition-occurrence-order'));
      }
      previousAnchorOrder = anchorOrder;
      groupRanges.set(occurrence.blockId, {
        ...range,
        ownerId: group.repetitionId,
        occurrenceId: occurrence.occurrenceId
      });
    });
    result.set(group.repetitionId, groupRanges);
  });
  return result;
}

function validateMeaningUnits(
  value: GrammarAnalysisV4,
  blocksById: ReadonlyMap<string, GrammarBlockV4>,
  views: ReadonlyMap<string, BlockView>,
  linesById: ReadonlyMap<string, GrammarProjectionLine>,
  issues: SchemaIssue[]
): {
  unitsById: ReadonlyMap<string, GrammarMeaningUnit>;
  rangesById: ReadonlyMap<string, OccurrenceRange>;
} {
  const unitsById = new Map<string, GrammarMeaningUnit>();
  const rangesById = new Map<string, OccurrenceRange>();
  value.meaningUnits.forEach((unit, unitIndex) => {
    const path = `$.meaningUnits[${unitIndex}]`;
    unitsById.set(unit.meaningUnitId, unit);
    if (!unit.text.trim()) {
      issues.push(schemaIssue(`${path}.text`, 'blank-learner-text'));
    }
    unit.occurrences.forEach((occurrence, occurrenceIndex) => {
      const occurrencePath = `${path}.occurrences[${occurrenceIndex}]`;
      const view = views.get(occurrence.blockId);
      if (!blocksById.has(occurrence.blockId) || !view) {
        issues.push(schemaIssue(`${occurrencePath}.blockId`, 'unresolved-block'));
        return;
      }
      const range = occurrenceRange(occurrence, view, linesById, occurrencePath, issues);
      if (range) {
        rangesById.set(occurrence.occurrenceId, {
          ...range,
          ownerId: unit.meaningUnitId,
          occurrenceId: occurrence.occurrenceId
        });
      }
    });
  });
  return { unitsById, rangesById };
}

function validatePhrases(
  value: GrammarAnalysisV4,
  blocksById: ReadonlyMap<string, GrammarBlockV4>,
  views: ReadonlyMap<string, BlockView>,
  linesById: ReadonlyMap<string, GrammarProjectionLine>,
  issues: SchemaIssue[]
): {
  phrasesById: ReadonlyMap<string, GrammarPhraseV4>;
  rangesById: ReadonlyMap<string, OccurrenceRange>;
} {
  const phrasesById = new Map<string, GrammarPhraseV4>();
  const rangesById = new Map<string, OccurrenceRange>();
  value.phrases.forEach((phrase, phraseIndex) => {
    const path = `$.phrases[${phraseIndex}]`;
    phrasesById.set(phrase.phraseId, phrase);
    phrase.occurrences.forEach((occurrence, occurrenceIndex) => {
      const occurrencePath = `${path}.occurrences[${occurrenceIndex}]`;
      const view = views.get(occurrence.blockId);
      if (!blocksById.has(occurrence.blockId) || !view) {
        issues.push(schemaIssue(`${occurrencePath}.blockId`, 'unresolved-block'));
        return;
      }
      const range = occurrenceRange(occurrence, view, linesById, occurrencePath, issues);
      if (!range) {
        return;
      }
      const segmentTexts = occurrence.sourceSegments.map((segment) =>
        sliceByCodePoint(linesById.get(segment.lineId)!.text, segment.start, segment.end)
      );
      if (!isValidPhraseSurface(phrase.surface, segmentTexts)) {
        issues.push(schemaIssue(`${occurrencePath}.sourceSegments`, 'surface-mismatch'));
      }
      rangesById.set(occurrence.occurrenceId, {
        ...range,
        ownerId: phrase.phraseId,
        occurrenceId: occurrence.occurrenceId
      });
    });
  });
  return { phrasesById, rangesById };
}

function validateBlockMeanings(
  value: GrammarAnalysisV4,
  views: ReadonlyMap<string, BlockView>,
  meaningRanges: ReadonlyMap<string, OccurrenceRange>,
  issues: SchemaIssue[]
): void {
  value.blocks.forEach((block, blockIndex) => {
    const view = views.get(block.blockId);
    if (!view) {
      return;
    }
    const path = `$.blocks[${blockIndex}].meaning.parts`;
    const resolved: Array<{ start: number; end: number; lineIds: string[] }> = [];
    block.meaning.parts.forEach((part, partIndex) => {
      const partPath = `${path}[${partIndex}]`;
      const range = meaningRanges.get(part.meaningUnitOccurrenceId);
      if (!range) {
        issues.push(schemaIssue(`${partPath}.meaningUnitOccurrenceId`, 'unresolved-meaning-unit-occurrence'));
        return;
      }
      if (range.blockId !== block.blockId) {
        issues.push(schemaIssue(`${partPath}.meaningUnitOccurrenceId`, 'meaning-occurrence-block-mismatch'));
        return;
      }
      resolved.push({ start: range.start, end: range.end, lineIds: range.lineIds });
    });

    let previousEnd = -1;
    resolved.forEach((range, index) => {
      if (index > 0 && range.start < previousEnd) {
        issues.push(schemaIssue(`${path}[${index}]`, 'meaning-part-overlap'));
      }
      previousEnd = Math.max(previousEnd, range.end);
    });

    const coveredLineIds = new Set(resolved.flatMap((range) => range.lineIds));
    if (view.lineIds.some((lineId) => !coveredLineIds.has(lineId))) {
      issues.push(schemaIssue(path, 'meaning-coverage-gap'));
    }
  });
}

function validateRelations(
  value: GrammarAnalysisV4,
  phrasesById: ReadonlyMap<string, GrammarPhraseV4>,
  issues: SchemaIssue[]
): void {
  value.relations.forEach((relation, index) => {
    const path = `$.relations[${index}]`;
    if (!phrasesById.has(relation.fromPhraseId)) {
      issues.push(schemaIssue(`${path}.fromPhraseId`, 'unresolved-phrase'));
    }
    if (!phrasesById.has(relation.toPhraseId)) {
      issues.push(schemaIssue(`${path}.toPhraseId`, 'unresolved-phrase'));
    }
    if (relation.fromPhraseId === relation.toPhraseId) {
      issues.push(schemaIssue(path, 'self-relation'));
    }
  });
}

function validateScope(
  scope: GrammarScopeV4,
  path: string,
  blocksById: ReadonlyMap<string, GrammarBlockV4>,
  phrasesById: ReadonlyMap<string, GrammarPhraseV4>,
  issues: SchemaIssue[]
): void {
  if (hasDuplicates(scope.blockIds)) {
    issues.push(schemaIssue(`${path}.blockIds`, 'duplicate-scope-block'));
  }
  scope.blockIds.forEach((blockId, index) => {
    if (!blocksById.has(blockId)) {
      issues.push(schemaIssue(`${path}.blockIds[${index}]`, 'unresolved-block'));
    }
  });
  if (scope.phraseId === undefined) {
    if (scope.occurrenceIds !== undefined) {
      issues.push(schemaIssue(`${path}.occurrenceIds`, 'scope-occurrence-without-phrase'));
    }
    return;
  }
  const phrase = phrasesById.get(scope.phraseId);
  if (!phrase) {
    issues.push(schemaIssue(`${path}.phraseId`, 'unresolved-phrase'));
    return;
  }
  const occurrenceById = new Map(phrase.occurrences.map((occurrence) => [occurrence.occurrenceId, occurrence]));
  const scopedBlocks = new Set(scope.blockIds);
  for (const blockId of scopedBlocks) {
    if (!phrase.occurrences.some((occurrence) => occurrence.blockId === blockId)) {
      issues.push(schemaIssue(`${path}.blockIds`, 'scope-phrase-block-mismatch'));
    }
  }
  if (scope.occurrenceIds === undefined) {
    return;
  }
  if (hasDuplicates(scope.occurrenceIds)) {
    issues.push(schemaIssue(`${path}.occurrenceIds`, 'duplicate-scope-occurrence'));
  }
  const selectedBlocks = new Set<string>();
  scope.occurrenceIds.forEach((occurrenceId, index) => {
    const occurrence = occurrenceById.get(occurrenceId);
    if (!occurrence) {
      issues.push(schemaIssue(`${path}.occurrenceIds[${index}]`, 'unresolved-phrase-occurrence'));
      return;
    }
    selectedBlocks.add(occurrence.blockId);
    if (!scopedBlocks.has(occurrence.blockId)) {
      issues.push(schemaIssue(`${path}.occurrenceIds[${index}]`, 'scope-occurrence-block-mismatch'));
    }
  });
  for (const blockId of scopedBlocks) {
    if (!selectedBlocks.has(blockId)) {
      issues.push(schemaIssue(`${path}.occurrenceIds`, 'scope-occurrence-block-gap'));
    }
  }
}

function validateScopes(
  value: GrammarAnalysisV4,
  blocksById: ReadonlyMap<string, GrammarBlockV4>,
  phrasesById: ReadonlyMap<string, GrammarPhraseV4>,
  issues: SchemaIssue[]
): void {
  value.grammarNotes.forEach((note, index) => {
    validateScope(note.scope, `$.grammarNotes[${index}].scope`, blocksById, phrasesById, issues);
  });
  value.uncertainties.forEach((uncertainty, index) => {
    validateScope(uncertainty.scope, `$.uncertainties[${index}].scope`, blocksById, phrasesById, issues);
  });
}

function validateSharedOccurrences(
  repetitionRanges: ReadonlyMap<string, ReadonlyMap<string, OccurrenceRange>>,
  occurrenceRanges: ReadonlyMap<string, OccurrenceRange>,
  ownerCollections: ReadonlyMap<string, 'phrases' | 'meaningUnits'>,
  issues: SchemaIssue[]
): void {
  const byOwnerBlock = new Map<string, Map<string, OccurrenceRange[]>>();
  for (const range of occurrenceRanges.values()) {
    const blocks = byOwnerBlock.get(range.ownerId) ?? new Map<string, OccurrenceRange[]>();
    const values = blocks.get(range.blockId) ?? [];
    values.push(range);
    blocks.set(range.blockId, values);
    byOwnerBlock.set(range.ownerId, blocks);
  }

  const ownerIds = new Set([...occurrenceRanges.values()].map((range) => range.ownerId));
  const emitted = new Set<string>();
  for (const [repetitionId, groupRanges] of repetitionRanges) {
    for (const ownerId of ownerIds) {
      const ownerOccurrences = [...(byOwnerBlock.get(ownerId)?.values() ?? [])].flat();
      for (const anchor of ownerOccurrences) {
        const anchorGroup = groupRanges.get(anchor.blockId);
        if (!anchorGroup || anchor.start < anchorGroup.start || anchor.end > anchorGroup.end) {
          continue;
        }
        const relativeStart = anchor.start - anchorGroup.start;
        const relativeEnd = anchor.end - anchorGroup.start;
        const expectedText = sliceByCodePoint(anchorGroup.normalizedText, relativeStart, relativeEnd);
        for (const [targetBlockId, targetGroup] of groupRanges) {
          const expectedStart = targetGroup.start + relativeStart;
          const expectedEnd = targetGroup.start + relativeEnd;
          const candidates = byOwnerBlock.get(ownerId)?.get(targetBlockId) ?? [];
          if (candidates.some((candidate) => candidate.start === expectedStart && candidate.end === expectedEnd)) {
            continue;
          }
          const identity = `${ownerId}\0${repetitionId}\0${targetBlockId}`;
          if (emitted.has(identity)) {
            continue;
          }
          emitted.add(identity);
          const mismatch = candidates.some((candidate) => candidate.normalizedText === expectedText);
          issues.push(
            schemaIssue(
              `$.${ownerCollections.get(ownerId) ?? 'phrases'}`,
              mismatch ? 'shared-occurrence-mismatch' : 'shared-occurrence-incomplete'
            )
          );
        }
      }
    }
  }
}
function validateV4Structure(value: GrammarAnalysisV4, issues: SchemaIssue[]): void {
  collectContentGuards(value as unknown as Record<string, unknown>, issues);
  validateOverrideRules(value, issues);
  validateLearnerLanguage(value, issues);
  validateGlobalIds(value, issues);
  const { blocksById, structuresById } = validateSourcesAndBlocks(value, issues);
  validateRepetitionReferences(value, structuresById, issues);
  const meaningBlockIds = validateMeaningUnitReferences(value, structuresById, issues);
  const phrasesById = validatePhraseReferences(value, structuresById, issues);
  validateBlockMeaningReferences(value, meaningBlockIds, issues);
  validateRelations(value, phrasesById, issues);
  validateScopes(value, blocksById, phrasesById, issues);
}

function validateAnchoredTextSemantics(
  value: GrammarAnalysisV4,
  blocksById: ReadonlyMap<string, GrammarBlockV4>,
  linesById: ReadonlyMap<string, GrammarProjectionLine>,
  issues: SchemaIssue[]
): void {
  const views = new Map<string, BlockView>();
  for (const block of value.blocks) {
    const view = buildBlockView(block, linesById);
    if (view) {
      views.set(block.blockId, view);
    }
  }
  const repetitionRanges = validateRepetitions(value, blocksById, views, linesById, issues);
  const { unitsById, rangesById: meaningRanges } = validateMeaningUnits(value, blocksById, views, linesById, issues);
  const { phrasesById, rangesById: phraseRanges } = validatePhrases(value, blocksById, views, linesById, issues);
  validateBlockMeanings(value, views, meaningRanges, issues);
  const ownerCollections = new Map<string, 'phrases' | 'meaningUnits'>();
  for (const phraseId of phrasesById.keys()) {
    ownerCollections.set(phraseId, 'phrases');
  }
  for (const unitId of unitsById.keys()) {
    ownerCollections.set(unitId, 'meaningUnits');
  }
  validateSharedOccurrences(repetitionRanges, new Map([...phraseRanges, ...meaningRanges]), ownerCollections, issues);
}
export type GrammarSchemaValidationResult = { ok: true; value: GrammarAnalysisV4 } | { ok: false; issue: SchemaIssue };

export function validateGrammarAnalysisV4(value: unknown): GrammarSchemaValidationResult {
  if (isRecord(value) && (value.schemaVersion === 1 || value.schemaVersion === 2 || value.schemaVersion === 3)) {
    return { ok: false, issue: schemaIssue('$.schemaVersion', 'unsupported-schema-version') };
  }

  const issues: SchemaIssue[] = [];
  validateSchemaValue(value, LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA, LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA, '$', issues);
  if (issues.length === 0) {
    validateV4Structure(value as GrammarAnalysisV4, issues);
  }
  return issues.length === 0 ? { ok: true, value: value as GrammarAnalysisV4 } : { ok: false, issue: issues[0] };
}
export type GrammarAnchorResult =
  | {
      status: 'ready';
      alignment: GrammarAlignment;
      contentHash: string;
      matchedLineCount: number;
      totalLineCount: number;
      unmatchedLineCount: number;
      analysis: HydratedGrammarAnalysisV4;
    }
  | { status: 'unmatched'; expected: string; actual: string }
  | { status: 'invalid'; code: 'source-mismatch' | 'reference-invalid' };

function hydrateSegment(
  segment: GrammarSourceSegment,
  linesById: ReadonlyMap<string, GrammarProjectionLine>
): HydratedGrammarSourceSegment {
  const line = linesById.get(segment.lineId)!;
  return {
    ...segment,
    text: sliceByCodePoint(line.text, segment.start, segment.end)
  };
}

function hydrateAnalysis(analysis: GrammarAnalysisV4, projection: GrammarContentProjection): HydratedGrammarAnalysisV4 {
  const primaryLanguage = analysis.source.sourceLanguages[0] ?? 'und';
  const linesById = new Map(projection.lines.map((line) => [line.lineId, line]));
  const lineOrderById = new Map(projection.lines.map((line) => [line.lineId, line.sourceOrder]));

  const repetitionGroups: HydratedGrammarRepetitionGroup[] = analysis.repetitionGroups.map((group) => ({
    ...group,
    occurrences: group.occurrences.map((occurrence) => ({
      ...occurrence,
      sourceSegments: occurrence.sourceSegments.map((segment) => hydrateSegment(segment, linesById))
    }))
  }));
  const meaningUnits: HydratedGrammarMeaningUnit[] = analysis.meaningUnits.map((unit) => ({
    ...unit,
    occurrences: unit.occurrences.map((occurrence) => ({
      ...occurrence,
      sourceSegments: occurrence.sourceSegments.map((segment) => hydrateSegment(segment, linesById))
    }))
  }));
  const phrases: HydratedGrammarPhraseV4[] = analysis.phrases.map((phrase) => ({
    ...phrase,
    occurrences: phrase.occurrences.map((occurrence) => ({
      ...occurrence,
      sourceSegments: occurrence.sourceSegments.map((segment) => hydrateSegment(segment, linesById))
    }))
  }));
  const hydratedOnlyBlocks = [...analysis.blocks]
    .sort((left, right) => (lineOrderById.get(left.lineIds[0]) ?? 0) - (lineOrderById.get(right.lineIds[0]) ?? 0))
    .map((block): HydratedGrammarBlockV4 => {
      const times = block.lineIds.map((lineId) => linesById.get(lineId)!.timeMs);
      return {
        ...block,
        lineIds: [...block.lineIds],
        meaning: {
          parts: block.meaning.parts.map((part) => ({ ...part }))
        },
        labels: block.labels.map((label) => ({ ...label })),
        startTimeMs: Math.min(...times),
        endTimeMs: Math.max(...times)
      };
    });

  return {
    schema: analysis.schema,
    schemaVersion: analysis.schemaVersion,
    source: {
      sourceLanguages: [...analysis.source.sourceLanguages],
      lineCount: analysis.source.lineCount,
      contentHash: analysis.source.contentHash
    },
    lines: projection.lines.map((line) => ({
      lineId: line.lineId,
      sourceOrder: line.sourceOrder,
      timeMs: line.timeMs,
      text: line.text,
      role: 'text',
      language: primaryLanguage
    })),
    repetitionGroups,
    meaningUnits,
    blocks: hydratedOnlyBlocks,
    phrases,
    relations: analysis.relations.map((relation) => ({
      ...relation,
      labels: relation.labels.map((label) => ({ ...label }))
    })),
    grammarNotes: analysis.grammarNotes.map((note) => ({
      ...note,
      labels: note.labels.map((label) => ({ ...label })),
      scope: {
        ...note.scope,
        blockIds: [...note.scope.blockIds],
        ...(note.scope.occurrenceIds ? { occurrenceIds: [...note.scope.occurrenceIds] } : {})
      }
    })),
    uncertainties: analysis.uncertainties.map((uncertainty) => ({
      ...uncertainty,
      alternatives: [...uncertainty.alternatives],
      scope: {
        ...uncertainty.scope,
        blockIds: [...uncertainty.scope.blockIds],
        ...(uncertainty.scope.occurrenceIds ? { occurrenceIds: [...uncertainty.scope.occurrenceIds] } : {})
      }
    })),
    extensions: { ...analysis.extensions }
  };
}

export async function anchorGrammarAnalysisToLrc(input: {
  analysis: GrammarAnalysisV4;
  projection: GrammarContentProjection;
}): Promise<GrammarAnchorResult> {
  const { analysis, projection } = input;
  if (
    analysis.source.lineCount !== projection.lineCount ||
    projection.lineCount !== projection.lines.length ||
    analysis.source.contentHash !== projection.contentHash
  ) {
    return { status: 'unmatched', expected: analysis.source.contentHash, actual: projection.contentHash };
  }
  if (
    projection.lines.some(
      (line, index) => line.lineId !== grammarLineId(index) || line.sourceOrder !== index || line.role !== 'text'
    )
  ) {
    return { status: 'invalid', code: 'source-mismatch' };
  }

  const issues: SchemaIssue[] = [];
  const linesById = new Map(projection.lines.map((line) => [line.lineId, line]));
  const blocksById = new Map(analysis.blocks.map((block) => [block.blockId, block]));
  validateAnchoredTextSemantics(analysis, blocksById, linesById, issues);
  if (issues.length > 0) {
    return { status: 'invalid', code: 'reference-invalid' };
  }

  return {
    status: 'ready',
    alignment: 'full',
    contentHash: projection.contentHash,
    matchedLineCount: projection.lineCount,
    totalLineCount: projection.lineCount,
    unmatchedLineCount: 0,
    analysis: hydrateAnalysis(analysis, projection)
  };
}
