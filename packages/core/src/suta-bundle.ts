/**
 * `.suta` 歌词学习包（Lyric Study Bundle）的跨层容器契约（ADR-0079）。
 *
 * 保持纯 JS/TS（零 Node/Electron 依赖），供 core / indexer / desktop / tests 共用。
 * 容器解析刻意只校验外层包结构与内嵌 `lrc` 行数组，不对 `grammar` 做语义/Schema 校验，
 * 以便「外层和 LRC 合法、但内嵌 grammar 损坏或失配」的曲目仍能正常入库播放。
 */

import type { GrammarAnalysisV4 } from './lyrics-grammar.js';

export const SUTA_BUNDLE_EXTENSION = '.suta';
export const SUTA_BUNDLE_SCHEMA = 'sakurauta.lyric-study-bundle';
export const SUTA_BUNDLE_FORMAT_VERSION = 1 as const;
/** 单文件读取上限：6 MiB（对应原 .lrc 4 MiB + .json 2 MiB 上限之和）。 */
export const MAX_SUTA_BUNDLE_BYTES = 6 * 1024 * 1024;

const SUTA_BUNDLE_ALLOWED_KEYS = new Set(['schema', 'formatVersion', 'audioSources', 'lrc', 'grammar']);

const AUDIO_SOURCE_KEY_REGEX = /^[a-z][a-z0-9_-]*$/;

export type SutaAudioSources = Record<string, string[]>;

export interface SutaBundleV1<TGrammar = GrammarAnalysisV4> {
  schema: typeof SUTA_BUNDLE_SCHEMA;
  formatVersion: typeof SUTA_BUNDLE_FORMAT_VERSION;
  audioSources?: SutaAudioSources;
  lrc: string[];
  grammar: TGrammar;
}

export type SutaContainerInvalidCode = 'json-parse' | 'unsupported-bundle-version' | 'bundle-invalid';

export type SutaContainerParseResult =
  | {
      ok: true;
      /** Existing reader view: trim entries and omit platforms without nonblank values. */
      audioSources?: SutaAudioSources;
      /** Lossless rewrite input: retain every validated platform array verbatim. */
      rawAudioSources?: SutaAudioSources;
      lrcLines: string[];
      lrcText: string;
      rawGrammar: unknown;
    }
  | {
      ok: false;
      code: SutaContainerInvalidCode;
      message: string;
    };

function lowerExtension(filePath: string): string {
  const normalized = filePath.replaceAll('\\', '/').trim();
  const lastSlash = normalized.lastIndexOf('/');
  const baseName = lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
  const dotIndex = baseName.lastIndexOf('.');
  if (dotIndex <= 0) {
    return '';
  }
  return baseName.slice(dotIndex).toLowerCase();
}

export function isSutaBundlePath(filePath: string): boolean {
  return lowerExtension(filePath) === SUTA_BUNDLE_EXTENSION;
}

export function isAudioLyricSourcePath(filePath: string): boolean {
  const ext = lowerExtension(filePath);
  return ext === '.lrc' || ext === SUTA_BUNDLE_EXTENSION;
}

function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseSutaContainer(rawText: string): SutaContainerParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripUtf8Bom(rawText));
  } catch {
    return {
      ok: false,
      code: 'json-parse',
      message: '歌词学习包不是有效的 JSON'
    };
  }

  if (!isPlainRecord(parsed)) {
    return {
      ok: false,
      code: 'bundle-invalid',
      message: '歌词学习包顶层必须是 JSON 对象'
    };
  }

  for (const key of Object.keys(parsed)) {
    if (!SUTA_BUNDLE_ALLOWED_KEYS.has(key)) {
      return {
        ok: false,
        code: 'bundle-invalid',
        message: `歌词学习包包含未定义的顶层字段：${key}`
      };
    }
  }

  if (parsed.schema !== SUTA_BUNDLE_SCHEMA) {
    return {
      ok: false,
      code: 'bundle-invalid',
      message: '歌词学习包 schema 标识无效'
    };
  }

  if (!Object.prototype.hasOwnProperty.call(parsed, 'formatVersion')) {
    return {
      ok: false,
      code: 'bundle-invalid',
      message: '歌词学习包缺少 formatVersion 字段'
    };
  }

  if (parsed.formatVersion !== SUTA_BUNDLE_FORMAT_VERSION) {
    return {
      ok: false,
      code: 'unsupported-bundle-version',
      message: `不支持的歌词学习包格式版本：${String(parsed.formatVersion)}`
    };
  }

  if (!Object.prototype.hasOwnProperty.call(parsed, 'grammar')) {
    return {
      ok: false,
      code: 'bundle-invalid',
      message: '歌词学习包缺少 grammar 字段'
    };
  }

  const rawLrc = parsed.lrc;
  if (!Array.isArray(rawLrc) || rawLrc.length === 0) {
    return {
      ok: false,
      code: 'bundle-invalid',
      message: '歌词学习包的 lrc 字段必须是非空字符串数组'
    };
  }

  let hasNonEmptyLine = false;
  const lrcLines: string[] = [];
  for (let index = 0; index < rawLrc.length; index += 1) {
    const item = rawLrc[index];
    if (typeof item !== 'string' || item.includes('\r') || item.includes('\n')) {
      return {
        ok: false,
        code: 'bundle-invalid',
        message: `歌词学习包的 lrc[${index}] 必须是不含换行符的字符串`
      };
    }
    if (item.trim().length > 0) {
      hasNonEmptyLine = true;
    }
    lrcLines.push(item);
  }

  if (!hasNonEmptyLine) {
    return {
      ok: false,
      code: 'bundle-invalid',
      message: '歌词学习包的 lrc 不包含任何有效歌词文本'
    };
  }

  const audioSourcesResult = parseSutaAudioSources(parsed.audioSources);
  if (!audioSourcesResult.ok) {
    return audioSourcesResult;
  }

  return {
    ok: true,
    ...(audioSourcesResult.audioSources ? { audioSources: audioSourcesResult.audioSources } : {}),
    ...(audioSourcesResult.rawAudioSources ? { rawAudioSources: audioSourcesResult.rawAudioSources } : {}),
    lrcLines,
    lrcText: lrcLines.join('\n'),
    rawGrammar: parsed.grammar
  };
}

