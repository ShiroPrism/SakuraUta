import type {
  GrammarLabel,
  GrammarNoteV4,
  GrammarPhraseKind,
  GrammarRelationV4,
  GrammarSidecarResult,
  GrammarUncertaintyV4,
  HydratedGrammarAnalysisV4,
  HydratedGrammarBlockV4,
  HydratedGrammarPhraseOccurrence,
  HydratedGrammarPhraseV4,
  HydratedGrammarSourceSegment
} from '@okashi/core';
import type { DisplayLyricLine } from '../types/lyrics.js';
import { t } from '../i18n/index.js';
import {
  FALLBACK_LINE_DURATION_SEC,
  findDisplayLineIndex,
  findLineIndexAtOrBefore,
  getDisplayLineEndTime
} from './lyricLines.js';
import {
  convertSimplifiedChinese,
  hasKanaOrHangul,
  hasSimplifiedChineseMarkers,
  QUOTED_LEARNER_TEXT
} from './traditionalChinese.js';

export interface GrammarLinePresentation {
  lineId: string;
  sourceOrder: number;
  time: number;
  text: string;
  displayLineIndex: number | null;
}

export interface GrammarSourceLinePresentation {
  lineId: string;
  sourceOrder: number;
  time: number;
  text: string;
  segmentText: string;
  active: boolean;
}

export interface GrammarSurfaceSegment {
  text: string;
  active: boolean;
}

export type GrammarLabelPresentationReason = 'known-mapping' | 'explicit-display' | 'canonical-fallback';

export interface GrammarLabelPresentation {
  raw: string;
  text: string;
  reason: GrammarLabelPresentationReason;
  visibleInUi: boolean;
}

export interface GrammarPhrasePresentation {
  phrase: GrammarPhrasePresentationData;
  labels: GrammarLabelPresentation[];
  surfaceSegments: GrammarSurfaceSegment[];
  sourceLines: GrammarSourceLinePresentation[];
  active: boolean;
}

/**
 * Block-level repetition facts. The renderer never discovers repetitions; it
 * only aggregates the occurrences declared by the validated analysis.
 */
export interface GrammarBlockRepetitionSummary {
  /** Unique source line IDs covered by every repetition occurrence of this block, in source order. */
  sharedLineIds: string[];
  /** Unique other blocks sharing at least one repetition group, in analysis document order. */
  otherBlockIds: string[];
}

/**
 * Repetition facts resolved against the numbered learning blocks. `cue` is the
 * single learner-facing sentence rendered by the detail header.
 */
export interface GrammarBlockSharedSpan {
  lineCount: number;
  otherOrdinals: number[];
  cue: string | null;
}

export interface GrammarRelationPresentation {
  relation: GrammarRelationV4;
  labels: GrammarLabelPresentation[];
  fromSurface: string;
  toSurface: string;
  active: boolean;
}

export type GrammarPhrasePresentationData = Omit<HydratedGrammarPhraseV4, 'occurrences'> & {
  occurrenceId: string;
  sourceSegments: HydratedGrammarSourceSegment[];
};

export type GrammarBlockPresentationData = Omit<HydratedGrammarBlockV4, 'meaning'> & {
  meaning: string;
};

export interface GrammarBlockPresentation {
  block: GrammarBlockPresentationData;
  labels: GrammarLabelPresentation[];
  sourceLines: GrammarSourceLinePresentation[];
  phrases: GrammarPhrasePresentation[];
  notes: GrammarNoteV4[];
  uncertainties: GrammarUncertaintyV4[];
  relations: GrammarRelationPresentation[];
  repetition: GrammarBlockRepetitionSummary;
  active: boolean;
}

export interface GrammarBlockSectionPresentation {
  block: GrammarBlockPresentation;
  ordinal: number;
  overlaps: boolean;
  sharedSpan: GrammarBlockSharedSpan;
}

export interface ProgressSegmentMarker {
  blockId: string;
  ordinal: number;
  startSec: number;
  endSec: number;
}

export interface VisibleProgressSegmentMarker extends ProgressSegmentMarker {
  percent: number;
}

export interface GrammarBlockOverviewFacts {
  previewText: string;
  sourceLineCount: number;
  grammarPointCount: number;
}

export interface GrammarBlockPreviewRange {
  startSec: number;
  endSec: number;
}

/**
 * 预览区间推导所需的上下文。缺省时退回「只看 block 毫秒区间」的旧口径，
 * 因此只读 sidecar 字段的调用方（以及既有测试）行为不变。
 */
export interface GrammarBlockPreviewContext {
  sourceLines: readonly Pick<GrammarSourceLinePresentation, 'sourceOrder' | 'time'>[];
  displayLines: readonly DisplayLyricLine[];
}

export interface GrammarPanelPresentation {
  activeBlockIds: string[];
  activePhraseIds: string[];
  activeLineIds: string[];
  blocks: GrammarBlockPresentation[];
}

export type GrammarPanelState =
  'idle' | 'loading' | 'error' | 'ready' | 'missing' | 'unsupported' | 'invalid' | 'unmatched';

export function resolveGrammarPanelState(
  result: GrammarSidecarResult | null,
  isLoading: boolean,
  error: string
): GrammarPanelState {
  if (isLoading) {
    return 'loading';
  }
  if (error) {
    return 'error';
  }
  return result?.status ?? 'idle';
}

/**
 * 入口规则：
 *
 * - `missing` / `unsupported`：没有入口，原歌词界面逐字不变；
 * - `invalid` / `unmatched`：入口可见，进入后给出非阻断诊断（用户需要知道为什么不可用）；
 * - `ready`：入口可见。
 *
 * 如果用户已停在段落解析页而文件被删除/变为不支持，状态监听退回滚动歌词。
 */
export function isGrammarPanelEntryVisible(result: GrammarSidecarResult | null): boolean {
  return result?.status === 'ready' || result?.status === 'invalid' || result?.status === 'unmatched';
}

/**
 * 停在「段落解析」页签时是否应退回「滚动歌词」。
 *
 * 判据是**用户能否继续留在这个面**，而不是「现在有没有结果」：
 * - 加载中 / 请求出错：保留页签，让面板自己显示加载或错误（短暂无结果不等于功能消失）；
 * - `result === null` 且不在加载/错误态：初始化或关闭态，可回退；
 * - `missing` / `unsupported`：明确没有入口，回退；
 * - `ready` / `invalid` / `unmatched`：保留（后两者要展示非阻断诊断）。
 *
 * ⚠️ 别退回「`result` 为空就回退」：曲库事件重取期间 result 必然短暂为空，
 * 那正是实机上段落解析页签被顶回滚动歌词的机制。
 */
