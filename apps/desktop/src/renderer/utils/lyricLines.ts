import type { DisplayLyricLine } from '../types/lyrics.js';
import type { SongLine } from '../types/media.js';
import { timedLyricGroupKey } from '@okashi/core';

/**
 * 歌词展示行的构造与派生（纯函数，无 Vue 状态）。
 *
 * 这些规则同时服务两套上下文：
 * - **播放上下文**（`useLyricsTimeline`）：全曲展示行 + 由 currentPlayTime 推得的活动行。
 * - **搜索上下文**（`useSearchHitContext`）：命中歌曲的展示行，用于把命中句定位/高亮。
 *
 * 两套上下文共用同一构造口径（ADR-0023），所以"同一批歌词在两处显示的文本必然一致"，
 * 差异只来自各自的取行范围 —— 而不是来自两份各写一遍的合并逻辑。
 */

/**
 * 同一时间戳的匹配容差。
 *
 * 命中的 `time` 与歌词行的 `time` 来自同一列，正常情况下逐位相等；容差只为避免
 * "时间戳因某次往返变了最后一位"导致面板静默变空 —— 那是最难排查的失败形态。
 * 取值与 `useShadowReading` 判定"相邻句"用的 epsilon 对齐。
 */
const TIME_MATCH_EPSILON = 0.005;

/**
 * 结束时间的**回退**量：没有自带结束时间的行（`.lrc` 的常态），用下一行时间减去它，
 * 避免咬到下一行的第一个音。有自带结束时间的行（字幕）**不走**这条。
 */
const LINE_END_GAP = 0.2;

/**
 * 播放某一行时的兜底时长（秒）：这一行**既没有自带结束时间、也没有下一行**时使用。
 *
 * 与 `useShadowReading` 里原本的本地常量同值同义 —— 两处（音频影子、视频试听）必须一致，
 * 所以放在这里做单点。它是**兜底**，不是口径：字幕行有自带结束时间时（ADR-0032）不会走到它。
 */
export const FALLBACK_LINE_DURATION_SEC = 5;

/**
 * 把存储层的原始歌词行折成展示行：同一时间戳的多条行合并为一行，
 * 第 1 条作原文，其余第 2 条作译文（ADR-0029/0033 2026-10-24 硬性口径）。
 *
 * `endTime` 取组内非空值的 **max**（ADR-0032）—— 与解析器合并同时间戳正文轨的口径一致；
 * 全组都没有自带结束时间则为 `null`（`.lrc` 的常态，由 `getDisplayLineEndTime` 回退到推断）。
 */
export function buildDisplayLyricLines(songLines: SongLine[]): DisplayLyricLine[] {
  if (!songLines.length) {
    return [];
  }

  const grouped = new Map<string, SongLine[]>();
  for (const line of songLines) {
    const key = timedLyricGroupKey(line.time);
    const current = grouped.get(key);
    if (current) {
      current.push(line);
    } else {
      grouped.set(key, [line]);
    }
  }

  const merged: DisplayLyricLine[] = [];
  for (const linesAtSameTime of grouped.values()) {
    // 硬性口径：同时间戳第 1 条为正文，其余为译文（ADR-0029/0033 2026-10-24）。
    const primary = linesAtSameTime[0];
    const translation = linesAtSameTime[1];

    let endTime: number | null = null;
    for (const item of linesAtSameTime) {
      const candidate = item.endTime;
      if (typeof candidate === 'number' && (endTime === null || candidate > endTime)) {
        endTime = candidate;
      }
    }

    merged.push({
      time: primary.time,
      rawText: primary.rawText,
      endTime,
      rubyText: primary.rubyText,
      romajiText: primary.romajiText,
      translationText: translation?.rawText,
      ...(translation?.isExternalLrc ? { isExternalLrc: true } : {})
    });
  }

  return merged;
}

/** 某个时间戳对应的展示行下标；无匹配返回 -1。 */
export function findDisplayLineIndex(lines: readonly { time: number }[], time: number): number {
  const exact = lines.findIndex((line) => line.time === time);
  if (exact >= 0) {
    return exact;
  }
  return lines.findIndex((line) => Math.abs(line.time - time) <= TIME_MATCH_EPSILON);
}

