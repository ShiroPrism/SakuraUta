import type { LyricsFileMetadata } from '../composables/useLyricsMetadata.js';
import type { DisplayLyricLine } from '../types/lyrics.js';
import type { ProgressSegmentMarker } from './grammarPanel.js';

export const MAX_TEMPORARY_LYRIC_OFFSET_SEC = 99 * 60 + 59.9;
const MAX_LRC_TIMELINE_MS = 99 * 60 * 1000 + 59 * 1000 + 999;

export function normalizeTemporaryLyricOffset(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const clamped = Math.min(MAX_TEMPORARY_LYRIC_OFFSET_SEC, Math.max(-MAX_TEMPORARY_LYRIC_OFFSET_SEC, value));
  const rounded = Math.round(clamped * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function parseTemporaryLyricOffsetInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return normalizeTemporaryLyricOffset(parsed);
}

export function formatTemporaryLyricOffsetSeconds(offsetSec: number): string {
  const normalized = normalizeTemporaryLyricOffset(offsetSec);
  const prefix = normalized > 0 ? '+' : '';
  return `${prefix}${normalized.toFixed(1)}`;
}

export function applyTemporaryOffsetToTime(lineTimeSec: number, offsetSec: number): number {
  if (!Number.isFinite(lineTimeSec)) {
    return 0;
  }
  return Math.max(0, lineTimeSec + (Number.isFinite(offsetSec) ? offsetSec : 0));
}

export function applyTemporaryOffsetToSegment(
  startSec: number,
  endSec: number | null,
  offsetSec: number
): { start: number; end: number | null } {
  const safeOffset = Number.isFinite(offsetSec) ? offsetSec : 0;
  const shiftedStart = Math.max(0, startSec + safeOffset);
  if (endSec === null) {
    return { start: shiftedStart, end: null };
  }
  const rawShiftedEnd = endSec + safeOffset;
  if (rawShiftedEnd <= shiftedStart) {
    const duration = Math.max(0.1, endSec - startSec);
    return { start: shiftedStart, end: shiftedStart + duration };
  }
  return { start: shiftedStart, end: rawShiftedEnd };
}

export function applyTemporaryOffsetToDisplayLines(
  lines: readonly DisplayLyricLine[],
  offsetSec: number
): DisplayLyricLine[] {
  const safeOffset = normalizeTemporaryLyricOffset(offsetSec);
  if (safeOffset === 0 || lines.length === 0) {
    return [...lines];
  }
  return lines.map((line) => ({
    ...line,
    time: applyTemporaryOffsetToTime(line.time, safeOffset),
    ...(typeof line.endTime === 'number'
      ? { endTime: Math.max(applyTemporaryOffsetToTime(line.time, safeOffset), line.endTime + safeOffset) }
      : {})
  }));
}

export function applyTemporaryOffsetToSegmentMarkers(
  markers: readonly ProgressSegmentMarker[],
  offsetSec: number
): ProgressSegmentMarker[] {
  const safeOffset = normalizeTemporaryLyricOffset(offsetSec);
  if (safeOffset === 0 || markers.length === 0) {
    return [...markers];
  }
  return markers.map((marker) => {
    const startSec = applyTemporaryOffsetToTime(marker.startSec, safeOffset);
    const endSec = Math.max(startSec, marker.endSec + safeOffset);
    return {
      ...marker,
      startSec,
      endSec
    };
  });
}

export type TemporaryOffsetSaveValidation =
  | { ok: true; globalDeltaMs: number }
  | {
      ok: false;
      reason: 'not-editable' | 'zero' | 'min-limit' | 'max-limit';
      minLimitSeconds?: string;
    };

export function validateTemporaryOffsetSave(
  metadata: LyricsFileMetadata | null,
  offsetSec: number
): TemporaryOffsetSaveValidation {
  if (
    !metadata ||
    metadata.editable !== true ||
    typeof metadata.sourceFingerprint !== 'string' ||
    !metadata.entries.some((entry) => (entry.editGroup?.length ?? 0) > 0)
  ) {
    return { ok: false, reason: 'not-editable' };
  }

  const globalDeltaMs = Math.round(normalizeTemporaryLyricOffset(offsetSec) * 1000);
  if (globalDeltaMs === 0) {
    return { ok: false, reason: 'zero' };
  }

  const entryTimesMs = metadata.entries.map((entry) => Math.round(entry.time * 1000));
  if (entryTimesMs.length > 0) {
    const minimumMs = Math.min(...entryTimesMs);
    if (globalDeltaMs < -minimumMs) {
      return {
        ok: false,
        reason: 'min-limit',
        minLimitSeconds: (minimumMs / 1000).toFixed(3)
      };
    }
    const maximumMs = Math.max(...entryTimesMs);
    if (maximumMs + globalDeltaMs > MAX_LRC_TIMELINE_MS) {
      return { ok: false, reason: 'max-limit' };
    }
  }

  return { ok: true, globalDeltaMs };
}
