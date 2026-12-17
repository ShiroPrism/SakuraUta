import { joinSegmentTexts, type GrammarSidecarResult } from '@okashi/core';
import type { AnkiLyricLine } from '@shared/types/anki.js';
import type { DisplayLyricLine } from '../types/lyrics.js';
import { buildGrammarPanelPresentation } from './grammarPanel.js';

const TIME_MATCH_EPSILON_SEC = 0.005;

export interface AnkiParagraphCandidate {
  blockId: string;
  /** 与原语法面板一致的 1-based 段落序号。 */
  ordinal: number;
  /** 按 Suta sourceOrder 排列的原始源行；保留时间与分词供音频和字段组装使用。 */
  lines: AnkiLyricLine[];
  /** 按 Suta sourceOrder 与既有脚本感知规则拼接的只读段落原文。 */
  text: string;
  /** Suta「整段意思」，沿用语法面板的展示层转换边界。 */
  meaning: string;
}

export interface BuildAnkiParagraphCandidatesInput {
  result: GrammarSidecarResult | null;
  lines: readonly AnkiLyricLine[];
  hitTime: number;
  preferredBlockId?: string;
  convertSimplifiedContent?: boolean;
}

function normalizeText(text: string): string {
  return text.normalize('NFC').trim();
}

function sameTime(leftSec: number, rightSec: number): boolean {
  return (
    Number.isFinite(leftSec) && Number.isFinite(rightSec) && Math.abs(leftSec - rightSec) <= TIME_MATCH_EPSILON_SEC
  );
}

function findMatchingLineIndex(lines: readonly AnkiLyricLine[], timeSec: number, text: string): number {
  const normalized = normalizeText(text);
  let match = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!sameTime(line.time, timeSec) || normalizeText(line.rawText) !== normalized) {
      continue;
    }
    if (match !== -1) {
      return -1;
    }
    match = index;
  }
  return match;
}

function findHitLineIndex(lines: readonly AnkiLyricLine[], hitTime: number): number {
  let match = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (!sameTime(lines[index].time, hitTime)) {
      continue;
    }
    if (match !== -1) {
      return -1;
    }
    match = index;
  }
  return match;
}

/**
 * 从命中行推导可完整导出的 Suta 段落。
 *
 * 块与其源行必须全部按「实际时间 + 正文」唯一对应到弹窗歌词；不接受文本兜底，
 * 因此重复歌词行不会误连到另一处段落。优先块只调整顺序，所有命中块仍保留供用户选择。
 */
export function buildAnkiParagraphCandidates(input: BuildAnkiParagraphCandidatesInput): AnkiParagraphCandidate[] {
  const result = input.result;
  if (!result || result.status !== 'ready' || input.lines.length === 0) {
    return [];
  }

  const hitLineIndex = findHitLineIndex(input.lines, input.hitTime);
  if (hitLineIndex < 0) {
    return [];
  }
  const hitLine = input.lines[hitLineIndex];
  const analysis = result.analysis;
  const hitAnalysisLines = analysis.lines.filter(
    (line) =>
      Math.abs(line.timeMs / 1000 - hitLine.time) <= TIME_MATCH_EPSILON_SEC &&
      normalizeText(line.text) === normalizeText(hitLine.rawText)
  );
  if (hitAnalysisLines.length !== 1) {
    return [];
  }
  const hitLineId = hitAnalysisLines[0].lineId;

  const displayLines: DisplayLyricLine[] = input.lines.map((line) => ({
    time: line.time,
    rawText: line.rawText,
    endTime: null
  }));
  const presentation = buildGrammarPanelPresentation(
    analysis,
    displayLines,
    hitLineIndex,
    input.convertSimplifiedContent ?? false
  );

  const candidates: AnkiParagraphCandidate[] = [];
  for (let index = 0; index < presentation.blocks.length; index += 1) {
    const presented = presentation.blocks[index];
    const block = presented.block;
    if (!block.lineIds.includes(hitLineId)) {
      continue;
    }

    const sourceLines = [...presented.sourceLines].sort((left, right) => left.sourceOrder - right.sourceOrder);
    const lineOrderBySourceLineId = new Map(analysis.lines.map((line) => [line.lineId, line.timeMs / 1000]));
    const uniqueLineIds = new Set(block.lineIds);
    if (
      sourceLines.length === 0 ||
      uniqueLineIds.size !== block.lineIds.length ||
      sourceLines.length !== uniqueLineIds.size
    ) {
      continue;
    }

    const matchedLines: AnkiLyricLine[] = [];
    const matchedIndices: number[] = [];
    let complete = true;
    for (const sourceLine of sourceLines) {
      const sourceTime = lineOrderBySourceLineId.get(sourceLine.lineId);
      if (sourceTime === undefined || !uniqueLineIds.has(sourceLine.lineId)) {
        complete = false;
        break;
      }
      const matchedIndex = findMatchingLineIndex(input.lines, sourceTime, sourceLine.text);
      if (matchedIndex < 0) {
        complete = false;
        break;
      }
      matchedLines.push(input.lines[matchedIndex]);
      matchedIndices.push(matchedIndex);
    }
    if (!complete) {
      continue;
    }
    // 选行约束：段落对应的源行必须在展示歌词中连续，不能跨过中间行留下空洞。
    const sortedIndices = [...matchedIndices].sort((left, right) => left - right);
    if (sortedIndices.some((index, offset) => index !== sortedIndices[0] + offset)) {
      continue;
    }

    const meaning = block.meaning;
    const text = joinSegmentTexts(matchedLines.map((line) => line.rawText));
    if (!text.trim() || !meaning.trim()) {
      continue;
    }

    candidates.push({
      blockId: block.blockId,
      ordinal: index + 1,
      lines: matchedLines,
      text,
      meaning
    });
  }

  const preferred = input.preferredBlockId?.trim();
  if (preferred) {
    const preferredIndex = candidates.findIndex((candidate) => candidate.blockId === preferred);
    if (preferredIndex > 0) {
      const [selected] = candidates.splice(preferredIndex, 1);
      candidates.unshift(selected);
    }
  }
  return candidates;
}
