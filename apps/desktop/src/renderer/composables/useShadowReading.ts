import { ref, watch, type Ref } from 'vue';

interface ShadowSegment {
  start: number;
  /** null means play until ~5 s after start (last entry fall-back) */
  end: number | null;
}

export function useShadowReading(options: {
  activeAudioUrl: Ref<string>;
  volume: Ref<number>;
  pauseMainAudio: () => void;
}) {
  const shadowAudio = new Audio();

  // Keep shadow volume in sync with main player
  watch(
    options.volume,
    (v) => {
      shadowAudio.volume = v;
    },
    { immediate: true }
  );

  const isShadowPlaying = ref(false);
  const isShadowPaused = ref(false);
  const shadowActiveKey = ref('');
  const shadowIsLooping = ref(false);
  const shadowCurrentSegmentStart = ref<number | null>(null);

  // Internal playback state
  let currentSegments: ShadowSegment[] = [];
  let currentSegmentIndex = 0;
  let isLooping = false;
  let stopRequested = false;
  let cleanupTimeUpdate: (() => void) | null = null;

  const FALLBACK_DURATION = 5; // seconds to play for the last entry

  /**
   * Merge segments whose end === next.start so consecutive LRC lines
   * play as one uninterrupted range without seek/pause gaps.
   */
  const mergeConsecutiveSegments = (segments: ShadowSegment[]): ShadowSegment[] => {
    if (segments.length === 0) return [];
    const merged: ShadowSegment[] = [];
    let cur = { ...segments[0] };
    for (let i = 1; i < segments.length; i++) {
      const next = segments[i];
      if (cur.end !== null && Math.abs(cur.end - next.start) < 0.005) {
        // Consecutive — extend current range to cover next segment
        cur = { start: cur.start, end: next.end };
      } else {
        merged.push(cur);
        cur = { ...next };
      }
    }
    merged.push(cur);
    return merged;
  };

  const cleanup = () => {
    if (cleanupTimeUpdate) {
      cleanupTimeUpdate();
      cleanupTimeUpdate = null;
    }
    shadowAudio.pause();
    isShadowPlaying.value = false;
    isShadowPaused.value = false;
    shadowActiveKey.value = '';
    shadowIsLooping.value = false;
    shadowCurrentSegmentStart.value = null;
    currentSegments = [];
    currentSegmentIndex = 0;
    isLooping = false;
    stopRequested = false;
  };

  const playSegment = (segment: ShadowSegment) => {
    // Remove old listener if any
    if (cleanupTimeUpdate) {
      cleanupTimeUpdate();
      cleanupTimeUpdate = null;
    }

    const endTime = segment.end ?? segment.start + FALLBACK_DURATION;
    shadowCurrentSegmentStart.value = segment.start;

    shadowAudio.currentTime = segment.start;

    const onTimeUpdate = () => {
      if (shadowAudio.currentTime >= endTime) {
        if (stopRequested) {
          cleanup();
          return;
        }

        // Advance to next segment or loop
        const nextIndex = currentSegmentIndex + 1;
        if (nextIndex < currentSegments.length) {
          currentSegmentIndex = nextIndex;
          playSegment(currentSegments[nextIndex]);
        } else if (isLooping) {
          // Restart from first segment
          currentSegmentIndex = 0;
          playSegment(currentSegments[0]);
        } else {
          cleanup();
        }
      }
    };

    shadowAudio.addEventListener('timeupdate', onTimeUpdate);
    cleanupTimeUpdate = () => shadowAudio.removeEventListener('timeupdate', onTimeUpdate);

    shadowAudio.play().catch(() => {
      cleanup();
    });
  };

  const startPlayback = (rawSegments: ShadowSegment[], loop: boolean, key: string) => {
    if (rawSegments.length === 0) return;

    // Pause the main audio — not resumed after shadow reading ends (per requirements)
    options.pauseMainAudio();

    if (cleanupTimeUpdate) {
      cleanupTimeUpdate();
      cleanupTimeUpdate = null;
    }
    shadowAudio.pause();
    stopRequested = false;

    // If same key and same mode: toggle off
    if (shadowActiveKey.value === key && shadowIsLooping.value === loop && isShadowPlaying.value) {
      cleanup();
      return;
    }

    // Fresh run (new key or restart): clear any stale paused flag from a previous run
    isShadowPaused.value = false;

    // Sync audio source
    const url = options.activeAudioUrl.value;
    if (!url) return;
    if (shadowAudio.src !== url) {
      shadowAudio.src = url;
    }
    // Always sync volume before playing
    shadowAudio.volume = options.volume.value;

    const segments = mergeConsecutiveSegments(rawSegments);
    currentSegments = segments;
    currentSegmentIndex = 0;
    isLooping = loop;
    isShadowPlaying.value = true;
    shadowActiveKey.value = key;
    shadowIsLooping.value = loop;

    playSegment(segments[0]);
  };

  const playSingleLine = (startSec: number, endSec: number | null, key: string) => {
    startPlayback([{ start: startSec, end: endSec }], false, key);
  };

  const loopSingleLine = (startSec: number, endSec: number | null, key: string) => {
    startPlayback([{ start: startSec, end: endSec }], true, key);
  };

  const playMultipleSegments = (segments: ShadowSegment[], key: string) => {
    startPlayback(segments, false, key);
  };

  const loopMultipleSegments = (segments: ShadowSegment[], key: string) => {
    startPlayback(segments, true, key);
  };

  const stopShadowReading = () => {
    stopRequested = true;
    cleanup();
  };

  /** Pause the active shadow playback (no-op unless currently playing and not already paused). */
  const pauseShadowReading = () => {
    if (!isShadowPlaying.value || isShadowPaused.value) return;
    shadowAudio.pause();
    isShadowPaused.value = true;
  };

  /** Resume a paused shadow playback (no-op unless paused). End-of-line stop stays effective after resume. */
  const resumeShadowReading = () => {
    if (!isShadowPlaying.value || !isShadowPaused.value) return;
    void shadowAudio.play();
    isShadowPaused.value = false;
  };

  return {
    isShadowPlaying,
    isShadowPaused,
    shadowActiveKey,
    shadowIsLooping,
    shadowCurrentSegmentStart,
    playSingleLine,
    loopSingleLine,
    playMultipleSegments,
    loopMultipleSegments,
    stopShadowReading,
    pauseShadowReading,
    resumeShadowReading
  };
}
