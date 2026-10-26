/**
 * Lyrics Grammar Sidecar v1 的跨层契约。
 *
 * 本文件是 Schema、行身份、投影 hash 与引用校验的唯一来源。renderer 只消费这些类型；
 * main 侧读取 sidecar 后也在这里完成确定性校验，避免读取器与渲染器各解释一套规则。
 */

import { classifyTimedLyricLines } from './lyric-text.js';

export const LYRICS_GRAMMAR_ANALYSIS_SCHEMA = 'sakurauta.lyrics-grammar-analysis';
export const LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION = 1 as const;
export const LYRICS_GRAMMAR_PROJECTION_VERSION = 'sakurauta-lrc-text-projection-v1';
export const LYRICS_GRAMMAR_LINE_ID_VERSION = 'sakurauta-lyric-line-id-v1';
export const LYRICS_GRAMMAR_FINGERPRINT_VERSION = 'sakurauta-lyric-text-fingerprint-v1';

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

export interface GrammarAnalysisLineV1 {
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

export interface GrammarBlockV1 {
  blockId: string;
  lineIds: string[];
  startTimeMs: number;
  endTimeMs: number;
  meaning: string;
  register?: string;
  labels: GrammarLabel[];
  confidence: number;
  notes?: string;
}

export type GrammarPhraseKind = 'token' | 'phrase' | 'clause' | 'sentence' | 'discourse';

export interface GrammarPhraseV1 {
  phraseId: string;
  blockIds: string[];
  kind: GrammarPhraseKind;
  sourceSegments: GrammarSourceSegment[];
  surface: string;
  role: string;
  labels: GrammarLabel[];
  explanation: string;
  gloss?: string;
  confidence: number;
  alternatives?: string[];
  notes?: string;
}

export interface GrammarRelationV1 {
  relationId: string;
  fromPhraseId: string;
  toPhraseId: string;
  type: string;
  labels: GrammarLabel[];
  explanation?: string;
  confidence: number;
}

export interface GrammarScopeV1 {
  blockId: string;
  phraseId?: string;
}

export interface GrammarNoteV1 {
  noteId: string;
  scope: GrammarScopeV1;
  explanation: string;
  labels: GrammarLabel[];
  confidence: number;
}

export type GrammarUncertaintyKind = 'ambiguity' | 'translation' | 'syntax' | 'register' | 'cultural' | 'other';

export interface GrammarUncertaintyV1 {
  uncertaintyId: string;
  scope: GrammarScopeV1;
  kind: GrammarUncertaintyKind;
  message: string;
  alternatives: string[];
  confidence?: number;
}

export interface GrammarAnalysisV1 {
  schema: typeof LYRICS_GRAMMAR_ANALYSIS_SCHEMA;
  schemaVersion: typeof LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION;
  source: {
    lrcFile: string;
    songId: string;
    sourceLanguages: string[];
    lineCount: number;
    lrcProjectionHash: string;
  };
  lines: GrammarAnalysisLineV1[];
  blocks: GrammarBlockV1[];
  phrases: GrammarPhraseV1[];
  relations: GrammarRelationV1[];
  grammarNotes: GrammarNoteV1[];
  uncertainties: GrammarUncertaintyV1[];
  extensions?: Record<string, unknown>;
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
  | 'schema-invalid'
  | 'source-mismatch'
  | 'reference-invalid';

export type GrammarSidecarResult =
  | { status: 'ready'; projectionHash: string; analysis: GrammarAnalysisV1 }
  | { status: 'missing'; projectionHash: string }
  | { status: 'unsupported'; reason: 'video' | 'non-lrc' | 'remote' }
  | { status: 'invalid'; code: GrammarSidecarInvalidCode; message: string }
  | { status: 'stale'; expected: string; actual: string };

const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;
const ID_PATTERN = /^[a-z][a-z0-9_-]{2,63}$/;
const LANGUAGE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/;
const LABEL_NAMESPACE_PATTERN = /^[a-z][a-z0-9:-]{1,31}$/;
const HTML_TAG_PATTERN = /<\s*\/?\s*[A-Za-z][^>]*>|<!--/u;

/**
 * v1 的规范 JSON Schema。读取器的结构校验直接执行这份对象，不另写一套字段清单。
 * 只支持本协议实际使用的 JSON Schema 子集；遇到未知关键字会 fail closed。
 */
export const LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA: Readonly<Record<string, unknown>> = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://sakurauta.app/schemas/lyrics-grammar-sidecar/v1.json',
  title: 'SakuraUta Lyrics Grammar Analysis Sidecar',
  description:
    'A user-generated, read-only grammar analysis sidecar for a local LRC file. It never contains per-line translations.',
  type: 'object',
  additionalProperties: false,
  required: [
    'schema',
    'schemaVersion',
    'source',
    'lines',
    'blocks',
    'phrases',
    'relations',
    'grammarNotes',
    'uncertainties'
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
          items: { type: 'string', pattern: LANGUAGE_PATTERN.source }
        },
        lineCount: { type: 'integer', minimum: 1 },
        lrcProjectionHash: { $ref: '#/$defs/hash' }
      }
    },
    lines: { type: 'array', minItems: 1, items: { $ref: '#/$defs/line' } },
    blocks: { type: 'array', minItems: 1, items: { $ref: '#/$defs/block' } },
    phrases: { type: 'array', items: { $ref: '#/$defs/phrase' } },
    relations: { type: 'array', items: { $ref: '#/$defs/relation' } },
    grammarNotes: { type: 'array', items: { $ref: '#/$defs/grammarNote' } },
    uncertainties: { type: 'array', items: { $ref: '#/$defs/uncertainty' } },
    extensions: { type: 'object', additionalProperties: true }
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
        languageSpans: { type: 'array', items: { $ref: '#/$defs/languageSpan' } }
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
    block: {
      type: 'object',
      additionalProperties: false,
      required: ['blockId', 'lineIds', 'startTimeMs', 'endTimeMs', 'meaning', 'labels', 'confidence'],
      properties: {
        blockId: { $ref: '#/$defs/id' },
        lineIds: { type: 'array', minItems: 1, items: { $ref: '#/$defs/id' } },
        startTimeMs: { type: 'integer', minimum: 0 },
        endTimeMs: { type: 'integer', minimum: 0 },
        meaning: { type: 'string', minLength: 1 },
        register: { type: 'string', maxLength: 80 },
        labels: { type: 'array', items: { $ref: '#/$defs/label' } },
        confidence: { type: 'number', minimum: 0, maximum: 1 },
        notes: { type: 'string' }
      }
    },
    phrase: {
      type: 'object',
      additionalProperties: false,
      required: [
        'phraseId',
        'blockIds',
        'kind',
        'sourceSegments',
        'surface',
        'role',
        'labels',
        'explanation',
        'confidence'
      ],
      properties: {
        phraseId: { $ref: '#/$defs/id' },
        blockIds: { type: 'array', minItems: 1, items: { $ref: '#/$defs/id' } },
        kind: { enum: ['token', 'phrase', 'clause', 'sentence', 'discourse'] },
        sourceSegments: { type: 'array', minItems: 1, items: { $ref: '#/$defs/segment' } },
        surface: { type: 'string', minLength: 1 },
        role: { type: 'string', minLength: 1, maxLength: 60 },
        labels: { type: 'array', items: { $ref: '#/$defs/label' } },
        explanation: { type: 'string', minLength: 1 },
        gloss: { type: 'string' },
        confidence: { type: 'number', minimum: 0, maximum: 1 },
        alternatives: { type: 'array', items: { type: 'string' } },
        notes: { type: 'string' }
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
      required: ['blockId'],
      properties: {
        blockId: { $ref: '#/$defs/id' },
        phraseId: { $ref: '#/$defs/id' }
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
  'schema-invalid': '语法分析文件不符合 Schema v1',
  'source-mismatch': '语法分析文件与当前歌曲不匹配',
  'reference-invalid': '语法分析文件包含无效的行或引用'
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
 * `classifyTimedLyricLines`）。空时间戳行不进入投影。不能按时间戳重排：
 * sidecar 的 `sourceOrder` 与生成器都以 LRC 文件顺序为准，交换两行也必须触发 `stale`。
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

  const ref = schema.$ref;
  if (typeof ref === 'string') {
    const referenced = resolveJsonPointer(root, ref);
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

function collectHtmlStrings(value: unknown, path: string, issues: SchemaIssue[]): void {
  if (typeof value === 'string') {
    if (HTML_TAG_PATTERN.test(value)) {
      issues.push(schemaIssue(path, 'html'));
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectHtmlStrings(item, `${path}[${index}]`, issues));
    return;
  }
  if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      collectHtmlStrings(child, `${path}.${key}`, issues);
    }
  }
}

export type GrammarSchemaValidationResult = { ok: true; value: GrammarAnalysisV1 } | { ok: false; issue: SchemaIssue };

export function validateGrammarAnalysisV1(value: unknown): GrammarSchemaValidationResult {
  const issues: SchemaIssue[] = [];
  validateSchemaValue(value, LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA, LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA, '$', issues);

  if (issues.length === 0 && isRecord(value) && isRecord(value.source)) {
    const lrcFile = value.source.lrcFile;
    if (typeof lrcFile === 'string' && !isValidSourceBasename(lrcFile)) {
      issues.push(schemaIssue('$.source.lrcFile', 'basename'));
    }

    const sourceLanguages = value.source.sourceLanguages;
    if (Array.isArray(sourceLanguages)) {
      const languages = sourceLanguages.filter((item): item is string => typeof item === 'string');
      if (hasDuplicates(languages)) {
        issues.push(schemaIssue('$.source.sourceLanguages', 'unique'));
      }
    }
  }

  if (issues.length === 0) {
    collectHtmlStrings(value, '$', issues);
  }

  return issues.length === 0 ? { ok: true, value: value as GrammarAnalysisV1 } : { ok: false, issue: issues[0] };
}

export type GrammarProjectionValidationResult =
  | { status: 'ready' }
  | { status: 'stale'; expected: string; actual: string }
  | { status: 'invalid'; code: 'source-mismatch' | 'reference-invalid' };

function hasDuplicates(values: readonly string[]): boolean {
  return new Set(values).size !== values.length;
}

function isSpanWithinText(text: string, start: number, end: number): boolean {
  return start >= 0 && end > start && end <= codePointLength(text);
}

function isValidSourceBasename(value: string): boolean {
  return value !== '.' && value !== '..' && !value.includes('/') && !value.includes('\\') && !value.includes('\0');
}

/**
 * 将 v1 analysis 与当前 LRC 原文投影逐项对齐。
 * 先比较 projection hash；hash 不同只返回 `stale`，之后才检查引用与 Unicode 范围。
 */
export async function validateGrammarAnalysisAgainstProjection(input: {
  analysis: GrammarAnalysisV1;
  projection: GrammarSourceProjection;
  lrcFile: string;
}): Promise<GrammarProjectionValidationResult> {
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

  const analysisLineIds = analysis.lines.map((line) => line.lineId);
  if (hasDuplicates(analysisLineIds)) {
    return { status: 'invalid', code: 'reference-invalid' };
  }

  const projectionById = new Map(projection.lines.map((line) => [line.lineId, line]));
  const analysisLinesById = new Map<string, GrammarAnalysisLineV1>();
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

  const blockIds = analysis.blocks.map((block) => block.blockId);
  const phraseIds = analysis.phrases.map((phrase) => phrase.phraseId);
  const relationIds = analysis.relations.map((relation) => relation.relationId);
  const noteIds = analysis.grammarNotes.map((note) => note.noteId);
  const uncertaintyIds = analysis.uncertainties.map((uncertainty) => uncertainty.uncertaintyId);
  const allEntityIds = [...analysisLineIds, ...blockIds, ...phraseIds, ...relationIds, ...noteIds, ...uncertaintyIds];
  if (
    hasDuplicates(blockIds) ||
    hasDuplicates(phraseIds) ||
    hasDuplicates(relationIds) ||
    hasDuplicates(noteIds) ||
    hasDuplicates(uncertaintyIds) ||
    hasDuplicates(allEntityIds)
  ) {
    return { status: 'invalid', code: 'reference-invalid' };
  }

  const blockById = new Map(analysis.blocks.map((block) => [block.blockId, block]));
  const phraseById = new Map(analysis.phrases.map((phrase) => [phrase.phraseId, phrase]));

  for (const line of analysis.lines) {
    if (!analysis.source.sourceLanguages.includes(line.language)) {
      return { status: 'invalid', code: 'reference-invalid' };
    }
    let previousEnd = 0;
    for (const span of line.languageSpans ?? []) {
      if (
        !isSpanWithinText(line.text, span.start, span.end) ||
        span.start < previousEnd ||
        !analysis.source.sourceLanguages.includes(span.language)
      ) {
        return { status: 'invalid', code: 'reference-invalid' };
      }
      previousEnd = span.end;
    }
  }

  for (const block of analysis.blocks) {
    const blockLineTimes = block.lineIds
      .map((lineId) => analysisLinesById.get(lineId))
      .filter((line): line is GrammarAnalysisLineV1 => line !== undefined)
      .map((line) => line.timeMs);
    if (
      block.lineIds.length === 0 ||
      hasDuplicates(block.lineIds) ||
      block.lineIds.some((lineId) => !analysisLinesById.has(lineId)) ||
      blockLineTimes.length !== block.lineIds.length ||
      block.startTimeMs > Math.min(...blockLineTimes) ||
      block.endTimeMs < Math.max(...blockLineTimes) ||
      block.endTimeMs < block.startTimeMs
    ) {
      return { status: 'invalid', code: 'reference-invalid' };
    }
  }

  for (const phrase of analysis.phrases) {
    if (
      phrase.blockIds.length === 0 ||
      hasDuplicates(phrase.blockIds) ||
      phrase.blockIds.some((blockId) => !blockById.has(blockId))
    ) {
      return { status: 'invalid', code: 'reference-invalid' };
    }
    const scopedLineIds = new Set(phrase.blockIds.flatMap((blockId) => blockById.get(blockId)?.lineIds ?? []));
    const segmentTexts: string[] = [];
    for (const segment of phrase.sourceSegments) {
      const line = analysisLinesById.get(segment.lineId);
      if (
        !line ||
        !scopedLineIds.has(segment.lineId) ||
        !isSpanWithinText(line.text, segment.start, segment.end) ||
        sliceByCodePoint(line.text, segment.start, segment.end) !== segment.text
      ) {
        return { status: 'invalid', code: 'reference-invalid' };
      }
      segmentTexts.push(segment.text);
    }
    if (phrase.surface !== segmentTexts.join('')) {
      return { status: 'invalid', code: 'reference-invalid' };
    }
  }

  for (const relation of analysis.relations) {
    if (
      !phraseById.has(relation.fromPhraseId) ||
      !phraseById.has(relation.toPhraseId) ||
      relation.fromPhraseId === relation.toPhraseId
    ) {
      return { status: 'invalid', code: 'reference-invalid' };
    }
  }

  const validateScope = (scope: GrammarScopeV1): boolean => {
    const block = blockById.get(scope.blockId);
    if (!block) {
      return false;
    }
    if (scope.phraseId === undefined) {
      return true;
    }
    const phrase = phraseById.get(scope.phraseId);
    return Boolean(phrase?.blockIds.includes(scope.blockId));
  };

  if (
    analysis.grammarNotes.some((note) => !validateScope(note.scope)) ||
    analysis.uncertainties.some((uncertainty) => !validateScope(uncertainty.scope))
  ) {
    return { status: 'invalid', code: 'reference-invalid' };
  }

  return { status: 'ready' };
}