export function shouldResetGrammarTab(options: {
  result: GrammarSidecarResult | null;
  isLoading: boolean;
  error: string;
}): boolean {
  if (options.isLoading || options.error) {
    return false;
  }
  const status = options.result?.status ?? null;
  return status === null || status === 'missing' || status === 'unsupported';
}

const PHRASE_KIND_KEYS: Record<GrammarPhraseKind, string> = {
  token: 'token',
  phrase: 'phrase',
  clause: 'clause',
  sentence: 'sentence',
  discourse: 'discourse'
};

const UNCERTAINTY_KIND_KEYS: Record<GrammarUncertaintyV4['kind'], string> = {
  ambiguity: 'ambiguity',
  translation: 'translation',
  syntax: 'syntax',
  register: 'register',
  cultural: 'cultural',
  other: 'other'
};

const GRAMMAR_LABEL_KEYS: Record<string, string> = {
  'grammar:particle': 'grammarParticle',
  'grammar:conjugation': 'grammarConjugation',
  'grammar:tense': 'grammarTense',
  'grammar:aspect': 'grammarAspect',
  'grammar:politeness': 'grammarPoliteness',
  'syntax:subject': 'syntaxSubject',
  'syntax:object': 'syntaxObject',
  'syntax:modifier': 'syntaxModifier',
  'discourse:contrast': 'discourseContrast',
  'discourse:cause': 'discourseCause',
  'discourse:memory': 'discourseMemory',
  'register:casual': 'registerCasual',
  'register:formal': 'registerFormal'
};

const REGISTER_KEYS: Record<string, string> = {
  introspective: 'introspective',
  reflective: 'introspective',
  formal: 'formal',
  casual: 'casual',
  colloquial: 'casual',
  conversational: 'casual',
  polite: 'polite',
  neutral: 'neutral',
  literary: 'literary',
  written: 'literary',
  spoken: 'casual',
  humble: 'humble',
  honorific: 'honorific',
  poetic: 'poetic',
  slang: 'slang'
};

const ROLE_KEYS: Record<string, string> = {
  subject: 'subject',
  object: 'object',
  'direct-object': 'directObject',
  'indirect-object': 'indirectObject',
  predicate: 'predicate',
  topic: 'topic',
  modifier: 'modifier',
  verb: 'verb',
  noun: 'noun',
  adjective: 'adjective',
  adverb: 'adverb',
  particle: 'particle',
  auxiliary: 'auxiliary',
  complement: 'complement',
  clause: 'clause',
  phrase: 'phrase',
  time: 'time',
  place: 'place',
  reason: 'reason',
  contrast: 'contrast',
  continuation: 'continuation',
  connector: 'connector',
  conjunction: 'conjunction',
  condition: 'condition',
  concession: 'concession',
  manner: 'manner',
  question: 'question',
  request: 'request',
  imperative: 'imperative',
  desire: 'desire',
  invitation: 'invitation',
  vocative: 'vocative',
  exclamation: 'exclamation',
  negation: 'negation',
  quote: 'quote',
  theme: 'theme'
};

const CJK_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const ASCII_IDENTIFIER_PATTERN = /[A-Za-z0-9_]/u;
const MAX_CACHED_GRAMMAR_PROJECTED_TEXT = 512;
const MAX_CACHED_GRAMMAR_PROJECTED_TEXT_LENGTH = 4096;

type GrammarTextProjector = (text: string) => string;

interface GrammarTextRange {
  start: number;
  end: number;
}

// Active-line changes rebuild the presentation for the same hydrated analysis.
// Keep source scanning and per-field conversion memoized for that analysis object.
const grammarTextProjectorByAnalysis = new WeakMap<HydratedGrammarAnalysisV4, GrammarTextProjector>();

function isLearnerFacingText(value: string): boolean {
  return CJK_PATTERN.test(value) && !ASCII_IDENTIFIER_PATTERN.test(value) && !value.includes(':');
}

function isSimplifiedChineseLearnerLanguage(value: string): boolean {
  const normalized = value.toLowerCase();
  return normalized === 'zh-cn' || normalized === 'zh-hans' || normalized.startsWith('zh-hans-');
}

function collectKnownGrammarSourceTexts(analysis: HydratedGrammarAnalysisV4): string[] {
  const sources = new Set<string>();
  const add = (text: string | undefined): void => {
    if (text) {
      sources.add(text);
    }
  };

  for (const line of analysis.lines) {
    add(line.text);
  }
  for (const group of analysis.repetitionGroups) {
    for (const occurrence of group.occurrences) {
      for (const segment of occurrence.sourceSegments) {
        add(segment.text);
      }
    }
  }
  for (const unit of analysis.meaningUnits) {
    for (const occurrence of unit.occurrences) {
      for (const segment of occurrence.sourceSegments) {
        add(segment.text);
      }
    }
  }
  for (const phrase of analysis.phrases) {
    add(phrase.surface);
    for (const occurrence of phrase.occurrences) {
      for (const segment of occurrence.sourceSegments) {
        add(segment.text);
      }
    }
  }

  return [...sources].filter((text) => text.length > 0);
}

function collectProtectedGrammarTextRanges(text: string, knownSourceTexts: readonly string[]): GrammarTextRange[] {
  const candidates: GrammarTextRange[] = [];
  QUOTED_LEARNER_TEXT.lastIndex = 0;
  for (const match of text.matchAll(QUOTED_LEARNER_TEXT)) {
    if (match.index !== undefined && match[0]) {
      candidates.push({ start: match.index, end: match.index + match[0].length });
    }
  }

  for (const sourceText of knownSourceTexts) {
    let start = text.indexOf(sourceText);
    while (start >= 0) {
      candidates.push({ start, end: start + sourceText.length });
      start = text.indexOf(sourceText, start + Math.max(1, sourceText.length));
    }
  }

  candidates.sort((left, right) => left.start - right.start || right.end - left.end);
  const protectedRanges: GrammarTextRange[] = [];
  for (const candidate of candidates) {
    const previous = protectedRanges[protectedRanges.length - 1];
    // Protect the full union of overlapping quotes and known source matches.
    if (previous && candidate.start <= previous.end) {
      previous.end = Math.max(previous.end, candidate.end);
    } else {
      protectedRanges.push({ ...candidate });
    }
  }
  return protectedRanges;
}