function parseSutaAudioSources(
  raw: unknown
):
  | { ok: true; audioSources?: SutaAudioSources; rawAudioSources?: SutaAudioSources }
  | { ok: false; code: 'bundle-invalid'; message: string } {
  if (raw === undefined) {
    return { ok: true };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {
      ok: false,
      code: 'bundle-invalid',
      message: '.suta audioSources must be a plain object mapping platform keys to string arrays'
    };
  }
  const validated: Record<string, string[]> = {};
  const rawValidated: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!AUDIO_SOURCE_KEY_REGEX.test(key)) {
      return {
        ok: false,
        code: 'bundle-invalid',
        message: `.suta audioSources contains invalid platform key "${key}"`
      };
    }
    if (!Array.isArray(value)) {
      return {
        ok: false,
        code: 'bundle-invalid',
        message: `.suta audioSources.${key} must be an array of strings`
      };
    }
    const items: string[] = [];
    const rawItems: string[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const entry = value[i];
      if (typeof entry !== 'string' || /[\r\n]/.test(entry) || entry.trim().length === 0) {
        return {
          ok: false,
          code: 'bundle-invalid',
          message: `.suta audioSources.${key}[${i}] must be a non-blank single-line string`
        };
      }
      items.push(entry.trim());
      rawItems.push(entry);
    }
    rawValidated[key] = rawItems;
    if (items.length > 0) {
      validated[key] = items;
    }
  }
  return {
    ok: true,
    audioSources: Object.keys(validated).length > 0 ? validated : undefined,
    rawAudioSources: Object.keys(rawValidated).length > 0 ? rawValidated : undefined
  };
}

/**
 * 按 ADR-0084 的半紧凑契约序列化：外层与 lrc 可读，audioSources / grammar 保持单行紧凑。
 */
export function serializeSutaBundle<TGrammar = unknown>(bundle: {
  schema?: typeof SUTA_BUNDLE_SCHEMA;
  formatVersion?: typeof SUTA_BUNDLE_FORMAT_VERSION;
  audioSources?: Readonly<Record<string, readonly string[]>>;
  lrc: readonly string[];
  grammar: TGrammar;
}): string {
  const hasAudioSources = bundle.audioSources !== undefined && Object.keys(bundle.audioSources).length > 0;
  const schema = bundle.schema ?? SUTA_BUNDLE_SCHEMA;
  const formatVersion = bundle.formatVersion ?? SUTA_BUNDLE_FORMAT_VERSION;
  const lines = [
    '{',
    `  "schema": ${JSON.stringify(schema)},`,
    `  "formatVersion": ${JSON.stringify(formatVersion)},`,
    ...(hasAudioSources ? [`  "audioSources": ${JSON.stringify(bundle.audioSources)},`] : []),
    '  "lrc": [',
    ...bundle.lrc.map((line, index) => `    ${JSON.stringify(line)}${index === bundle.lrc.length - 1 ? '' : ','}`),
    '  ],',
    `  "grammar": ${JSON.stringify(bundle.grammar)}`,
    '}'
  ];
  return `${lines.join('\n')}\n`;
}