/**
 * 播放时间对应的歌词行：最后一个 `line.time <= time`，空数组返回 -1。
 * 早于第一行时按第一行处理；调用方必须传入按时间升序的数组。
 */
export function findLineIndexAtOrBefore(lines: readonly { time: number }[], time: number): number {
  if (lines.length === 0 || !Number.isFinite(time)) {
    return -1;
  }
  if (time < lines[0].time) {
    return 0;
  }

  let low = 0;
  let high = lines.length - 1;
  let result = 0;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (lines[middle].time <= time) {
      result = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return result;
}

/**
 * 播放进度条预览对应的原文：最后一个 `line.time <= time` 的行。
 *
 * 与播放侧共用 `findLineIndexAtOrBefore` 的选行口径，但不继承它「早于第一行时按第一行处理」
 * 的播放兜底 —— 指针在首行之前时没有可预读的文本。展示行的附加文本（译文 / 罗马音 / 注音）
 * 一律不参与，空白原文也不生成预览行。
 */
export function findDisplayLineTextAtOrBefore(lines: readonly DisplayLyricLine[], time: number): string | null {
  if (lines.length === 0 || !Number.isFinite(time) || time < lines[0].time) {
    return null;
  }
  const index = findLineIndexAtOrBefore(lines, time);
  if (index < 0) {
    return null;
  }
  const text = lines[index].rawText.trim();
  return text || null;
}

/**
 * 第 index 行的播放结束时间 —— **结束时间的唯一口径**（三级，按优先级）：
 *
 * 1. 本行**自带**的 `endTime`（字幕源文件给了结束时间，ADR-0032）→ 原样使用，
 *    **不减** `LINE_END_GAP`：那是发布组的数据，不是推断；
 * 2. 否则下一行时间减去 `LINE_END_GAP`（`.lrc` 的既有口径，行为逐字不变）；
 * 3. 否则 `null`（末行且无自带结束时间）→ 由播放侧用 `FALLBACK_LINE_DURATION_SEC` 兜底。
 *
 * `index` 为 -1 时同样返回 `null`（未定位到该行）。
 */
export function getDisplayLineEndTime(lines: readonly DisplayLyricLine[], index: number): number | null {
  if (index < 0) {
    return null;
  }
  const ownEndTime = lines[index].endTime;
  if (typeof ownEndTime === 'number') {
    return ownEndTime;
  }
  const next = lines[index + 1];
  return next ? Math.max(next.time - LINE_END_GAP, 0) : null;
}

/**
 * 多选播放的段构造：连续选中的行合并为一段。
 *
 * 段终点取下一行开始时间（不是下一行 − 0.2s），相邻段才能无 seek 地连续播放：
 * `useShadowReading.mergeConsecutiveSegments` 只在 `end` 与下一段起点相差不足 5ms 时合并，
 * 而「下一行 − 0.2s」的终点永远对不上下一个起点，每句都要重新 seek 并 play 一次。
 * 最后一行没有下一行时返回 `null`，由播放侧用 `FALLBACK_LINE_DURATION_SEC` 兜底。
 *
 * 按行序扫描（`selectedIndexes` 的顺序不影响结果），非连续选择仍按段跳过未选行。
 */
export function buildSelectedLineSegments(
  lines: readonly { time: number }[],
  selectedIndexes: readonly number[]
): { start: number; end: number | null }[] {
  const selected = new Set(selectedIndexes);
  const segments: { start: number; end: number | null }[] = [];
  for (let index = 0; index < lines.length; index++) {
    if (!selected.has(index)) continue;
    const end = lines[index + 1]?.time ?? null;
    const last = segments[segments.length - 1];
    if (last && last.end === lines[index].time) {
      last.end = end;
      continue;
    }
    segments.push({ start: lines[index].time, end });
  }
  return segments;
}

/**
 * 单句播放的活动键。
 *
 * 必须带 songId：不同歌曲里"第 30 秒"不是同一句，只按时间做键会让跨歌切换时的
 * "同键即停止"判定误判成同一目标。
 */
export const buildLinePlaybackKey = (songId: string, time: number): string => `${songId}@${time.toFixed(3)}`;