function buildGrammarTextProjector(
  analysis: HydratedGrammarAnalysisV4,
  convertSimplifiedContent: boolean
): GrammarTextProjector | null {
  if (!convertSimplifiedContent || !isSimplifiedChineseLearnerLanguage(analysis.extensions.learnerLanguage)) {
    return null;
  }

  const cachedProjector = grammarTextProjectorByAnalysis.get(analysis);
  if (cachedProjector) {
    return cachedProjector;
  }

  const knownSourceTexts = collectKnownGrammarSourceTexts(analysis);
  const projectedTexts = new Map<string, string>();
  const projector: GrammarTextProjector = (text: string): string => {
    if (!text) {
      return text;
    }

    const cachedText = projectedTexts.get(text);
    if (cachedText !== undefined) {
      return cachedText;
    }

    const protectedRanges = collectProtectedGrammarTextRanges(text, knownSourceTexts);
    const convertUnprotectedText = (value: string): string =>
      value && !hasKanaOrHangul(value) ? convertSimplifiedChinese(value) : value;

    let cursor = 0;
    let projected = '';
    for (const range of protectedRanges) {
      projected += convertUnprotectedText(text.slice(cursor, range.start));
      projected += text.slice(range.start, range.end);
      cursor = range.end;
    }
    projected += convertUnprotectedText(text.slice(cursor));
    if (text.length <= MAX_CACHED_GRAMMAR_PROJECTED_TEXT_LENGTH) {
      if (projectedTexts.size >= MAX_CACHED_GRAMMAR_PROJECTED_TEXT) {
        const oldest = projectedTexts.keys().next();
        if (!oldest.done) {
          projectedTexts.delete(oldest.value);
        }
      }
      projectedTexts.set(text, projected);
    }
    return projected;
  };
  grammarTextProjectorByAnalysis.set(analysis, projector);
  return projector;
}

function projectOptionalGrammarText(
  text: string | undefined,
  projector: GrammarTextProjector | null
): string | undefined {
  return projector && text !== undefined ? projector(text) : text;
}

function projectGrammarLabels(labels: GrammarLabel[], projector: GrammarTextProjector | null): GrammarLabel[] {
  if (!projector) {
    return labels;
  }
  return labels.map((label) => (label.display === undefined ? label : { ...label, display: projector(label.display) }));
}

function projectPhraseAlternatives(
  alternatives: string[] | undefined,
  projector: GrammarTextProjector | null
): string[] | undefined {
  if (!projector || alternatives === undefined) {
    return alternatives;
  }
  return alternatives.map((alternative) =>
    hasSimplifiedChineseMarkers(alternative) ? projector(alternative) : alternative
  );
}

function projectUncertaintyAlternative(
  alternative: string,
  kind: GrammarUncertaintyV4['kind'],
  projector: GrammarTextProjector | null
): string {
  if (!projector) {
    return alternative;
  }
  const isExplanationByKind = kind === 'ambiguity' || kind === 'translation';
  return isExplanationByKind || hasSimplifiedChineseMarkers(alternative) ? projector(alternative) : alternative;
}

/**
 * Known labels and explicit display strings are learner-facing. A bare
 * canonical `namespace:key` remains available as data, but is hidden in UI so
 * generator identifiers never leak into the paragraph reader as pills.
 */
export function presentGrammarLabel(label: GrammarLabel): GrammarLabelPresentation {
  const suppliedDisplay = label.display?.trim() ?? '';
  const canonical = `${label.namespace}:${label.key}`;
  const raw = suppliedDisplay || canonical;
  const key = `${label.namespace}:${label.key}`;
  const knownKey = GRAMMAR_LABEL_KEYS[key];
  if (knownKey) {
    return {
      raw,
      text: t(`grammar.labels.${knownKey}`),
      reason: 'known-mapping',
      visibleInUi: true
    };
  }
  if (suppliedDisplay) {
    return {
      raw,
      text: suppliedDisplay,
      reason: 'explicit-display',
      visibleInUi: true
    };
  }
  return {
    raw: canonical,
    text: canonical,
    reason: 'canonical-fallback',
    visibleInUi: false
  };
}

export function presentGrammarLabels(labels: readonly GrammarLabel[]): GrammarLabelPresentation[] {
  return labels.map(presentGrammarLabel);
}

export function visibleGrammarLabels(labels: readonly GrammarLabelPresentation[]): GrammarLabelPresentation[] {
  return labels.filter((label) => label.visibleInUi);
}

export function hasGrammarText(value: string | null | undefined): boolean {
  return (value?.trim().length ?? 0) > 0;
}

export function grammarPhraseKindLabel(kind: GrammarPhraseKind): string {
  const key = PHRASE_KIND_KEYS[kind];
  return key ? t(`grammar.phraseKind.${key}`) : kind;
}

export function grammarUncertaintyKindLabel(kind: GrammarUncertaintyV4['kind']): string {
  const key = UNCERTAINTY_KIND_KEYS[kind];
  return key ? t(`grammar.uncertaintyKind.${key}`) : kind;
}

export function presentGrammarRegister(register: string | null | undefined): string | null {
  const trimmed = register?.trim() ?? '';
  if (!trimmed) {
    return null;
  }
  const key = REGISTER_KEYS[trimmed.toLowerCase()];
  if (key) {
    return t(`grammar.register.${key}`);
  }
  return isLearnerFacingText(trimmed) ? trimmed : null;
}

export function grammarRoleText(role: string | null | undefined): string | null {
  const trimmed = role?.trim() ?? '';
  if (!trimmed) {
    return null;
  }
  const key = ROLE_KEYS[trimmed.toLowerCase()];
  if (key) {
    return t(`grammar.role.${key}`);
  }
  return isLearnerFacingText(trimmed) ? trimmed : null;
}

/**
 * 把短语 `surface` 与会话内的当前行映射成只读字符区间。
 *
 * Schema v4 补水后保证 `surface` 与每个 occurrence 的 source segments NFC 相等；
 * 因此本函数不做跨行 substring 推断，只返回可安全高亮的整段文本。
 */
export function buildSurfaceSegments(surface: string, active: boolean): GrammarSurfaceSegment[] {
  return surface.length > 0 ? [{ text: surface, active }] : [];
}

function occurrenceSourceOrder(
  occurrences: readonly HydratedGrammarPhraseOccurrence[],
  sourceOrderByLineId: ReadonlyMap<string, number>
): number {
  const orders = occurrences
    .flatMap((occurrence) => occurrence.sourceSegments)
    .map((segment) => sourceOrderByLineId.get(segment.lineId))
    .filter((order): order is number => order !== undefined);
  return orders.length > 0 ? Math.min(...orders) : Number.MAX_SAFE_INTEGER;
}

function analysisKey(timeMs: number, text: string): string {
  return `${timeMs}\0${text}`;
}

function buildAnalysisCandidatesByKey(
  analysis: HydratedGrammarAnalysisV4
): Map<string, HydratedGrammarAnalysisV4['lines']> {
  const candidatesByKey = new Map<string, HydratedGrammarAnalysisV4['lines']>();
  for (const line of analysis.lines) {
    const key = analysisKey(line.timeMs, line.text);
    const candidates = candidatesByKey.get(key) ?? [];
    candidates.push(line);
    candidatesByKey.set(key, candidates);
  }
  return candidatesByKey;
}

