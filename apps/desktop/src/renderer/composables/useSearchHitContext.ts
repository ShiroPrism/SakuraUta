import { computed, ref, watch, type Ref } from 'vue';
import type { GroupedSearchResult, SearchHitItem, SearchTokenHit } from '@shared/types/search.js';
import {
  buildDisplayLyricLines,
  buildLinePlaybackKey,
  buildRomajiByTime,
  findDisplayLineIndex,
  getDisplayLineEndTime
} from '../utils/lyricLines.js';
import type { LyricsFileMetadata } from './useLyricsMetadata.js';
import type { DisplayLyricLine } from '../types/lyrics.js';
import type { SongLine } from '../types/media.js';

/**
 * 搜索上下文的所有者（ADR-0023）。
 *
 * 它只回答两个问题：**用户选中了哪个搜索命中**、**那条命中所在的歌曲能显示什么**。
 *
 * 驱动源只有两个：用户点击（`selectHit`）与当前搜索结果集（引用变化即清空选中）。
 * **不得**读 `currentPlayTime` / `playingSongId` / `activeLyricIndex` —— 一旦读了，
 * 搜索页就又会跟着播放状态动，这正是本次要修掉的耦合。
 *
 * 它不自己持有歌词数据：歌词行与歌词元信息都按 songId 读共享缓存，本模块只做投影。
 */

/** 被选中的搜索命中。 */
export interface SelectedSearchHit {
  songId: string;
  time: number;
  rawText?: string;
  tokens: SearchTokenHit[];
}

/** 单句播放一次试听所需的全部信息；由组合根交给影子播放。 */
export interface HitPreviewTarget {
  songId: string;
  start: number;
  end: number | null;
  key: string;
}

interface UseSearchHitContextOptions {
  /** 当前搜索结果集；引用变化即视为上一次的命中已失效。 */
  results: Readonly<Ref<GroupedSearchResult[]>>;
  /** 歌词行共享缓存（与播放上下文同一份）。 */
  ensureSongLines: (songId: string) => Promise<SongLine[]>;
  getSongLines: (songId: string) => SongLine[];
  /** 歌词元信息共享缓存（与播放上下文同一份）。 */
  ensureLyricsMetadata: (songId: string) => Promise<unknown>;
  getLyricsMetadata: (songId: string) => LyricsFileMetadata | null;
  isLoadingLyricsMetadata: (songId: string) => boolean;
  getLyricsMetadataError: (songId: string) => string;
  /** 复用既有错误通道，不为搜索页新开一个提示位。 */
  setError: (message: string) => void;
}

export function useSearchHitContext(options: UseSearchHitContextOptions) {
  const selectedHit = ref<SelectedSearchHit | null>(null);

  const songId = computed(() => selectedHit.value?.songId ?? '');

  /** 命中歌曲的展示行：定位命中句与查罗马音都用它（与播放上下文同一构造口径）。 */
  const songDisplayLines = computed<DisplayLyricLine[]>(() =>
    selectedHit.value ? buildDisplayLyricLines(options.getSongLines(selectedHit.value.songId)) : []
  );

  const songRomajiByTime = computed(() => buildRomajiByTime(songDisplayLines.value));

  const lyricsMetadata = computed(() => (songId.value ? options.getLyricsMetadata(songId.value) : null));
  const isLoadingMetadata = computed(() => (songId.value ? options.isLoadingLyricsMetadata(songId.value) : false));
  const metadataError = computed(() => (songId.value ? options.getLyricsMetadataError(songId.value) : ''));

  const selectHit = async (hit: SearchHitItem & { songId: string }) => {
    selectedHit.value = {
      songId: hit.songId,
      time: hit.time,
      rawText: hit.rawText,
      tokens: hit.tokens
    };

    // 面板正文（元信息）与试听结束时间（展示行）各需要一份数据，**并行等两者就绪**：
    // ① 面板不会在罗马音后到时整列换高，定位就不会漂；
    // ② 调用方在 await 之后取到的定位/结束时间一定是最终布局下的值。
    const [, linesResult] = await Promise.allSettled([
      options.ensureLyricsMetadata(hit.songId),
      options.ensureSongLines(hit.songId)
    ]);

    if (linesResult.status === 'rejected') {
      const reason = linesResult.reason;
      options.setError(`加载歌词失败: ${reason instanceof Error ? reason.message : '未知错误'}`);
    }
  };

  const clearSelection = () => {
    selectedHit.value = null;
  };

  /**
   * 为某一句生成单句播放目标。
   *
   * 结束时间优先取展示行里下一句的时间；展示行尚未就绪时退回元信息条目（同一批 LRC 行），
   * 两条路都取不到则交给影子播放自己的兜底时长。
   */
  const buildPreviewTarget = (time: number): HitPreviewTarget | null => {
    const hit = selectedHit.value;
    if (!hit) {
      return null;
    }

    const lineIndex = findDisplayLineIndex(songDisplayLines.value, time);
    let end = getDisplayLineEndTime(songDisplayLines.value, lineIndex);

    if (end === null) {
      const entries = lyricsMetadata.value?.entries;
      if (entries) {
        const entryIndex = entries.findIndex((entry) => entry.time === time);
        const next = entries[entryIndex + 1];
        end = next ? Math.max(next.time - 0.2, 0) : null;
      }
    }

    return {
      songId: hit.songId,
      start: time,
      end,
      key: buildLinePlaybackKey(hit.songId, time)
    };
  };

  // 新结果集意味着旧命中可能已不在列表里 —— 直接清空，避免面板停在一条"查无此句"的引用上。
  watch(options.results, () => {
    clearSelection();
  });

  return {
    selectedHit,
    songDisplayLines,
    songRomajiByTime,
    lyricsMetadata,
    isLoadingMetadata,
    metadataError,
    selectHit,
    clearSelection,
    buildPreviewTarget
  };
}
