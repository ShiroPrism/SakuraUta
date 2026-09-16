import type { DisplayLyricLine } from '../types/lyrics.js';
import type { SongLine } from '../types/media.js';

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

const KANA_CHAR_PATTERN = /[\u3040-\u30ff]/;

/**
 * 同一时间戳的匹配容差。
 *
 * 命中的 `time` 与歌词行的 `time` 来自同一列，正常情况下逐位相等；容差只为避免
 * "时间戳因某次往返变了最后一位"导致面板静默变空 —— 那是最难排查的失败形态。
 * 取值与 `useShadowReading` 判定"相邻句"用的 epsilon 对齐。
 */
const TIME_MATCH_EPSILON = 0.005;

/** 命中行结束时间的回退量：下一行时间减去它，避免咬到下一行的第一个音。 */
const LINE_END_GAP = 0.2;

const containsKanaChars = (text: string) => KANA_CHAR_PATTERN.test(text);

/**
 * 把存储层的原始歌词行折成展示行：同一时间戳的多条行合并为一行，
 * 含假名的那条作原文（无则取第一条），另一条无假名的作译文。
 */
export function buildDisplayLyricLines(songLines: SongLine[]): DisplayLyricLine[] {
  if (!songLines.length) {
    return [];
  }

  const grouped = new Map<string, SongLine[]>();
  for (const line of songLines) {
    const key = line.time.toFixed(3);
    const current = grouped.get(key);
    if (current) {
      current.push(line);
    } else {
      grouped.set(key, [line]);
    }
  }

  const merged: DisplayLyricLine[] = [];
  for (const linesAtSameTime of grouped.values()) {
    const japaneseLine = linesAtSameTime.find((item) => containsKanaChars(item.rawText));
    const primary = japaneseLine ?? linesAtSameTime[0];
    const noKanaInGroup = linesAtSameTime.every((item) => !containsKanaChars(item.rawText));
    const translation = noKanaInGroup
      ? linesAtSameTime[1]
      : linesAtSameTime.find((item) => item !== primary && !containsKanaChars(item.rawText));

    merged.push({
      time: primary.time,
      rawText: primary.rawText,
      rubyText: primary.rubyText,
      romajiText: primary.romajiText,
      translationText: translation?.rawText
    });
  }

  return merged;
}

/** 某个时间戳对应的展示行下标；无匹配返回 -1。 */
export function findDisplayLineIndex(lines: DisplayLyricLine[], time: number): number {
  const exact = lines.findIndex((line) => line.time === time);
  if (exact >= 0) {
    return exact;
  }
  return lines.findIndex((line) => Math.abs(line.time - time) <= TIME_MATCH_EPSILON);
}

/**
 * 第 index 行的播放结束时间：下一行时间减去回退量；末行返回 null
 * （由单句播放侧沿用其兜底时长）。index 为 -1 时同样返回 null（未定位到该行）。
 */
export function getDisplayLineEndTime(lines: DisplayLyricLine[], index: number): number | null {
  if (index < 0) {
    return null;
  }
  const next = lines[index + 1];
  return next ? Math.max(next.time - LINE_END_GAP, 0) : null;
}

/**
 * 按时间戳（3 位小数）索引的罗马音。
 *
 * 歌词元信息面板有自己的条目时间（`LyricsMetadataEntry`），拿不到展示行对象，
 * 故把展示行的罗马音摊成查表。播放上下文（`useLyricsTimeline`）与搜索上下文
 * （`useSearchHitContext`）都用这一份实现，只是各自传入自己那首歌的展示行。
 */
export function buildRomajiByTime(lines: DisplayLyricLine[]): Record<string, string> {
  const record: Record<string, string> = {};
  for (const line of lines) {
    if (!line.romajiText) {
      continue;
    }
    record[line.time.toFixed(3)] = line.romajiText;
  }
  return record;
}

/**
 * 单句播放的活动键。
 *
 * 必须带 songId：不同歌曲里"第 30 秒"不是同一句，只按时间做键会让跨歌切换时的
 * "同键即停止"判定误判成同一目标。
 */
export const buildLinePlaybackKey = (songId: string, time: number): string => `${songId}@${time.toFixed(3)}`;