function buildDisplayIndicesByKey(displayLines: readonly DisplayLyricLine[]): Map<string, number[]> {
  const indicesByKey = new Map<string, number[]>();
  displayLines.forEach((line, index) => {
    const timeMs = Math.max(0, Math.round(line.time * 1000));
    const key = analysisKey(timeMs, line.rawText);
    const indices = indicesByKey.get(key) ?? [];
    indices.push(index);
    indicesByKey.set(key, indices);
  });
  return indicesByKey;
}

/**
 * Display-line identity is intentionally stricter than the Sidecar validator:
 * both `(rounded timeMs, rawText)` candidate sets must contain exactly one row.
 * Ambiguous rows stay readable but never borrow another row's display facts.
 */
function buildDisplayLineMatchByGrammarLineId(
  analysis: HydratedGrammarAnalysisV4,
  displayLines: readonly DisplayLyricLine[]
): Map<string, { displayLineIndex: number; time: number }> {
  const analysisCandidatesByKey = buildAnalysisCandidatesByKey(analysis);
  const displayIndicesByKey = buildDisplayIndicesByKey(displayLines);
  const matchByLineId = new Map<string, { displayLineIndex: number; time: number }>();

  for (const line of analysis.lines) {
    const key = analysisKey(line.timeMs, line.text);
    const analysisCandidates = analysisCandidatesByKey.get(key) ?? [];
    const displayIndices = displayIndicesByKey.get(key) ?? [];
    if (analysisCandidates.length !== 1 || displayIndices.length !== 1) {
      continue;
    }
    const displayLineIndex = displayIndices[0];
    matchByLineId.set(line.lineId, {
      displayLineIndex,
      time: displayLines[displayLineIndex].time
    });
  }

  return matchByLineId;
}

function presentGrammarLine(
  line: HydratedGrammarAnalysisV4['lines'][number],
  match: { displayLineIndex: number; time: number } | undefined
): GrammarLinePresentation {
  return {
    lineId: line.lineId,
    sourceOrder: line.sourceOrder,
    time: match?.time ?? line.timeMs / 1000,
    text: line.text,
    displayLineIndex: match?.displayLineIndex ?? null
  };
}

/**
 * 把播放侧展示行映射到 sidecar 的稳定 lineId。
 *
 * sidecar 的行身份是 `lineId + timeMs + text`。因此只在同一 `timeMs` 内按展示行的
 * 原文精确匹配：恰好一条才采用；零条或多条一律视为无法可靠定位（跳过 / null），
 * 不按 sourceOrder、数组下标或“同时间戳第一条”猜。映射输入必须来自 main 已校验的
 * analysis，renderer 不重算 hash、不重解析 LRC。
 */
export function mapDisplayLinesToGrammarLines(
  analysis: HydratedGrammarAnalysisV4,
  displayLines: readonly DisplayLyricLine[]
): GrammarLinePresentation[] {
  const linesByTimeAndText = buildAnalysisCandidatesByKey(analysis);
  const matchByLineId = buildDisplayLineMatchByGrammarLineId(analysis, displayLines);

  const result: GrammarLinePresentation[] = [];
  const seen = new Set<string>();
  for (const displayLine of displayLines) {
    const timeMs = Math.max(0, Math.round(displayLine.time * 1000));
    const candidates = linesByTimeAndText.get(analysisKey(timeMs, displayLine.rawText)) ?? [];
    if (candidates.length !== 1 || seen.has(candidates[0].lineId)) {
      continue;
    }
    const [line] = candidates;
    const match = matchByLineId.get(line.lineId);
    if (!match) {
      continue;
    }
    seen.add(line.lineId);
    result.push(presentGrammarLine(line, match));
  }
  return result;
}

/**
 * 当前歌词行 -> 当前播放句所属的稳定 lineId。
 *
 * `activeLyricIndex` 是歌词展示行的下标（已有播放时钟派生）。这里只接受
 * `timeMs + 正文` 唯一命中的 sidecar 行；零条或多条都是 null，不做任何兜底猜测。
 */
export function resolveActiveGrammarLineId(
  analysis: HydratedGrammarAnalysisV4,
  displayLines: readonly DisplayLyricLine[],
  activeLyricIndex: number
): string | null {
  if (activeLyricIndex < 0 || activeLyricIndex >= displayLines.length) {
    return null;
  }
  const displayLine = displayLines[activeLyricIndex];
  const timeMs = Math.max(0, Math.round(displayLine.time * 1000));
  const candidates = analysis.lines.filter((line) => line.timeMs === timeMs && line.text === displayLine.rawText);
  return candidates.length === 1 ? candidates[0].lineId : null;
}

export function resolveActiveGrammarLineIds(
  analysis: HydratedGrammarAnalysisV4,
  displayLines: readonly DisplayLyricLine[],
  activeLyricIndex: number
): string[] {
  const lineId = resolveActiveGrammarLineId(analysis, displayLines, activeLyricIndex);
  return lineId ? [lineId] : [];
}

function effectiveMeaningUnitTextById(analysis: HydratedGrammarAnalysisV4): Map<string, string> {
  const result = new Map<string, string>();
  for (const unit of analysis.meaningUnits) {
    for (const occurrence of unit.occurrences) {
      result.set(occurrence.occurrenceId, occurrence.semanticOverride?.text ?? unit.text);
    }
  }
  return result;
}

function effectiveBlockMeaning(
  block: HydratedGrammarBlockV4,
  textByOccurrenceId: ReadonlyMap<string, string>,
  projector: GrammarTextProjector | null
): string {
  const meaning = block.meaning.parts
    .map((part) => `${part.textBefore ?? ''}${textByOccurrenceId.get(part.meaningUnitOccurrenceId) ?? ''}`)
    .join('');
  return projector ? projector(meaning) : meaning;
}

function pickPhraseOccurrence(
  occurrences: readonly HydratedGrammarPhraseOccurrence[],
  activeLineIds: ReadonlySet<string>
): HydratedGrammarPhraseOccurrence {
  return (
    occurrences.find((occurrence) => occurrence.sourceSegments.some((segment) => activeLineIds.has(segment.lineId))) ??
    occurrences[0]
  );
}

function phraseOccurrenceData(
  phrase: HydratedGrammarPhraseV4,
  occurrence: HydratedGrammarPhraseOccurrence,
  projector: GrammarTextProjector | null
): GrammarPhrasePresentationData {
  const override = occurrence.semanticOverride;
  return {
    phraseId: phrase.phraseId,
    kind: phrase.kind,
    surface: phrase.surface,
    role: override?.role ?? phrase.role,
    labels: projectGrammarLabels(override?.labels ?? phrase.labels, projector),
    explanation: projector
      ? projector(override?.explanation ?? phrase.explanation)
      : (override?.explanation ?? phrase.explanation),
    gloss: projectOptionalGrammarText(override?.gloss ?? phrase.gloss, projector),
    confidence: phrase.confidence,
    alternatives: projectPhraseAlternatives(override?.alternatives ?? phrase.alternatives, projector),
    notes: projectOptionalGrammarText(override?.notes ?? phrase.notes, projector),
    occurrenceId: occurrence.occurrenceId,
    sourceSegments: occurrence.sourceSegments
  };
}

