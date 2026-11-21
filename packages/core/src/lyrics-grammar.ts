/**
 * Lyrics Grammar Sidecar v2 的跨层契约。
 *
 * 本文件是 Schema、行身份、投影 hash、canonical occurrence 与组合语义的唯一
 * 来源。reader 只接受 Schema v2；renderer 只消费这里导出的类型。
 */

import { classifyTimedLyricLines } from './lyric-text.js';

export const LYRICS_GRAMMAR_ANALYSIS_SCHEMA = 'sakurauta.lyrics-grammar-analysis';
export const LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION = 2 as const;
export const LYRICS_GRAMMAR_PROJECTION_VERSION = 'sakurauta-lrc-text-projection-v1';
export const LYRICS_GRAMMAR_LINE_ID_VERSION = 'sakurauta-lyric-line-id-v1';
export const LYRICS_GRAMMAR_FINGERPRINT_VERSION = 'sakurauta-lyric-text-fingerprint-v1';
export const LYRICS_GRAMMAR_MIN_REPETITION_CODE_POINTS = 8;

export interface GrammarLabel {
  namespace: string;
  key: string;
  display?: string;
}

export interface GrammarLanguageSpan {
  start: number;
  end: number;
  language: string;
}

export interface GrammarSourceSegment {
  lineId: string;
  start: number;
  end: number;
  text: string;
}

