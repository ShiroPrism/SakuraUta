import type {
  GrammarAnalysisV1,
  GrammarBlockV1,
  GrammarLabel,
  GrammarNoteV1,
  GrammarPhraseKind,
  GrammarPhraseV1,
  GrammarRelationV1,
  GrammarUncertaintyV1,
  GrammarSidecarResult
} from '@okashi/core';
import type { DisplayLyricLine } from '../types/lyrics.js';

export interface GrammarLinePresentation {
  lineId: string;
  sourceOrder: number;
  time: number;
  text: string;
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

export interface GrammarLabelPresentation {
  raw: string;
  text: string;
}

export interface GrammarPhrasePresentation {
  phrase: GrammarPhraseV1;
  labels: GrammarLabelPresentation[];
  surfaceSegments: GrammarSurfaceSegment[];
  sourceLines: GrammarSourceLinePresentation[];
  active: boolean;
  dataTestId: string;
}

export interface GrammarBlockPresentation {
  block: GrammarBlockV1;
  labels: GrammarLabelPresentation[];
  sourceLines: GrammarSourceLinePresentation[];
  phrases: GrammarPhrasePresentation[];
  notes: GrammarNoteV1[];
  uncertainties: GrammarUncertaintyV1[];
  active: boolean;
}

export interface GrammarRelationPresentation {
  relation: GrammarRelationV1;
  labels: GrammarLabelPresentation[];
  fromSurface: string;
  toSurface: string;
  active: boolean;
}

export interface GrammarPanelPresentation {
  activeBlockIds: string[];
  activePhraseIds: string[];
  activeLineIds: string[];
  lines: GrammarLinePresentation[];
  blocks: GrammarBlockPresentation[];
  relations: GrammarRelationPresentation[];
  uncertainties: GrammarUncertaintyV1[];
}

export type GrammarPanelState =
  'idle' | 'loading' | 'error' | 'ready' | 'missing' | 'unsupported' | 'invalid' | 'stale';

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
 * - `invalid` / `stale`：入口可见，进入后给出非阻断诊断（用户需要知道为什么不可用）；
 * - `ready`：入口可见。
 *
 * 如果用户已停在语法页而文件被删除/变为不支持，状态监听退回滚动歌词。
 */
export function isGrammarPanelEntryVisible(result: GrammarSidecarResult | null): boolean {
  return result?.status === 'ready' || result?.status === 'invalid' || result?.status === 'stale';
}

/**
 * 停在「语法学习」页签时是否应退回「滚动歌词」。
 *
 * 判据是**用户能否继续留在这个面**，而不是「现在有没有结果」：
 * - 加载中 / 请求出错：保留页签，让面板自己显示加载或错误（短暂无结果不等于功能消失）；
 * - `result === null` 且不在加载/错误态：初始化或关闭态，可回退；
 * - `missing` / `unsupported`：明确没有入口，回退；
 * - `ready` / `invalid` / `stale`：保留（后两者要展示非阻断诊断）。
 *
 * ⚠️ 别退回「`result` 为空就回退」：曲库事件重取期间 result 必然短暂为空，
 * 那正是实机上语法页签被顶回滚动歌词的机制。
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

const PHRASE_KIND_LABELS: Record<GrammarPhraseKind, string> = {
  token: '词',
  phrase: '短语',
  clause: '从句',
  sentence: '句子',
  discourse: '篇章'
};

const UNCERTAINTY_KIND_LABELS: Record<GrammarUncertaintyV1['kind'], string> = {
  ambiguity: '歧义',
  translation: '释义',
  syntax: '句法',
  register: '语体',
  cultural: '文化',
  other: '其他'
};

/**
 * 只把生成器共同约定的少量标签译成中文。未知标签原样降级为
 * `namespace:key`（有 display 则优先 display），绝不按标签查找实现或抛错。
 */
export function presentGrammarLabel(label: GrammarLabel): GrammarLabelPresentation {
  const suppliedDisplay = label.display?.trim() ?? '';
  const canonical = `${label.namespace}:${label.key}`;
  const raw = suppliedDisplay || canonical;
  const key = `${label.namespace}:${label.key}`;
  const common: Record<string, string> = {
    'grammar:particle': '助词',
    'grammar:conjugation': '活用',
    'grammar:tense': '时态',
    'grammar:aspect': '体',
    'grammar:politeness': '敬语',
    'syntax:subject': '主语',
    'syntax:object': '宾语',
    'syntax:modifier': '修饰',
    'discourse:contrast': '转折',
    'discourse:cause': '原因',
    'discourse:memory': '回忆',
    'register:casual': '口语',
    'register:formal': '正式'
  };
  return { raw, text: common[key] ?? (suppliedDisplay || raw) };
}

export function presentGrammarLabels(labels: readonly GrammarLabel[]): GrammarLabelPresentation[] {
  return labels.map(presentGrammarLabel);
}

export function grammarPhraseKindLabel(kind: GrammarPhraseKind): string {
  return PHRASE_KIND_LABELS[kind] ?? kind;
}

export function grammarUncertaintyKindLabel(kind: GrammarUncertaintyV1['kind']): string {
  return UNCERTAINTY_KIND_LABELS[kind] ?? kind;
}

/**
 * 把短语 `surface` 与会话内的当前行映射成只读字符区间。
 *
 * `surface` 是生成器给的可读拼接串，不保证等于 source segments 的原文；
 * 因此本函数不做跨行 substring 推断，只返回可安全高亮的整段文本。
 */
export function buildSurfaceSegments(surface: string, active: boolean): GrammarSurfaceSegment[] {
  return surface.length > 0 ? [{ text: surface, active }] : [];
}

function phraseSourceOrder(phrase: GrammarPhraseV1, sourceOrderByLineId: Map<string, number>): number {
  const orders = phrase.sourceSegments
    .map((segment) => sourceOrderByLineId.get(segment.lineId))
    .filter((order): order is number => order !== undefined);
  return orders.length > 0 ? Math.min(...orders) : Number.MAX_SAFE_INTEGER;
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
  analysis: GrammarAnalysisV1,
  displayLines: readonly DisplayLyricLine[]
): GrammarLinePresentation[] {
  const linesByTimeAndText = new Map<string, GrammarAnalysisV1['lines']>();
  for (const line of analysis.lines) {
    const key = `${line.timeMs}\0${line.text}`;
    const candidates = linesByTimeAndText.get(key) ?? [];
    candidates.push(line);
    linesByTimeAndText.set(key, candidates);
  }

  const result: GrammarLinePresentation[] = [];
  const seen = new Set<string>();
  for (const displayLine of displayLines) {
    const timeMs = Math.max(0, Math.round(displayLine.time * 1000));
    const candidates = linesByTimeAndText.get(`${timeMs}\0${displayLine.rawText}`) ?? [];
    if (candidates.length !== 1 || seen.has(candidates[0].lineId)) {
      continue;
    }
    const [line] = candidates;
    seen.add(line.lineId);
    result.push({
      lineId: line.lineId,
      sourceOrder: line.sourceOrder,
      time: displayLine.time,
      text: line.text
    });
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
  analysis: GrammarAnalysisV1,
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
  analysis: GrammarAnalysisV1,
  displayLines: readonly DisplayLyricLine[],
  activeLyricIndex: number
): string[] {
  const lineId = resolveActiveGrammarLineId(analysis, displayLines, activeLyricIndex);
  if (!lineId) {
    return [];
  }
  return [lineId];
}

/**
 * 生成纯展示投影。顺序规则固定为：
 * - blocks：startTimeMs，然后文档顺序；
 * - phrases：首个 source segment 的行 sourceOrder，然后文档顺序。
 *
 * 一条播放行可以同时命中多个 block / phrase，全部保留（不"选一个"）。
 */
export function buildGrammarPanelPresentation(
  analysis: GrammarAnalysisV1,
  displayLines: readonly DisplayLyricLine[],
  activeLyricIndex: number
): GrammarPanelPresentation {
  const sourceOrderByLineId = new Map(analysis.lines.map((line) => [line.lineId, line.sourceOrder]));
  const analysisLineById = new Map(analysis.lines.map((line) => [line.lineId, line]));
  const lines: GrammarLinePresentation[] = [...analysis.lines]
    .sort((left, right) => left.sourceOrder - right.sourceOrder)
    .map((line) => ({
      lineId: line.lineId,
      sourceOrder: line.sourceOrder,
      time: line.timeMs / 1000,
      text: line.text
    }));
  const activeLineIds = new Set(resolveActiveGrammarLineIds(analysis, displayLines, activeLyricIndex));

  const blockOrder = new Map(analysis.blocks.map((block, index) => [block.blockId, index]));
  const phraseOrder = new Map(
    [...analysis.phrases]
      .map((phrase) => ({
        phrase,
        start: phraseSourceOrder(phrase, sourceOrderByLineId),
        documentOrder: analysis.phrases.indexOf(phrase)
      }))
      .sort((left, right) => left.start - right.start || left.documentOrder - right.documentOrder)
      .map((entry, index) => [entry.phrase.phraseId, index])
  );

  const notesByBlock = new Map<string, GrammarNoteV1[]>();
  for (const note of analysis.grammarNotes) {
    const list = notesByBlock.get(note.scope.blockId) ?? [];
    list.push(note);
    notesByBlock.set(note.scope.blockId, list);
  }

  const uncertaintiesByBlock = new Map<string, GrammarUncertaintyV1[]>();
  for (const uncertainty of analysis.uncertainties) {
    const list = uncertaintiesByBlock.get(uncertainty.scope.blockId) ?? [];
    list.push(uncertainty);
    uncertaintiesByBlock.set(uncertainty.scope.blockId, list);
  }

  const blocks = [...analysis.blocks]
    .sort(
      (left, right) =>
        left.startTimeMs - right.startTimeMs ||
        (blockOrder.get(left.blockId) ?? 0) - (blockOrder.get(right.blockId) ?? 0)
    )
    .map((block) => {
      const phrases = analysis.phrases
        .filter((phrase) => phrase.blockIds.includes(block.blockId))
        .sort(
          (left, right) =>
            (phraseOrder.get(left.phraseId) ?? 0) - (phraseOrder.get(right.phraseId) ?? 0) ||
            analysis.phrases.indexOf(left) - analysis.phrases.indexOf(right)
        )
        .map((phrase) => ({
          phrase,
          labels: presentGrammarLabels(phrase.labels),
          surfaceSegments: buildSurfaceSegments(
            phrase.surface,
            phrase.sourceSegments.some((segment) => activeLineIds.has(segment.lineId))
          ),
          sourceLines: phrase.sourceSegments.map((segment) => {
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
          active: phrase.sourceSegments.some((segment) => activeLineIds.has(segment.lineId)),
          dataTestId: `grammar-phrase-${phrase.phraseId}`
        }));

      return {
        block,
        labels: presentGrammarLabels(block.labels),
        sourceLines: block.lineIds.map((lineId) => {
          const line = analysisLineById.get(lineId);
          return {
            lineId,
            sourceOrder: line?.sourceOrder ?? Number.MAX_SAFE_INTEGER,
            time: (line?.timeMs ?? 0) / 1000,
            text: line?.text ?? '',
            segmentText: line?.text ?? '',
            active: activeLineIds.has(lineId)
          };
        }),
        phrases,
        notes: notesByBlock.get(block.blockId) ?? [],
        uncertainties: uncertaintiesByBlock.get(block.blockId) ?? [],
        active: block.lineIds.some((lineId) => activeLineIds.has(lineId))
      };
    });

  const phraseSurface = new Map(analysis.phrases.map((phrase) => [phrase.phraseId, phrase.surface]));
  const relations = analysis.relations.map((relation) => ({
    relation,
    labels: presentGrammarLabels(relation.labels),
    fromSurface: phraseSurface.get(relation.fromPhraseId) ?? relation.fromPhraseId,
    toSurface: phraseSurface.get(relation.toPhraseId) ?? relation.toPhraseId,
    active: analysis.phrases
      .filter((phrase) => phrase.phraseId === relation.fromPhraseId || phrase.phraseId === relation.toPhraseId)
      .some((phrase) => phrase.sourceSegments.some((segment) => activeLineIds.has(segment.lineId)))
  }));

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
    lines,
    blocks,
    relations,
    uncertainties: analysis.uncertainties
  };
}

export function grammarStatusMessage(status: 'missing' | 'unsupported' | 'invalid' | 'stale'): {
  title: string;
  description: string;
  tone: 'quiet' | 'warning';
} {
  switch (status) {
    case 'missing':
      return {
        title: '暂无语法分析',
        description: '这首歌还没有同名 JSON 语法分析文件；原歌词与译文不受影响。',
        tone: 'quiet'
      };
    case 'unsupported':
      return {
        title: '此条目不提供语法分析',
        description: '语法学习面板仅支持本地 LRC 音频。',
        tone: 'quiet'
      };
    case 'invalid':
      return {
        title: '语法分析暂不可用',
        description: '分析文件的格式或引用无效；原歌词与播放不受影响。',
        tone: 'warning'
      };
    case 'stale':
      return {
        title: '语法分析已过期',
        description: '歌词原文或时间轴已变化，请重新生成同名语法分析文件。',
        tone: 'warning'
      };
  }
}

export function grammarRoleText(role: string): string {
  const trimmed = role.trim();
  return trimmed.length > 0 ? trimmed : '未标注';
}

export function confidencePercent(confidence: number): number {
  if (!Number.isFinite(confidence)) {
    return 0;
  }
  return Math.round(Math.min(1, Math.max(0, confidence)) * 100);
}