function scopeAppliesToBlock(
  scope: GrammarNoteV4['scope'],
  blockId: string,
  phraseById: ReadonlyMap<string, HydratedGrammarPhraseV4>
): boolean {
  if (!scope.blockIds.includes(blockId)) {
    return false;
  }
  if (scope.occurrenceIds === undefined) {
    return true;
  }
  const phrase = scope.phraseId === undefined ? undefined : phraseById.get(scope.phraseId);
  return Boolean(
    phrase?.occurrences.some(
      (occurrence) => occurrence.blockId === blockId && scope.occurrenceIds?.includes(occurrence.occurrenceId)
    )
  );
}

/**
 * Aggregate the declared repetition groups once per block. Multiple groups may
 * overlap, so line IDs and other blocks are deduplicated before presentation.
 * No text matching, span derivation, or schema validation happens here.
 */
function buildRepetitionSummaryByBlockId(
  analysis: Pick<HydratedGrammarAnalysisV4, 'repetitionGroups'>,
  sourceOrderByLineId: ReadonlyMap<string, number>,
  blockOrderByBlockId: ReadonlyMap<string, number>
): Map<string, GrammarBlockRepetitionSummary> {
  const lineIdsByBlockId = new Map<string, Set<string>>();
  const otherBlockIdsByBlockId = new Map<string, Set<string>>();

  for (const group of analysis.repetitionGroups) {
    const groupBlockIds = group.occurrences.map((occurrence) => occurrence.blockId);
    for (const occurrence of group.occurrences) {
      const lineIds = lineIdsByBlockId.get(occurrence.blockId) ?? new Set<string>();
      for (const segment of occurrence.sourceSegments) {
        lineIds.add(segment.lineId);
      }
      lineIdsByBlockId.set(occurrence.blockId, lineIds);

      const otherBlockIds = otherBlockIdsByBlockId.get(occurrence.blockId) ?? new Set<string>();
      for (const blockId of groupBlockIds) {
        if (blockId !== occurrence.blockId) {
          otherBlockIds.add(blockId);
        }
      }
      otherBlockIdsByBlockId.set(occurrence.blockId, otherBlockIds);
    }
  }

  const summaryByBlockId = new Map<string, GrammarBlockRepetitionSummary>();
  const participatingBlockIds = new Set([...lineIdsByBlockId.keys(), ...otherBlockIdsByBlockId.keys()]);
  for (const blockId of participatingBlockIds) {
    const sharedLineIds = [...(lineIdsByBlockId.get(blockId) ?? [])].sort(
      (left, right) =>
        (sourceOrderByLineId.get(left) ?? Number.MAX_SAFE_INTEGER) -
          (sourceOrderByLineId.get(right) ?? Number.MAX_SAFE_INTEGER) || left.localeCompare(right)
    );
    const otherBlockIds = [...(otherBlockIdsByBlockId.get(blockId) ?? [])].sort(
      (left, right) =>
        (blockOrderByBlockId.get(left) ?? Number.MAX_SAFE_INTEGER) -
          (blockOrderByBlockId.get(right) ?? Number.MAX_SAFE_INTEGER) || left.localeCompare(right)
    );
    summaryByBlockId.set(blockId, { sharedLineIds, otherBlockIds });
  }

  return summaryByBlockId;
}

/**
 * 生成纯展示投影。顺序规则固定为：
 * - blocks：按块首行 sourceOrder，然后文档顺序（不按 timeMs 重排）；
 * - phrases：块内 occurrence 的首个 source segment 行 sourceOrder，然后文档顺序。
 *
 * 一条播放行可以同时命中多个 block / phrase，全部保留（不"选一个"）。
 */