export interface GrammarAnalysisLineV2 {
  lineId: string;
  sourceOrder: number;
  timeMs: number;
  endTimeMs?: number | null;
  text: string;
  fingerprint: string;
  role: 'text';
  language: string;
  languageSpans?: GrammarLanguageSpan[];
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

export interface GrammarMeaningPart {
  meaningUnitOccurrenceId: string;
  textBefore?: string;
}

export interface GrammarBlockMeaning {
  parts: GrammarMeaningPart[];
}

export interface GrammarBlockV2 {
  blockId: string;
  lineIds: string[];
  startTimeMs: number;
  endTimeMs: number;
  meaning: GrammarBlockMeaning;
  register?: string;
  labels: GrammarLabel[];
  confidence: number;
  notes?: string;
}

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

export interface GrammarPhraseV2 {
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

export interface GrammarRelationV2 {
  relationId: string;
  fromPhraseId: string;
  toPhraseId: string;
  type: string;
  labels: GrammarLabel[];
  explanation?: string;
  confidence: number;
}

export interface GrammarScopeV2 {
  blockIds: string[];
  phraseId?: string;
  occurrenceIds?: string[];
}

export interface GrammarNoteV2 {
  noteId: string;
  scope: GrammarScopeV2;
  explanation: string;
  labels: GrammarLabel[];
  confidence: number;
}

export type GrammarUncertaintyKind = 'ambiguity' | 'translation' | 'syntax' | 'register' | 'cultural' | 'other';

export interface GrammarUncertaintyV2 {
  uncertaintyId: string;
  scope: GrammarScopeV2;
  kind: GrammarUncertaintyKind;
  message: string;
  alternatives: string[];
  confidence?: number;
}

export interface GrammarAnalysisV2 {
  schema: typeof LYRICS_GRAMMAR_ANALYSIS_SCHEMA;
  schemaVersion: typeof LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION;
  source: {
    lrcFile: string;
    songId: string;
    sourceLanguages: string[];
    lineCount: number;
    lrcProjectionHash: string;
  };
  lines: GrammarAnalysisLineV2[];
  repetitionGroups: GrammarRepetitionGroup[];
  meaningUnits: GrammarMeaningUnit[];
  blocks: GrammarBlockV2[];
  phrases: GrammarPhraseV2[];
  relations: GrammarRelationV2[];
  grammarNotes: GrammarNoteV2[];
  uncertainties: GrammarUncertaintyV2[];
  extensions: Record<string, unknown> & {
    learnerLanguage: string;
  };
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
  fingerprint: string;
  role: 'text';
  sameTimestampOrdinal: number;
}

export interface GrammarSourceProjection {
  songId: string;
  lineCount: number;
  lrcProjectionHash: string;
  lines: GrammarProjectionLine[];
}

export type GrammarAlignment = 'exact' | 'retimed' | 'partial';

export interface GrammarAnalysisValidationOptions {
  /**
   * 读取端重锚时，当前 LRC 可能比 Sidecar 多出未分析行。生成器与精确校验
   * 仍保持默认的“每一行都必须被某个块覆盖”。
   */
  allowUncoveredLines?: boolean;
}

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
  | 'unsupported-schema-version'
  | 'schema-invalid'
  | 'source-mismatch'
  | 'reference-invalid';

export type GrammarSidecarResult =
  | {
      status: 'ready';
      projectionHash: string;
      alignment: GrammarAlignment;
      analysis: GrammarAnalysisV2;
    }
  | { status: 'missing'; projectionHash: string }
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
 * v2 的规范 JSON Schema。读取器执行这份对象，不另写结构字段清单。
 * 只支持本协议实际使用的 JSON Schema 子集；遇到未知关键字 fail closed。
 */
export const LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA: Readonly<Record<string, unknown>> = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://sakurauta.app/schemas/lyrics-grammar-sidecar/v2.json',
  title: 'SakuraUta Lyrics Grammar Analysis Sidecar v2',
  description:
    'A v2-only, read-only grammar analysis sidecar with canonical entities, exact occurrences, and composed block meaning.',
  type: 'object',
  additionalProperties: false,
  required: [
    'schema',
    'schemaVersion',
    'source',
    'lines',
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
      required: ['lrcFile', 'songId', 'sourceLanguages', 'lineCount', 'lrcProjectionHash'],
      properties: {
        lrcFile: { type: 'string', minLength: 1, maxLength: 255 },
        songId: { type: 'string', minLength: 1 },
        sourceLanguages: {
          type: 'array',
          minItems: 1,
          items: { type: 'string', pattern: SOURCE_LANGUAGE_PATTERN.source }
        },
        lineCount: { type: 'integer', minimum: 1 },
        lrcProjectionHash: { $ref: '#/$defs/hash' }
      }
    },
    lines: { type: 'array', minItems: 1, items: { $ref: '#/$defs/line' } },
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
    line: {
      type: 'object',
      additionalProperties: false,
      required: ['lineId', 'sourceOrder', 'timeMs', 'text', 'fingerprint', 'role', 'language'],
      properties: {
        lineId: { $ref: '#/$defs/id' },
        sourceOrder: { type: 'integer', minimum: 0 },
        timeMs: { type: 'integer', minimum: 0 },
        endTimeMs: { type: ['integer', 'null'], minimum: 0 },
        text: { type: 'string', minLength: 1 },
        fingerprint: { $ref: '#/$defs/hash' },
        role: { const: 'text' },
        language: { type: 'string', pattern: LANGUAGE_PATTERN.source },
        languageSpans: {
          type: 'array',
          items: { $ref: '#/$defs/languageSpan' }
        }
      }
    },
    languageSpan: {
      type: 'object',
      additionalProperties: false,
      required: ['start', 'end', 'language'],
      properties: {
        start: { type: 'integer', minimum: 0 },
        end: { type: 'integer', minimum: 1 },
        language: { type: 'string', pattern: LANGUAGE_PATTERN.source }
      }
    },
    segment: {
      type: 'object',
      additionalProperties: false,
      required: ['lineId', 'start', 'end', 'text'],
      properties: {
        lineId: { $ref: '#/$defs/id' },
        start: { type: 'integer', minimum: 0 },
        end: { type: 'integer', minimum: 1 },
        text: { type: 'string', minLength: 1 }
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
      required: ['blockId', 'lineIds', 'startTimeMs', 'endTimeMs', 'meaning', 'labels', 'confidence'],
      properties: {
        blockId: { $ref: '#/$defs/id' },
        lineIds: {
          type: 'array',
          minItems: 1,
          items: { $ref: '#/$defs/id' }
        },
        startTimeMs: { type: 'integer', minimum: 0 },
        endTimeMs: { type: 'integer', minimum: 0 },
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
  'sidecar-unreadable': '语法分析文件无法读取',
  'sidecar-too-large': '语法分析文件过大',
  'sidecar-invalid-utf8': '语法分析文件不是有效的 UTF-8',
  'sidecar-symlink': '语法分析文件不能是符号链接',
  'sidecar-escaped': '语法分析文件必须与歌词文件位于同一目录',
  'json-parse': '语法分析文件不是有效的 JSON',
  'unsupported-schema-version': '语法分析文件是旧版 v1，请重新生成 Schema v2 文件。',
  'schema-invalid': '语法分析文件不符合 Schema v2',
  'source-mismatch': '语法分析文件与当前歌曲不匹配',
  'reference-invalid': '语法分析文件包含无效的行、occurrence 或引用'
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

async function sha256Hex(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function grammarLineFingerprint(text: string): Promise<string> {
  return `sha256:${await sha256Hex(`${LYRICS_GRAMMAR_FINGERPRINT_VERSION}\n${text.normalize('NFC')}`)}`;
}

export async function grammarLineId(input: {
  songId: string;
  timeMs: number;
  sameTimestampOrdinal: number;
  text: string;
}): Promise<string> {
  const payload = [
    LYRICS_GRAMMAR_LINE_ID_VERSION,
    input.songId,
    String(input.timeMs),
    String(input.sameTimestampOrdinal),
    'text',
    input.text.normalize('NFC')
  ].join('\n');
  const hash = await sha256Hex(payload);
  return `l_${hash.slice(0, 16)}`;
}

/**
 * 从 LRC 解析结果建立只含正文行的规范投影。
 *
 * 输入保持解析器的物理文件顺序；同时间戳第 1 条为正文、其余为译文（core 的
 * `classifyTimedLyricLines`）。空文本行不进入投影。不能按时间戳重排：sidecar
 * 的 `sourceOrder` 与生成器都以 LRC 文件顺序为准；交换两行会让精确 hash 失配，
 * 由读取端按正文重锚。
 */
export async function buildLrcTextProjection(input: {
  songId: string;
  lines: readonly GrammarLineInput[];
}): Promise<GrammarSourceProjection> {
  const ordered = input.lines.filter((line) => line.rawText.trim().length > 0);
  const textLines = classifyTimedLyricLines(ordered).text;
  const ordinalByTime = new Map<number, number>();
  const lines: GrammarProjectionLine[] = [];

  for (const line of textLines) {
    const timeMs = Math.max(0, Math.round(line.time * 1000));
    const sameTimestampOrdinal = ordinalByTime.get(timeMs) ?? 0;
    ordinalByTime.set(timeMs, sameTimestampOrdinal + 1);
    const [lineId, fingerprint] = await Promise.all([
      grammarLineId({
        songId: input.songId,
        timeMs,
        sameTimestampOrdinal,
        text: line.rawText
      }),
      grammarLineFingerprint(line.rawText)
    ]);
    lines.push({
      lineId,
      sourceOrder: lines.length,
      timeMs,
      text: line.rawText,
      fingerprint,
      role: 'text',
      sameTimestampOrdinal
    });
  }

  const hashPayload = [
    LYRICS_GRAMMAR_PROJECTION_VERSION,
    input.songId,
    String(lines.length),
    ...lines.map((line) => `${line.timeMs}\0${line.sameTimestampOrdinal}\0${line.text.normalize('NFC')}`)
  ].join('\n');

  return {
    songId: input.songId,
    lineCount: lines.length,
    lrcProjectionHash: `sha256:${await sha256Hex(hashPayload)}`,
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

function isValidSourceBasename(value: string): boolean {
  return (
    value !== '.' &&
    value !== '..' &&
    !value.includes('/') &&
    !value.includes('\\') &&
    !value.includes('\0') &&
    !WINDOWS_ABSOLUTE_PATH_PATTERN.test(value) &&
    !FILE_URI_PATTERN.test(value)
  );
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
    if (entry.path.endsWith('.lrcFile') && (entry.text.includes('/') || entry.text.includes('\\'))) {
      issues.push(schemaIssue(entry.path, 'basename'));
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

function learnerTextEntries(value: GrammarAnalysisV2): Array<{ path: string; text: string; kind: string }> {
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

function validateLearnerLanguage(value: GrammarAnalysisV2, issues: SchemaIssue[]): void {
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

function validateGlobalIds(value: GrammarAnalysisV2, issues: SchemaIssue[]): void {
  const seen = new Map<string, string>();
  const register = (entityId: string, path: string, owner: string): void => {
    const previous = seen.get(entityId);
    if (previous !== undefined) {
      issues.push(schemaIssue(path, 'duplicate-id'));
    } else {
      seen.set(entityId, owner);
    }
  };

  value.lines.forEach((line, index) => register(line.lineId, `$.lines[${index}].lineId`, 'lines'));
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

function buildBlockView(
  block: GrammarBlockV2,
  linesById: ReadonlyMap<string, GrammarAnalysisLineV2>
): BlockView | null {
  const lineIds = block.lineIds.filter((lineId) => linesById.has(lineId));
  if (lineIds.length !== block.lineIds.length) {
    return null;
  }
  const lineRawRanges = new Map<string, { start: number; end: number }>();
  const lineIndexes = new Map<string, number>();
  const rawParts: string[] = [];
  let cursor = 0;
  lineIds.forEach((lineId, index) => {
    const text = linesById.get(lineId)!.text;
    const length = codePointLength(text);
    lineRawRanges.set(lineId, { start: cursor, end: cursor + length });
    lineIndexes.set(lineId, index);
    rawParts.push(text);
    cursor += length;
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
  linesById: ReadonlyMap<string, GrammarAnalysisLineV2>,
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
    if (sliceByCodePoint(line.text, segment.start, segment.end) !== segment.text) {
      issues.push(schemaIssue(`${segmentPath}.text`, 'segment-text-mismatch'));
      return null;
    }
    resolved.push({
      lineId: segment.lineId,
      start: segment.start,
      end: segment.end,
      text: segment.text,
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
  const sourceText = resolved.map((segment) => segment.text).join('');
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
  linesById: ReadonlyMap<string, GrammarAnalysisLineV2>,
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

function validateSourceAndLines(
  value: GrammarAnalysisV2,
  issues: SchemaIssue[]
): ReadonlyMap<string, GrammarAnalysisLineV2> {
  if (!isValidSourceBasename(value.source.lrcFile)) {
    issues.push(schemaIssue('$.source.lrcFile', 'basename'));
  }
  if (hasDuplicates(value.source.sourceLanguages)) {
    issues.push(schemaIssue('$.source.sourceLanguages', 'unique'));
  }
  if (!value.source.songId.trim()) {
    issues.push(schemaIssue('$.source.songId', 'blank'));
  }
  if (value.source.lineCount !== value.lines.length) {
    issues.push(schemaIssue('$.source.lineCount', 'line-count-mismatch'));
  }

  const languageSet = new Set(value.source.sourceLanguages);
  const linesById = new Map<string, GrammarAnalysisLineV2>();
  const sourceOrders: number[] = [];
  const times = new Set<number>();
  value.lines.forEach((line, index) => {
    const path = `$.lines[${index}]`;
    linesById.set(line.lineId, line);
    sourceOrders.push(line.sourceOrder);
    if (times.has(line.timeMs)) {
      issues.push(schemaIssue(`${path}.timeMs`, 'duplicate-timestamp'));
    }
    times.add(line.timeMs);
    if (!languageSet.has(line.language)) {
      issues.push(schemaIssue(`${path}.language`, 'unknown-language'));
    }
    let previousEnd = 0;
    line.languageSpans?.forEach((span, spanIndex) => {
      const spanPath = `${path}.languageSpans[${spanIndex}]`;
      if (span.start < 0 || span.end <= span.start || span.end > codePointLength(line.text)) {
        issues.push(schemaIssue(spanPath, 'invalid-codepoint-span'));
        return;
      }
      if (span.start < previousEnd) {
        issues.push(schemaIssue(spanPath, 'overlapping-language-span'));
      }
      previousEnd = Math.max(previousEnd, span.end);
      if (!languageSet.has(span.language)) {
        issues.push(schemaIssue(`${spanPath}.language`, 'unknown-language'));
      }
    });
  });
  if (sourceOrders.some((sourceOrder, index) => sourceOrder !== index)) {
    issues.push(schemaIssue('$.lines', 'non-canonical-line-order'));
  }
  return linesById;
}

function isMetadataBlock(block: GrammarBlockV2): boolean {
  return block.labels.some((label) => label.namespace === 'discourse' && label.key === 'metadata');
}

function validateBlocks(
  value: GrammarAnalysisV2,
  linesById: ReadonlyMap<string, GrammarAnalysisLineV2>,
  options: GrammarAnalysisValidationOptions,
  issues: SchemaIssue[]
): {
  blocksById: ReadonlyMap<string, GrammarBlockV2>;
  views: ReadonlyMap<string, BlockView>;
} {
  const blocksById = new Map<string, GrammarBlockV2>();
  const views = new Map<string, BlockView>();
  const coveredLineIds = new Set<string>();

  value.blocks.forEach((block, index) => {
    const path = `$.blocks[${index}]`;
    blocksById.set(block.blockId, block);
    if (hasDuplicates(block.lineIds)) {
      issues.push(schemaIssue(`${path}.lineIds`, 'duplicate-block-line'));
    }
    const resolvedLines: GrammarAnalysisLineV2[] = [];
    block.lineIds.forEach((lineId, lineIndex) => {
      const line = linesById.get(lineId);
      if (!line) {
        issues.push(schemaIssue(`${path}.lineIds[${lineIndex}]`, 'unresolved-line'));
        return;
      }
      resolvedLines.push(line);
      coveredLineIds.add(lineId);
    });
    const sourceOrders = resolvedLines.map((line) => line.sourceOrder);
    if (sourceOrders.some((sourceOrder, lineIndex) => lineIndex > 0 && sourceOrder < sourceOrders[lineIndex - 1])) {
      issues.push(schemaIssue(`${path}.lineIds`, 'non-monotonic-block'));
    }
    if (block.endTimeMs < block.startTimeMs) {
      issues.push(schemaIssue(path, 'invalid-time-range'));
    }
    if (resolvedLines.some((line) => line.timeMs < block.startTimeMs || line.timeMs > block.endTimeMs)) {
      issues.push(schemaIssue(path, 'block-time-coverage'));
    }
    if (resolvedLines.length === block.lineIds.length) {
      const view = buildBlockView(block, linesById);
      if (view) {
        views.set(block.blockId, view);
      } else {
        issues.push(schemaIssue(`${path}.lineIds`, 'invalid-block-lines'));
      }
    }
  });

  if (!options.allowUncoveredLines) {
    for (const lineId of linesById.keys()) {
      if (!coveredLineIds.has(lineId)) {
        issues.push(schemaIssue('$.blocks', 'uncovered-source-line'));
      }
    }
  }
  return { blocksById, views };
}

function validateOverrideRules(value: GrammarAnalysisV2, issues: SchemaIssue[]): void {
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
  value: GrammarAnalysisV2,
  blocksById: ReadonlyMap<string, GrammarBlockV2>,
  views: ReadonlyMap<string, BlockView>,
  linesById: ReadonlyMap<string, GrammarAnalysisLineV2>,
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
  value: GrammarAnalysisV2,
  blocksById: ReadonlyMap<string, GrammarBlockV2>,
  views: ReadonlyMap<string, BlockView>,
  linesById: ReadonlyMap<string, GrammarAnalysisLineV2>,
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
  value: GrammarAnalysisV2,
  blocksById: ReadonlyMap<string, GrammarBlockV2>,
  views: ReadonlyMap<string, BlockView>,
  linesById: ReadonlyMap<string, GrammarAnalysisLineV2>,
  issues: SchemaIssue[]
): {
  phrasesById: ReadonlyMap<string, GrammarPhraseV2>;
  rangesById: ReadonlyMap<string, OccurrenceRange>;
} {
  const phrasesById = new Map<string, GrammarPhraseV2>();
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
      const sourceText = occurrence.sourceSegments.map((segment) => segment.text).join('');
      if (phrase.surface.normalize('NFC') !== sourceText.normalize('NFC')) {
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
  value: GrammarAnalysisV2,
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
  value: GrammarAnalysisV2,
  phrasesById: ReadonlyMap<string, GrammarPhraseV2>,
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
  scope: GrammarScopeV2,
  path: string,
  blocksById: ReadonlyMap<string, GrammarBlockV2>,
  phrasesById: ReadonlyMap<string, GrammarPhraseV2>,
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
  value: GrammarAnalysisV2,
  blocksById: ReadonlyMap<string, GrammarBlockV2>,
  phrasesById: ReadonlyMap<string, GrammarPhraseV2>,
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

function validateV2Semantics(
  value: GrammarAnalysisV2,
  issues: SchemaIssue[],
  options: GrammarAnalysisValidationOptions
): void {
  collectContentGuards(value as unknown as Record<string, unknown>, issues);
  validateOverrideRules(value, issues);
  validateLearnerLanguage(value, issues);
  validateGlobalIds(value, issues);
  const linesById = validateSourceAndLines(value, issues);
  const { blocksById, views } = validateBlocks(value, linesById, options, issues);
  const repetitionRanges = validateRepetitions(value, blocksById, views, linesById, issues);
  const { unitsById, rangesById: meaningRanges } = validateMeaningUnits(value, blocksById, views, linesById, issues);
  const { phrasesById, rangesById: phraseRanges } = validatePhrases(value, blocksById, views, linesById, issues);
  validateBlockMeanings(value, views, meaningRanges, issues);
  validateRelations(value, phrasesById, issues);
  validateScopes(value, blocksById, phrasesById, issues);
  const ownerCollections = new Map<string, 'phrases' | 'meaningUnits'>();
  for (const phraseId of phrasesById.keys()) {
    ownerCollections.set(phraseId, 'phrases');
  }
  for (const unitId of unitsById.keys()) {
    ownerCollections.set(unitId, 'meaningUnits');
  }
  validateSharedOccurrences(repetitionRanges, new Map([...phraseRanges, ...meaningRanges]), ownerCollections, issues);
}

export type GrammarSchemaValidationResult = { ok: true; value: GrammarAnalysisV2 } | { ok: false; issue: SchemaIssue };

export function validateGrammarAnalysisV2(
  value: unknown,
  options: GrammarAnalysisValidationOptions = {}
): GrammarSchemaValidationResult {
  if (isRecord(value) && value.schemaVersion === 1) {
    return { ok: false, issue: schemaIssue('$.schemaVersion', 'unsupported-schema-version') };
  }

  const issues: SchemaIssue[] = [];
  validateSchemaValue(value, LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA, LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA, '$', issues);
  if (issues.length === 0) {
    validateV2Semantics(value as GrammarAnalysisV2, issues, options);
  }
  return issues.length === 0 ? { ok: true, value: value as GrammarAnalysisV2 } : { ok: false, issue: issues[0] };
}

export type GrammarProjectionValidationResult =
  | { status: 'ready' }
  | { status: 'stale'; expected: string; actual: string }
  | { status: 'invalid'; code: 'source-mismatch' | 'reference-invalid' };

/**
 * 将 v2 analysis 与当前 LRC 原文投影逐项对齐。
 * 先比较 projection hash；hash 不同只返回 `stale`，之后才检查引用与 Unicode 范围。
 */
export async function validateGrammarAnalysisAgainstProjection(
  input: {
    analysis: GrammarAnalysisV2;
    projection: GrammarSourceProjection;
    lrcFile: string;
  },
  options: GrammarAnalysisValidationOptions = {}
): Promise<GrammarProjectionValidationResult> {
  const { analysis, projection } = input;

  if (!isValidSourceBasename(analysis.source.lrcFile)) {
    return { status: 'invalid', code: 'source-mismatch' };
  }

  if (analysis.source.lrcProjectionHash !== projection.lrcProjectionHash) {
    return {
      status: 'stale',
      expected: analysis.source.lrcProjectionHash,
      actual: projection.lrcProjectionHash
    };
  }

  if (
    analysis.source.songId !== projection.songId ||
    analysis.source.lrcFile !== input.lrcFile ||
    analysis.source.lineCount !== projection.lineCount ||
    analysis.lines.length !== projection.lineCount
  ) {
    return { status: 'invalid', code: 'source-mismatch' };
  }

  const structural = validateGrammarAnalysisV2(analysis, options);
  if (!structural.ok) {
    return { status: 'invalid', code: 'reference-invalid' };
  }

  const projectionById = new Map(projection.lines.map((line) => [line.lineId, line]));
  const analysisLinesById = new Map<string, GrammarAnalysisLineV2>();
  for (const line of analysis.lines) {
    const expected = projectionById.get(line.lineId);
    if (!expected) {
      return { status: 'invalid', code: 'reference-invalid' };
    }
    const fingerprint = await grammarLineFingerprint(line.text);
    if (
      line.sourceOrder !== expected.sourceOrder ||
      line.timeMs !== expected.timeMs ||
      line.text !== expected.text ||
      line.fingerprint !== expected.fingerprint ||
      line.fingerprint !== fingerprint ||
      line.role !== 'text'
    ) {
      return { status: 'invalid', code: 'reference-invalid' };
    }
    analysisLinesById.set(line.lineId, line);
  }
  if ([...projectionById.keys()].some((lineId) => !analysisLinesById.has(lineId))) {
    return { status: 'invalid', code: 'reference-invalid' };
  }

  return { status: 'ready' };
}

export type GrammarReanchorResult =
  | { status: 'ready'; alignment: 'retimed' | 'partial'; analysis: GrammarAnalysisV2 }
  | { status: 'unmatched'; expected: string; actual: string }
  | { status: 'invalid'; code: 'source-mismatch' | 'reference-invalid' };

interface ReanchorLineMap {
  oldToCurrent: Map<string, GrammarProjectionLine>;
  currentToOld: Map<string, GrammarAnalysisLineV2>;
}

const MAX_REANCHOR_LCS_CELLS = 4_000_000;

function mapGrammarLinesToProjection(
  analysis: GrammarAnalysisV2,
  projection: GrammarSourceProjection
): { mapping: ReanchorLineMap; unmatched: Set<string> } {
  const oldToCurrent = new Map<string, GrammarProjectionLine>();
  const currentToOld = new Map<string, GrammarAnalysisLineV2>();
  const unmatched = new Set<string>();
  const orderedAnalysisLines = [...analysis.lines].sort((left, right) => left.sourceOrder - right.sourceOrder);
  const analysisTexts = orderedAnalysisLines.map((line) => line.text.normalize('NFC'));
  const currentTexts = projection.lines.map((line) => line.text.normalize('NFC'));
  const analysisCount = orderedAnalysisLines.length;
  const currentCount = projection.lines.length;
  const width = currentCount + 1;

  if ((analysisCount + 1) * width > MAX_REANCHOR_LCS_CELLS) {
    for (const line of orderedAnalysisLines) {
      unmatched.add(line.lineId);
    }
    return { mapping: { oldToCurrent, currentToOld }, unmatched };
  }

  // 保序最大匹配：重复正文时不能把靠后的同一句“抢”给靠前的分析行。
  // 歌曲行数通常只有几十到几百；即使极端长歌词，Uint32Array 也远小于
  // Sidecar 的 2 MiB 上限。
  const lengths = new Uint32Array((analysisCount + 1) * width);
  for (let analysisIndex = 1; analysisIndex <= analysisCount; analysisIndex += 1) {
    const row = analysisIndex * width;
    const previousRow = (analysisIndex - 1) * width;
    for (let currentIndex = 1; currentIndex <= currentCount; currentIndex += 1) {
      if (analysisTexts[analysisIndex - 1] === currentTexts[currentIndex - 1]) {
        lengths[row + currentIndex] = lengths[previousRow + currentIndex - 1] + 1;
      } else {
        lengths[row + currentIndex] = Math.max(lengths[previousRow + currentIndex], lengths[row + currentIndex - 1]);
      }
    }
  }

  let analysisIndex = analysisCount;
  let currentIndex = currentCount;
  while (analysisIndex > 0 && currentIndex > 0) {
    if (
      analysisTexts[analysisIndex - 1] === currentTexts[currentIndex - 1] &&
      lengths[analysisIndex * width + currentIndex] === lengths[(analysisIndex - 1) * width + currentIndex - 1] + 1
    ) {
      const line = orderedAnalysisLines[analysisIndex - 1];
      const current = projection.lines[currentIndex - 1];
      oldToCurrent.set(line.lineId, current);
      currentToOld.set(current.lineId, line);
      analysisIndex -= 1;
      currentIndex -= 1;
    } else if (
      lengths[(analysisIndex - 1) * width + currentIndex] >= lengths[analysisIndex * width + currentIndex - 1]
    ) {
      analysisIndex -= 1;
    } else {
      currentIndex -= 1;
    }
  }

  for (const line of orderedAnalysisLines) {
    if (!oldToCurrent.has(line.lineId)) {
      unmatched.add(line.lineId);
    }
  }

  return {
    mapping: { oldToCurrent, currentToOld },
    unmatched
  };
}

function remapGrammarSegments(
  segments: readonly GrammarSourceSegment[],
  oldToCurrent: ReadonlyMap<string, GrammarProjectionLine>
): GrammarSourceSegment[] | null {
  const remapped: GrammarSourceSegment[] = [];
  let previousSourceOrder: number | null = null;
  for (const segment of segments) {
    const current = oldToCurrent.get(segment.lineId);
    if (!current || segment.start < 0 || segment.end <= segment.start) {
      return null;
    }
    if (previousSourceOrder !== null && current.sourceOrder !== previousSourceOrder + 1) {
      return null;
    }
    if (segment.end > codePointLength(current.text)) {
      return null;
    }
    const actual = sliceByCodePoint(current.text, segment.start, segment.end);
    if (actual.normalize('NFC') !== segment.text.normalize('NFC')) {
      return null;
    }
    remapped.push({ ...segment, lineId: current.lineId });
    previousSourceOrder = current.sourceOrder;
  }
  return remapped;
}

function retimedLineEnd(line: GrammarAnalysisLineV2, current: GrammarProjectionLine): number | undefined {
  if (line.endTimeMs === undefined || line.endTimeMs === null) {
    return undefined;
  }
  const next = line.endTimeMs + (current.timeMs - line.timeMs);
  return next >= current.timeMs ? next : undefined;
}

function buildReanchoredAnalysis(input: {
  analysis: GrammarAnalysisV2;
  projection: GrammarSourceProjection;
  lrcFile: string;
  mapping: ReanchorLineMap;
}): GrammarAnalysisV2 {
  const { analysis, projection, lrcFile, mapping } = input;
  const primaryLanguage = analysis.source.sourceLanguages[0] ?? 'und';
  const lineMap = mapping.oldToCurrent;

  const lines: GrammarAnalysisLineV2[] = projection.lines.map((current) => {
    const old = mapping.currentToOld.get(current.lineId);
    const sameCodePointLength = old ? codePointLength(old.text) === codePointLength(current.text) : false;
    const retimedEnd = old ? retimedLineEnd(old, current) : undefined;
    return {
      lineId: current.lineId,
      sourceOrder: current.sourceOrder,
      timeMs: current.timeMs,
      text: current.text,
      fingerprint: current.fingerprint,
      role: 'text',
      language: old?.language ?? primaryLanguage,
      ...(retimedEnd === undefined ? {} : { endTimeMs: retimedEnd }),
      ...(sameCodePointLength && old?.languageSpans ? { languageSpans: old.languageSpans } : {})
    };
  });
  const currentLineById = new Map(projection.lines.map((line) => [line.lineId, line]));

  const candidateBlocks = analysis.blocks.filter((block) => block.lineIds.every((lineId) => lineMap.has(lineId)));
  let keptBlocks = candidateBlocks;
  let keptMeaningOccurrences = new Map<string, GrammarMeaningUnitOccurrence>();

  for (;;) {
    const blockIds = new Set(keptBlocks.map((block) => block.blockId));
    const occurrences = new Map<string, GrammarMeaningUnitOccurrence>();
    for (const unit of analysis.meaningUnits) {
      for (const occurrence of unit.occurrences) {
        if (!blockIds.has(occurrence.blockId)) {
          continue;
        }
        const segments = remapGrammarSegments(occurrence.sourceSegments, lineMap);
        if (!segments) {
          continue;
        }
        occurrences.set(occurrence.occurrenceId, { ...occurrence, sourceSegments: segments });
      }
    }
    const nextBlocks = keptBlocks.filter((block) =>
      block.meaning.parts.every((part) => occurrences.has(part.meaningUnitOccurrenceId))
    );
    if (nextBlocks.length === keptBlocks.length) {
      keptMeaningOccurrences = occurrences;
      break;
    }
    keptBlocks = nextBlocks;
    if (keptBlocks.length === 0) {
      keptMeaningOccurrences = occurrences;
      break;
    }
  }

  const keptBlockIds = new Set(keptBlocks.map((block) => block.blockId));
  const meaningUnits: GrammarMeaningUnit[] = [];
  for (const unit of analysis.meaningUnits) {
    const occurrences: GrammarMeaningUnitOccurrence[] = [];
    for (const occurrence of unit.occurrences) {
      const kept = keptMeaningOccurrences.get(occurrence.occurrenceId);
      if (kept && keptBlockIds.has(occurrence.blockId)) {
        occurrences.push(kept);
      }
    }
    if (occurrences.length > 0) {
      meaningUnits.push({ ...unit, occurrences });
    }
  }

  const phrases: GrammarPhraseV2[] = [];
  const keptPhraseOccurrenceIds = new Set<string>();
  for (const phrase of analysis.phrases) {
    const occurrences: GrammarPhraseOccurrence[] = [];
    for (const occurrence of phrase.occurrences) {
      if (!keptBlockIds.has(occurrence.blockId)) {
        continue;
      }
      const segments = remapGrammarSegments(occurrence.sourceSegments, lineMap);
      if (!segments) {
        continue;
      }
      occurrences.push({ ...occurrence, sourceSegments: segments });
      keptPhraseOccurrenceIds.add(occurrence.occurrenceId);
    }
    if (occurrences.length > 0) {
      phrases.push({ ...phrase, occurrences });
    }
  }

  const repetitionGroups: GrammarRepetitionGroup[] = [];
  for (const group of analysis.repetitionGroups) {
    const occurrences: GrammarRepetitionOccurrence[] = [];
    for (const occurrence of group.occurrences) {
      if (!keptBlockIds.has(occurrence.blockId)) {
        continue;
      }
      const segments = remapGrammarSegments(occurrence.sourceSegments, lineMap);
      if (!segments) {
        continue;
      }
      occurrences.push({ ...occurrence, sourceSegments: segments });
    }
    if (occurrences.length >= 2) {
      repetitionGroups.push({ ...group, occurrences });
    }
  }

  const blocks: GrammarBlockV2[] = keptBlocks.map((block) => {
    const lineIds = block.lineIds.map((lineId) => lineMap.get(lineId)!.lineId);
    const times = lineIds.map((lineId) => currentLineById.get(lineId)!.timeMs);
    return {
      ...block,
      lineIds,
      startTimeMs: Math.min(...times),
      endTimeMs: Math.max(...times),
      meaning: {
        parts: block.meaning.parts.filter((part) => keptMeaningOccurrences.has(part.meaningUnitOccurrenceId))
      }
    };
  });
  const keptPhraseIds = new Set(phrases.map((phrase) => phrase.phraseId));
  const relations = analysis.relations.filter(
    (relation) => keptPhraseIds.has(relation.fromPhraseId) && keptPhraseIds.has(relation.toPhraseId)
  );
  const keptOccurrenceIds = new Set<string>([...keptMeaningOccurrences.keys(), ...keptPhraseOccurrenceIds]);
  const scopeIsKept = (scope: GrammarScopeV2): boolean => {
    if (scope.blockIds.some((blockId) => !keptBlockIds.has(blockId))) {
      return false;
    }
    if (scope.phraseId && !keptPhraseIds.has(scope.phraseId)) {
      return false;
    }
    if (scope.occurrenceIds?.some((occurrenceId) => !keptOccurrenceIds.has(occurrenceId))) {
      return false;
    }
    return true;
  };
  const grammarNotes = analysis.grammarNotes.filter((note) => scopeIsKept(note.scope));
  const uncertainties = analysis.uncertainties.filter((uncertainty) => scopeIsKept(uncertainty.scope));

  return {
    schema: analysis.schema,
    schemaVersion: analysis.schemaVersion,
    source: {
      lrcFile,
      songId: projection.songId,
      sourceLanguages: [...analysis.source.sourceLanguages],
      lineCount: projection.lineCount,
      lrcProjectionHash: projection.lrcProjectionHash
    },
    lines,
    repetitionGroups,
    meaningUnits,
    blocks,
    phrases,
    relations,
    grammarNotes,
    uncertainties,
    extensions: { ...analysis.extensions }
  };
}

/**
 * 按 NFC 正文顺序把一份可解析的 v2 分析重锚到当前 LRC 投影。
 *
 * 时间戳不参与匹配；当前 LRC 允许比分析多出未分析行。全部分析行匹配时
 * 返回 `retimed`，部分匹配时只保留可完整对齐的块并返回 `partial`；没有
 * 任何可保留块时返回 `unmatched`。任何无法证明安全的引用都不会强行贴附。
 */
export async function reanchorGrammarAnalysisAgainstProjection(input: {
  analysis: GrammarAnalysisV2;
  projection: GrammarSourceProjection;
  lrcFile: string;
}): Promise<GrammarReanchorResult> {
  const { analysis, projection, lrcFile } = input;
  if (!isValidSourceBasename(lrcFile)) {
    return { status: 'invalid', code: 'source-mismatch' };
  }
  if (analysis.source.lineCount !== analysis.lines.length) {
    return { status: 'invalid', code: 'reference-invalid' };
  }

  const { mapping, unmatched } = mapGrammarLinesToProjection(analysis, projection);
  const allLinesMatched = unmatched.size === 0;
  const adapted = buildReanchoredAnalysis({
    analysis,
    projection,
    lrcFile,
    mapping
  });
  if (adapted.blocks.length === 0) {
    return {
      status: 'unmatched',
      expected: analysis.source.lrcProjectionHash,
      actual: projection.lrcProjectionHash
    };
  }

  const schemaResult = validateGrammarAnalysisV2(adapted, { allowUncoveredLines: true });
  if (!schemaResult.ok) {
    return { status: 'invalid', code: 'reference-invalid' };
  }
  const projectionResult = await validateGrammarAnalysisAgainstProjection(
    { analysis: adapted, projection, lrcFile },
    { allowUncoveredLines: true }
  );
  if (projectionResult.status !== 'ready') {
    return { status: 'invalid', code: 'reference-invalid' };
  }

  return {
    status: 'ready',
    alignment: allLinesMatched ? 'retimed' : 'partial',
    analysis: adapted
  };
}

export type GrammarRetimeRefusalReason =
  | 'not-v2'
  | 'before-hash-mismatch'
  | 'source-text-changed'
  | 'source-order-changed'
  | 'line-count-changed'
  | 'reference-invalid'
  | 'invalid-line-end';

export type GrammarRetimeResult =
  | { status: 'retimed'; analysis: GrammarAnalysisV2; projectionHash: string }
  | { status: 'refused'; reason: GrammarRetimeRefusalReason };

function refuseRetime(reason: GrammarRetimeRefusalReason): Extract<GrammarRetimeResult, { status: 'refused' }> {
  return { status: 'refused', reason };
}

/**
 * 源文件时间轴编辑后的 sidecar 时间戳-only 重投影（ADR-0069）。
 *
 * 只允许 before/after 两个 LRC 投影在**文本、顺序、指纹**上完全一致、仅毫秒时间变化时执行。
 * 行 ID 含 timeMs，因此时间一变就必须重算 ID 并改写所有引用；块起止按成员行最小/最大重算，
 * 与外部生成器同口径。语义字段一律不动；任何无法证明只改时间的输入都拒绝，调用方保留旧 JSON。
 */
export async function retimeGrammarAnalysisForTimelineEdit(input: {
  analysis: GrammarAnalysisV2;
  beforeProjection: GrammarSourceProjection;
  afterProjection: GrammarSourceProjection;
}): Promise<GrammarRetimeResult> {
  const { analysis, beforeProjection, afterProjection } = input;

  if (!validateGrammarAnalysisV2(analysis).ok) {
    return refuseRetime('not-v2');
  }
  if (analysis.source.lrcProjectionHash !== beforeProjection.lrcProjectionHash) {
    return refuseRetime('before-hash-mismatch');
  }

  const beforeValidation = await validateGrammarAnalysisAgainstProjection({
    analysis,
    projection: beforeProjection,
    lrcFile: analysis.source.lrcFile
  });
  if (beforeValidation.status !== 'ready') {
    return refuseRetime('reference-invalid');
  }

  if (
    analysis.source.songId !== afterProjection.songId ||
    analysis.source.songId !== beforeProjection.songId ||
    analysis.source.lineCount !== afterProjection.lineCount ||
    analysis.source.lineCount !== beforeProjection.lineCount ||
    beforeProjection.lines.length !== afterProjection.lines.length
  ) {
    return refuseRetime('line-count-changed');
  }

  const beforeByOrder = new Map(beforeProjection.lines.map((line) => [line.sourceOrder, line]));
  const afterByOrder = new Map(afterProjection.lines.map((line) => [line.sourceOrder, line]));
  if (beforeByOrder.size !== afterByOrder.size) {
    return refuseRetime('source-order-changed');
  }

  const retimed = JSON.parse(JSON.stringify(analysis)) as GrammarAnalysisV2;
  const oldToNewLineId = new Map<string, string>();
  const newLineIds = new Set<string>();

  for (const line of retimed.lines) {
    const beforeLine = beforeByOrder.get(line.sourceOrder);
    const afterLine = afterByOrder.get(line.sourceOrder);
    if (!beforeLine || !afterLine) {
      return refuseRetime('source-order-changed');
    }
    if (
      beforeLine.lineId !== line.lineId ||
      beforeLine.timeMs !== line.timeMs ||
      beforeLine.text.normalize('NFC') !== afterLine.text.normalize('NFC') ||
      beforeLine.fingerprint !== afterLine.fingerprint ||
      line.text.normalize('NFC') !== afterLine.text.normalize('NFC') ||
      line.fingerprint !== afterLine.fingerprint
    ) {
      return refuseRetime('source-text-changed');
    }
    if (newLineIds.has(afterLine.lineId)) {
      return refuseRetime('reference-invalid');
    }

    oldToNewLineId.set(line.lineId, afterLine.lineId);
    newLineIds.add(afterLine.lineId);

    if (line.endTimeMs !== undefined && line.endTimeMs !== null) {
      const nextEndTimeMs = line.endTimeMs + (afterLine.timeMs - line.timeMs);
      if (nextEndTimeMs < afterLine.timeMs) {
        return refuseRetime('invalid-line-end');
      }
      line.endTimeMs = nextEndTimeMs;
    }

    line.timeMs = afterLine.timeMs;
    line.lineId = afterLine.lineId;
  }

  const timeByLineId = new Map(retimed.lines.map((line) => [line.lineId, line.timeMs]));
  const remapSegments = (segments: readonly GrammarSourceSegment[] | undefined): GrammarSourceSegment[] | null => {
    if (!segments) {
      return null;
    }
    const remapped: GrammarSourceSegment[] = [];
    for (const segment of segments) {
      const nextLineId = oldToNewLineId.get(segment.lineId);
      if (!nextLineId) {
        return null;
      }
      remapped.push({ ...segment, lineId: nextLineId });
    }
    return remapped;
  };

  for (const block of retimed.blocks) {
    const nextLineIds: string[] = [];
    for (const lineId of block.lineIds) {
      const nextLineId = oldToNewLineId.get(lineId);
      if (!nextLineId) {
        return refuseRetime('reference-invalid');
      }
      nextLineIds.push(nextLineId);
    }
    const times = nextLineIds.map((lineId) => timeByLineId.get(lineId));
    if (times.some((time) => time === undefined)) {
      return refuseRetime('reference-invalid');
    }
    block.lineIds = nextLineIds;
    block.startTimeMs = Math.min(...(times as number[]));
    block.endTimeMs = Math.max(...(times as number[]));
  }

  for (const meaningUnit of retimed.meaningUnits) {
    for (const occurrence of meaningUnit.occurrences) {
      const nextSegments = remapSegments(occurrence.sourceSegments);
      if (!nextSegments) {
        return refuseRetime('reference-invalid');
      }
      occurrence.sourceSegments = nextSegments;
    }
  }

  for (const phrase of retimed.phrases) {
    for (const occurrence of phrase.occurrences) {
      const nextSegments = remapSegments(occurrence.sourceSegments);
      if (!nextSegments) {
        return refuseRetime('reference-invalid');
      }
      occurrence.sourceSegments = nextSegments;
    }
  }

  for (const group of retimed.repetitionGroups) {
    for (const occurrence of group.occurrences) {
      const nextSegments = remapSegments(occurrence.sourceSegments);
      if (!nextSegments) {
        return refuseRetime('reference-invalid');
      }
      occurrence.sourceSegments = nextSegments;
    }
  }

  retimed.source.lrcProjectionHash = afterProjection.lrcProjectionHash;
  const afterValidation = await validateGrammarAnalysisAgainstProjection({
    analysis: retimed,
    projection: afterProjection,
    lrcFile: retimed.source.lrcFile
  });
  if (afterValidation.status !== 'ready') {
    return refuseRetime('reference-invalid');
  }

  return {
    status: 'retimed',
    analysis: retimed,
    projectionHash: afterProjection.lrcProjectionHash
  };
}