export function buildGrammarPanelPresentation(
  analysis: HydratedGrammarAnalysisV4,
  displayLines: readonly DisplayLyricLine[],
  activeLyricIndex: number,
  convertSimplifiedContent = false
): GrammarPanelPresentation {
  const grammarTextProjector = buildGrammarTextProjector(analysis, convertSimplifiedContent);
  const sourceOrderByLineId = new Map(analysis.lines.map((line) => [line.lineId, line.sourceOrder]));
  const analysisLineById = new Map(analysis.lines.map((line) => [line.lineId, line]));
  const blockOrderByBlockId = new Map(analysis.blocks.map((block, index) => [block.blockId, index]));
  const repetitionByBlockId = buildRepetitionSummaryByBlockId(analysis, sourceOrderByLineId, blockOrderByBlockId);
  const activeLineIds = new Set(resolveActiveGrammarLineIds(analysis, displayLines, activeLyricIndex));
  const phraseById = new Map(analysis.phrases.map((phrase) => [phrase.phraseId, phrase]));
  const meaningTextByOccurrenceId = effectiveMeaningUnitTextById(analysis);

  const phraseDocumentOrder = new Map(analysis.phrases.map((phrase, index) => [phrase.phraseId, index]));

  const phraseSurface = new Map(analysis.phrases.map((phrase) => [phrase.phraseId, phrase.surface]));
  const relations: GrammarRelationPresentation[] = analysis.relations.map((rawRelation) => {
    const relation = grammarTextProjector
      ? {
          ...rawRelation,
          labels: projectGrammarLabels(rawRelation.labels, grammarTextProjector),
          explanation: projectOptionalGrammarText(rawRelation.explanation, grammarTextProjector)
        }
      : rawRelation;
    return {
      relation,
      labels: presentGrammarLabels(relation.labels),
      fromSurface: phraseSurface.get(relation.fromPhraseId) ?? relation.fromPhraseId,
      toSurface: phraseSurface.get(relation.toPhraseId) ?? relation.toPhraseId,
      active: analysis.phrases
        .filter((phrase) => phrase.phraseId === relation.fromPhraseId || phrase.phraseId === relation.toPhraseId)
        .some((phrase) =>
          phrase.occurrences.some((occurrence) =>
            occurrence.sourceSegments.some((segment) => activeLineIds.has(segment.lineId))
          )
        )
    };
  });

  const blockFirstSourceOrder = (block: HydratedGrammarBlockV4): number => {
    let minOrder = Number.MAX_SAFE_INTEGER;
    for (const lineId of block.lineIds) {
      const order = sourceOrderByLineId.get(lineId);
      if (order !== undefined && order < minOrder) {
        minOrder = order;
      }
    }
    return minOrder;
  };

  const blocks = [...analysis.blocks]
    .map((block, index) => ({ block, documentOrder: index, firstOrder: blockFirstSourceOrder(block) }))
    .sort((left, right) => left.firstOrder - right.firstOrder || left.documentOrder - right.documentOrder)
    .map(({ block }) => {
      const phrases = analysis.phrases
        .map((phrase) => {
          const occurrences = phrase.occurrences.filter((occurrence) => occurrence.blockId === block.blockId);
          return {
            phrase,
            occurrences,
            sourceOrder: occurrenceSourceOrder(occurrences, sourceOrderByLineId)
          };
        })
        .filter((entry) => entry.occurrences.length > 0)
        .sort(
          (left, right) =>
            left.sourceOrder - right.sourceOrder ||
            (phraseDocumentOrder.get(left.phrase.phraseId) ?? Number.MAX_SAFE_INTEGER) -
              (phraseDocumentOrder.get(right.phrase.phraseId) ?? Number.MAX_SAFE_INTEGER)
        )
        .map(({ phrase, occurrences }) => {
          const occurrence = pickPhraseOccurrence(occurrences, activeLineIds);
          const phraseData = phraseOccurrenceData(phrase, occurrence, grammarTextProjector);
          const active = phraseData.sourceSegments.some((segment) => activeLineIds.has(segment.lineId));
          return {
            phrase: phraseData,
            labels: presentGrammarLabels(phraseData.labels),
            surfaceSegments: buildSurfaceSegments(phraseData.surface, active),
            sourceLines: phraseData.sourceSegments.map((segment) => {
              const line = analysisLineById.get(segment.lineId);
              return {
                lineId: segment.lineId,
                sourceOrder: line?.sourceOrder ?? Number.MAX_SAFE_INTEGER,
                time: (line?.timeMs ?? 0) / 1000,
                text: line?.text ?? '',
                segmentText: segment.text,
                active: activeLineIds.has(segment.lineId)
              };
            }),
            active
          };
        });

      const blockPhraseIds = new Set(phrases.map((phrase) => phrase.phrase.phraseId));
      const blockRelations = relations.filter(
        (relation) =>
          blockPhraseIds.has(relation.relation.fromPhraseId) || blockPhraseIds.has(relation.relation.toPhraseId)
      );

      const sourceLines = block.lineIds
        .map((lineId, lineIndex) => {
          const line = analysisLineById.get(lineId);
          return {
            lineId,
            sourceOrder: line?.sourceOrder ?? Number.MAX_SAFE_INTEGER,
            time: (line?.timeMs ?? 0) / 1000,
            text: line?.text ?? '',
            segmentText: line?.text ?? '',
            active: activeLineIds.has(lineId),
            lineIndex
          };
        })
        .sort((left, right) => left.sourceOrder - right.sourceOrder || left.lineIndex - right.lineIndex)
        .map((lineRecord) => ({
          lineId: lineRecord.lineId,
          sourceOrder: lineRecord.sourceOrder,
          time: lineRecord.time,
          text: lineRecord.text,
          segmentText: lineRecord.segmentText,
          active: lineRecord.active
        }));

      const blockPresentation: GrammarBlockPresentationData = {
        ...block,
        labels: projectGrammarLabels(block.labels, grammarTextProjector),
        notes: projectOptionalGrammarText(block.notes, grammarTextProjector),
        meaning: effectiveBlockMeaning(block, meaningTextByOccurrenceId, grammarTextProjector)
      };
      const blockNotes = analysis.grammarNotes
        .filter((note) => scopeAppliesToBlock(note.scope, block.blockId, phraseById))
        .map((note) =>
          grammarTextProjector
            ? {
                ...note,
                explanation: grammarTextProjector(note.explanation),
                labels: projectGrammarLabels(note.labels, grammarTextProjector)
              }
            : note
        );
      const blockUncertainties = analysis.uncertainties
        .filter((uncertainty) => scopeAppliesToBlock(uncertainty.scope, block.blockId, phraseById))
        .map((uncertainty) =>
          grammarTextProjector
            ? {
                ...uncertainty,
                message: grammarTextProjector(uncertainty.message),
                alternatives: uncertainty.alternatives.map((alternative) =>
                  projectUncertaintyAlternative(alternative, uncertainty.kind, grammarTextProjector)
                )
              }
            : uncertainty
        );

      return {
        block: blockPresentation,
        labels: presentGrammarLabels(blockPresentation.labels),
        sourceLines,
        phrases,
        notes: blockNotes,
        uncertainties: blockUncertainties,
        relations: blockRelations,
        repetition: repetitionByBlockId.get(block.blockId) ?? { sharedLineIds: [], otherBlockIds: [] },
        active: block.lineIds.some((lineId) => activeLineIds.has(lineId))
      };
    });

  const activePhraseIds = [
    ...new Set(
      blocks
        .flatMap((block) => block.phrases)
        .filter((phrase) => phrase.active)
        .map((phrase) => phrase.phrase.phraseId)
    )
  ];

  return {
    activeBlockIds: blocks.filter((block) => block.active).map((block) => block.block.blockId),
    activePhraseIds,
    activeLineIds: [...activeLineIds],
    blocks
  };
}

/**
 * A block overlaps when any of its source lines also belongs to a different block.
 */
export function findOverlappingGrammarBlockIds(
  blocks: readonly Pick<GrammarBlockPresentationData, 'blockId' | 'lineIds'>[]
): Set<string> {
  const ownersByLineId = new Map<string, Set<string>>();
  for (const block of blocks) {
    for (const lineId of new Set(block.lineIds)) {
      const owners = ownersByLineId.get(lineId) ?? new Set<string>();
      owners.add(block.blockId);
      ownersByLineId.set(lineId, owners);
    }
  }

  const overlapping = new Set<string>();
  for (const owners of ownersByLineId.values()) {
    if (owners.size > 1) {
      for (const blockId of owners) {
        overlapping.add(blockId);
      }
    }
  }
  return overlapping;
}

/**
 * One block-level cue. Two blocks produce the other paragraph's ordinal; three
 * or more collapse to the unique other-block count so overlapping groups stay
 * readable.
 */
export function grammarSharedSpanCue(lineCount: number, otherOrdinals: readonly number[]): string | null {
  const uniqueOrdinals = [...new Set(otherOrdinals)];
  if (lineCount <= 0 || uniqueOrdinals.length === 0) {
    return null;
  }
  return uniqueOrdinals.length === 1
    ? t('grammar.sharedSpan.single', { ordinal: uniqueOrdinals[0], count: lineCount })
    : t('grammar.sharedSpan.multiple', { blockCount: uniqueOrdinals.length, count: lineCount });
}

/**
 * Assign 1-based ordinals, overlap flags, and shared-span cues once over the
 * complete ordered block list, so playback state cannot renumber a paragraph.
 */
export function buildGrammarBlockSections(
  blocks: readonly GrammarBlockPresentation[]
): GrammarBlockSectionPresentation[] {
  const ordered = blocks
    .map((block, documentOrder) => ({ block, documentOrder }))
    .sort(
      (left, right) =>
        left.block.block.startTimeMs - right.block.block.startTimeMs || left.documentOrder - right.documentOrder
    )
    .map((entry) => entry.block);

  const overlappingIds = findOverlappingGrammarBlockIds(ordered.map((block) => block.block));
  const ordinalByBlockId = new Map(ordered.map((block, index) => [block.block.blockId, index + 1]));
  return ordered.map((block, index) => {
    const lineCount = block.repetition.sharedLineIds.length;
    const otherOrdinals = [
      ...new Set(
        block.repetition.otherBlockIds
          .map((blockId) => ordinalByBlockId.get(blockId))
          .filter((ordinal): ordinal is number => ordinal !== undefined)
      )
    ].sort((left, right) => left - right);
    return {
      block,
      ordinal: index + 1,
      overlaps: overlappingIds.has(block.block.blockId),
      sharedSpan: {
        lineCount,
        otherOrdinals,
        cue: grammarSharedSpanCue(lineCount, otherOrdinals)
      }
    };
  });
}

/**
 * Detail auto-follow target. Keep the user's selected block when it is still
 * active (required for overlapping blocks); otherwise take the first active
 * block in ordered section order.
 */
export function resolvePlaybackFollowedBlockId(
  activeBlockIds: readonly string[],
  selectedBlockId: string | null,
  sectionBlockIds: readonly string[]
): string | null {
  const active = new Set(activeBlockIds);
  if (selectedBlockId && active.has(selectedBlockId)) {
    return selectedBlockId;
  }
  return sectionBlockIds.find((blockId) => active.has(blockId)) ?? null;
}

/**
 * Compact overview facts stay derived from the same block projection rendered
 * by the detail page. The preview is deliberately limited to the first real
 * source line; it is never a generated summary or a per-line translation.
 */
export function grammarBlockOverviewFacts(block: GrammarBlockPresentation): GrammarBlockOverviewFacts {
  const previewText =
    block.sourceLines.find((line) => line.text.trim().length > 0)?.text.trim() ?? t('grammar.overview.noSourceText');
  return {
    previewText,
    sourceLineCount: block.sourceLines.length,
    grammarPointCount: block.phrases.length
  };
}

/**
 * Preview range. `startTimeMs` 必须有限且非负，`endTimeMs` 必须有限；最终仍要求严格正区间。
 *
 * 为什么不能直接用 `endTimeMs` 当试听终点：sidecar 的约定是把块的 `endTimeMs` 设为**块内
 * 最后一行的开始时间**（make-skills `lyrics-grammar-sidecar` 的 draft-contract 示例与
 * selftest 同此口径）。直接沿用会在末行刚开始处就切掉声音，单行块还会因
 * `startTimeMs === endTimeMs` 被判成无效区间。所以有上下文时按同一份歌词结束口径
 * （`getDisplayLineEndTime`：自带 end > 下一行 − 0.2s > 兜底 5s）推出可听句尾，
 * 只有当它比 `endTimeMs` 更晚时才放宽终点 —— 显式写了更长终点的块保持原样。
 */
export function getGrammarBlockPreviewRange(
  block: Pick<HydratedGrammarBlockV4, 'startTimeMs' | 'endTimeMs'>,
  context?: GrammarBlockPreviewContext
): GrammarBlockPreviewRange | null {
  const { startTimeMs, endTimeMs } = block;
  if (!Number.isFinite(startTimeMs) || !Number.isFinite(endTimeMs) || startTimeMs < 0 || endTimeMs < startTimeMs) {
    return null;
  }
  const startSec = startTimeMs / 1000;
  let endSec = endTimeMs / 1000;

  let lastLine: Pick<GrammarSourceLinePresentation, 'sourceOrder' | 'time'> | null = null;
  for (const line of context?.sourceLines ?? []) {
    if (!lastLine || line.sourceOrder > lastLine.sourceOrder) {
      lastLine = line;
    }
  }
  if (lastLine) {
    const displayLines = context?.displayLines ?? [];
    const displayIndex = findDisplayLineIndex(displayLines, lastLine.time);
    const lineEndSec = displayIndex >= 0 ? getDisplayLineEndTime(displayLines, displayIndex) : null;
    const audibleEndSec = lineEndSec ?? lastLine.time + FALLBACK_LINE_DURATION_SEC;
    if (audibleEndSec > endSec) {
      endSec = audibleEndSec;
    }
  }

  return endSec > startSec ? { startSec, endSec } : null;
}

/**
 * 单条原文行的试听区间：只播放点击的那一句。
 *
 * 复用全仓唯一的单句结束口径 {@link getDisplayLineEndTime}（自带 end > 下一行 − 0.2s > 兜底 5s），
 * 若极少数相邻两行间隔不超过 0.2s，则退回到下一行起始时间以保持该句可播。
 * 同时沿用 {@link getGrammarBlockPreviewRange} 的块合法性守卫（反向 / 无效区间禁用）。
 */
export function getGrammarLinePreviewRange(
  block: Pick<HydratedGrammarBlockV4, 'startTimeMs' | 'endTimeMs'>,
  sourceLines: readonly Pick<GrammarSourceLinePresentation, 'lineId' | 'time' | 'sourceOrder'>[],
  lineId: string,
  displayLines: readonly DisplayLyricLine[]
): GrammarBlockPreviewRange | null {
  const blockRange = getGrammarBlockPreviewRange(block, { sourceLines, displayLines });
  const line = sourceLines.find((candidate) => candidate.lineId === lineId);
  if (!blockRange || !line || !Number.isFinite(line.time) || line.time < 0) {
    return null;
  }

  const displayIndex = findDisplayLineIndex(displayLines, line.time);
  let endSec: number;
  if (displayIndex >= 0) {
    const lineEndSec = getDisplayLineEndTime(displayLines, displayIndex);
    if (lineEndSec !== null && lineEndSec > line.time) {
      endSec = lineEndSec;
    } else if (lineEndSec === null) {
      endSec = line.time + FALLBACK_LINE_DURATION_SEC;
    } else if (
      displayLines[displayIndex].endTime === null &&
      displayLines[displayIndex + 1] &&
      displayLines[displayIndex + 1].time > line.time
    ) {
      endSec = displayLines[displayIndex + 1].time;
    } else {
      return null;
    }
  } else {
    endSec = line.time + FALLBACK_LINE_DURATION_SEC;
  }

  return endSec > line.time ? { startSec: line.time, endSec } : null;
}

/**
 * 从当前本地音频的 ready 段落解析构建进度条分段坐标列表（按段序升序）。
 */
export function buildProgressSegmentMarkers(
  result: GrammarSidecarResult | null,
  displayLines: readonly DisplayLyricLine[]
): ProgressSegmentMarker[] {
  if (result?.status !== 'ready') {
    return [];
  }
  const presentation = buildGrammarPanelPresentation(result.analysis, displayLines, -1);
  const sections = buildGrammarBlockSections(presentation.blocks);
  const markers: ProgressSegmentMarker[] = [];

  for (const section of sections) {
    const startSec = section.block.block.startTimeMs / 1000;
    if (!Number.isFinite(startSec) || startSec < 0) {
      continue;
    }
    const previewRange = getGrammarBlockPreviewRange(section.block.block, {
      sourceLines: section.block.sourceLines,
      displayLines
    });
    const rawEndSec = section.block.block.endTimeMs / 1000;
    const endSec =
      previewRange?.endSec ??
      (Number.isFinite(rawEndSec) && rawEndSec > startSec ? rawEndSec : startSec + FALLBACK_LINE_DURATION_SEC);
    markers.push({
      blockId: section.block.block.blockId,
      ordinal: section.ordinal,
      startSec,
      endSec
    });
  }

  return markers;
}

/**
 * 过滤并去重可绘制在进度条上的分段分点：仅保留 `0 < startSec < duration`，
 * 相同起点的重叠段按毫秒去重保留最靠前的一段。
 */
export function resolveVisibleProgressMarkers(
  markers: readonly ProgressSegmentMarker[],
  duration: number
): VisibleProgressSegmentMarker[] {
  if (!Number.isFinite(duration) || duration <= 0) {
    return [];
  }
  const seenStartMs = new Set<number>();
  const visible: VisibleProgressSegmentMarker[] = [];

  for (const marker of markers) {
    if (!Number.isFinite(marker.startSec) || marker.startSec <= 0 || marker.startSec >= duration) {
      continue;
    }
    const startMs = Math.round(marker.startSec * 1000);
    if (seenStartMs.has(startMs)) {
      continue;
    }
    seenStartMs.add(startMs);
    visible.push({
      ...marker,
      percent: (marker.startSec / duration) * 100
    });
  }

  return visible;
}

/**
 * 查询某个播放时间点命中的段落；重叠段取文档/段序最靠前的一段，未覆盖区间返回 null。
 */
export function findProgressSegmentAtTime(
  markers: readonly ProgressSegmentMarker[],
  timeSec: number
): ProgressSegmentMarker | null {
  if (!Number.isFinite(timeSec) || markers.length === 0) {
    return null;
  }
  return markers.find((marker) => timeSec >= marker.startSec && timeSec < marker.endSec) ?? null;
}

/**
 * 查找指针水平位置 `radiusPx` 命中半径内最近的分段分点（默认 6px）。
 */
export function findNearestProgressMarkerWithinPx(
  markers: readonly VisibleProgressSegmentMarker[],
  pointerLeftPx: number,
  trackWidthPx: number,
  radiusPx = 6
): VisibleProgressSegmentMarker | null {
  if (
    !Number.isFinite(pointerLeftPx) ||
    !Number.isFinite(trackWidthPx) ||
    trackWidthPx <= 0 ||
    !Number.isFinite(radiusPx) ||
    radiusPx < 0
  ) {
    return null;
  }
  let nearest: VisibleProgressSegmentMarker | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const marker of markers) {
    const markerLeftPx = (marker.percent / 100) * trackWidthPx;
    const distance = Math.abs(pointerLeftPx - markerLeftPx);
    if (distance <= radiusPx && distance < nearestDistance) {
      nearest = marker;
      nearestDistance = distance;
    }
  }
  return nearest;
}

export function hasGrammarBlockDetails(block: GrammarBlockPresentation): boolean {
  return (
    visibleGrammarLabels(block.labels).length > 0 ||
    presentGrammarRegister(block.block.register) !== null ||
    hasGrammarText(block.block.notes) ||
    block.phrases.length > 0 ||
    block.notes.length > 0 ||
    block.uncertainties.length > 0 ||
    block.relations.length > 0
  );
}

export function grammarStatusMessage(status: 'missing' | 'unsupported' | 'invalid' | 'unmatched'): {
  title: string;
  description: string;
  tone: 'quiet' | 'warning';
} {
  switch (status) {
    case 'missing':
      return {
        title: t('grammar.status.missing.title'),
        description: t('grammar.status.missing.description'),
        tone: 'quiet'
      };
    case 'unsupported':
      return {
        title: t('grammar.status.unsupported.title'),
        description: t('grammar.status.unsupported.description'),
        tone: 'quiet'
      };
    case 'invalid':
      return {
        title: t('grammar.status.invalid.title'),
        description: t('grammar.status.invalid.description'),
        tone: 'warning'
      };
    case 'unmatched':
      return {
        title: t('grammar.status.unmatched.title'),
        description: t('grammar.status.unmatched.description'),
        tone: 'warning'
      };
  }
}

/**
 * 解析段落详情当前高亮句 ID（试听待起播 > 试听/钉住时间 > 播放当前句）。
 */
export function resolveGrammarDetailCurrentLineId(options: {
  block: GrammarBlockPresentation;
  playbackCueSuppressed: boolean;
  isPreviewing: boolean;
  isPreviewPending: boolean;
  pendingLineId: string | null;
  shadowPlaybackTime: number | null;
  pinnedPreviewLineTime: number | null;
}): string | null {
  const showPlaybackCue =
    options.block.active && !options.playbackCueSuppressed && !options.isPreviewing && !options.isPreviewPending;
  const sourceLinesByTime = options.block.sourceLines
    .map((line, index) => ({ line, index }))
    .sort((left, right) => left.line.time - right.line.time || left.index - right.index)
    .map((entry) => entry.line);

  if (options.isPreviewPending) {
    const pendingLineId = options.pendingLineId;
    if (pendingLineId && sourceLinesByTime.some((line) => line.lineId === pendingLineId)) {
      return pendingLineId;
    }
    return sourceLinesByTime[0]?.lineId ?? null;
  }

  const previewTime = options.isPreviewing ? options.shadowPlaybackTime : options.pinnedPreviewLineTime;
  if (previewTime !== null) {
    const index = findLineIndexAtOrBefore(sourceLinesByTime, previewTime);
    return index >= 0 ? sourceLinesByTime[index].lineId : null;
  }

  if (!showPlaybackCue) {
    return null;
  }
  return options.block.sourceLines.find((line) => line.active)?.lineId ?? null;
}
