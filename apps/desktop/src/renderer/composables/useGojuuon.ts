import { computed, getCurrentScope, onScopeDispose, ref } from 'vue';
import type { WordStatsApiResponse } from '@shared/types/wordStats.js';
import type { GroupedSearchResult } from '@shared/types/search.js';
import type { GojuuonSongLine, GojuuonWordEntry, GojuuonWordLyrics } from '@shared/types/gojuuon.js';
import { GOJUUON_GRID, type KanaDisplayMode } from '../data/gojuuon.js';
import { onCorpusChanged } from './useLibraryRevision.js';

// arch-gate:allow-no-ipc-business-search 现状：五十音页的 search / wordStats 走 IPC 优先的二分（审计 A-05）。
// 由 C3（.trellis/tasks/09-29-one-business-channel）收敛到统一 apiClient 后删除本豁免。

interface SearchApiResponse {
  results: GroupedSearchResult[];
}

export interface UseGojuuonOptions {
  /**
   * 收起单词（含手风琴切换导致的自动收起）或切换所选假名时回调，
   * 由 App.vue 注入停止单句播放的 handler —— composable 本身不触碰音频。
   */
  onStopPlayback: () => void;
}

/** 读音必须是纯平假名才进入五十音结果（排除 *、汉字回退、空读音） */
const PURE_HIRAGANA_PATTERN = /^[\u3040-\u309F]+$/;

/** 判定"下一句起始时间"时的时间比较容差 */
const LINE_TIME_EPSILON = 0.001;

// 每组分页步长：手风琴项较重（展开含歌词行），先渲染前 50 个，「加载更多」每次 +50
const PAGE_SIZE = 50;

export function useGojuuon(options: UseGojuuonOptions) {
  const kanaGrid = GOJUUON_GRID;

  // ── 图表显示与选中状态 ──
  const displayMode = ref<KanaDisplayMode>('hiragana');
  const selectedKana = ref(''); // 平假名规范形，'' = 未选中

  // ── 单词全集（生命周期缓存，仅首次进入页面拉一次）──
  const entries = ref<GojuuonWordEntry[]>([]);
  const isLoading = ref(false);
  const loadError = ref('');
  let entriesLoaded = false;
  let requestSeq = 0;

  // ── 手风琴（单开）与按词缓存的歌词句数据 ──
  const expandedWord = ref<string | null>(null);
  const lyricsCache = new Map<string, GojuuonWordLyrics>();
  const lyricsLoading = ref<Record<string, boolean>>({});
  const lyricsErrors = ref<Record<string, string>>({});

  // 曲库变更（ADR-0018）：单词全集来自 /api/word-stats，歌词句来自 song_lyrics，
  // 两者都是曲库派生数据——版本前进即作废，下一次进入页面/重载会重新拉取。
  const stopCorpusSubscription = onCorpusChanged(() => {
    entriesLoaded = false;
    lyricsCache.clear();
  });
  if (getCurrentScope()) {
    onScopeDispose(() => {
      stopCorpusSubscription();
    });
  }

  // ── 每组独立分页：开头组与包含组各自先渲染前 PAGE_SIZE 个 ──
  const visibleStartsCount = ref(PAGE_SIZE);
  const visibleContainsCount = ref(PAGE_SIZE);

  const setDisplayMode = (mode: KanaDisplayMode): void => {
    displayMode.value = mode;
  };

  const fetchWordStats = async (): Promise<WordStatsApiResponse> => {
    if (window.okashi?.wordStats) {
      return await window.okashi.wordStats({ scope: 'library', pos: 'content', limit: 0 });
    }
    const params = new URLSearchParams();
    params.set('scope', 'library');
    params.set('pos', 'content');
    params.set('limit', '0');
    const response = await fetch(`http://localhost:3001/api/word-stats?${params.toString()}`);
    if (!response.ok) {
      throw new Error('词频统计请求失败');
    }
    return (await response.json()) as WordStatsApiResponse;
  };

  const loadEntries = async (): Promise<void> => {
    if (entriesLoaded) {
      return;
    }
    const seq = ++requestSeq;
    isLoading.value = true;
    loadError.value = '';

    try {
      const payload = await fetchWordStats();
      if (seq !== requestSeq) {
        return; // 过期响应，丢弃
      }
      entries.value = (Array.isArray(payload.entries) ? payload.entries : [])
        .filter((entry) => PURE_HIRAGANA_PATTERN.test(entry.reading))
        .map((entry) => ({
          word: entry.word,
          reading: entry.reading,
          romaji: entry.romaji,
          count: entry.count
        }));
      entriesLoaded = true;
    } catch (error) {
      if (seq !== requestSeq) {
        return;
      }
      loadError.value = `单词数据加载失败: ${error instanceof Error ? error.message : '未知错误'}`;
    } finally {
      if (seq === requestSeq) {
        isLoading.value = false;
      }
    }
  };

  // ── 匹配分组：只依据读音（平假名），与字面写法无关 ──
  // 拗音天然归属第一拍（きょうしつ.startsWith('き')）；浊音严格，不做清音映射。
  const sortByRomaji = (list: GojuuonWordEntry[]): GojuuonWordEntry[] =>
    [...list].sort((a, b) => a.romaji.localeCompare(b.romaji) || a.word.localeCompare(b.word));

  const startsGroup = computed<GojuuonWordEntry[]>(() => {
    const kana = selectedKana.value;
    if (!kana) {
      return [];
    }
    return sortByRomaji(entries.value.filter((entry) => entry.reading.startsWith(kana)));
  });

  const containsGroup = computed<GojuuonWordEntry[]>(() => {
    const kana = selectedKana.value;
    if (!kana) {
      return [];
    }
    return sortByRomaji(
      entries.value.filter((entry) => !entry.reading.startsWith(kana) && entry.reading.includes(kana))
    );
  });

  const totalCount = computed(() => startsGroup.value.length + containsGroup.value.length);

  // ── 分页切片：每组只渲染可见部分，剩余数 > 0 时组尾显示「加载更多」 ──
  const visibleStarts = computed<GojuuonWordEntry[]>(() => startsGroup.value.slice(0, visibleStartsCount.value));
  const visibleContains = computed<GojuuonWordEntry[]>(() => containsGroup.value.slice(0, visibleContainsCount.value));
  const remainingStartsCount = computed(() => Math.max(0, startsGroup.value.length - visibleStartsCount.value));
  const remainingContainsCount = computed(() => Math.max(0, containsGroup.value.length - visibleContainsCount.value));

  const loadMoreStarts = (): void => {
    visibleStartsCount.value = Math.min(startsGroup.value.length, visibleStartsCount.value + PAGE_SIZE);
  };

  const loadMoreContains = (): void => {
    visibleContainsCount.value = Math.min(containsGroup.value.length, visibleContainsCount.value + PAGE_SIZE);
  };

  const selectKana = (kana: string): void => {
    if (selectedKana.value === kana) {
      return; // 点击同一格保持现状，不算切换
    }
    selectedKana.value = kana;
    // 切换假名回到第一页，避免新分组沿用旧的可见数量
    visibleStartsCount.value = PAGE_SIZE;
    visibleContainsCount.value = PAGE_SIZE;
    if (expandedWord.value !== null) {
      expandedWord.value = null;
    }
    options.onStopPlayback();
  };

  // ── 展开单词时惰性加载：search(word) 与 song-lines × N 并行，结果按词缓存 ──
  const fetchWordLyrics = async (word: string): Promise<GojuuonWordLyrics> => {
    let payload: SearchApiResponse | GroupedSearchResult[];
    if (window.okashi?.search) {
      const raw = await window.okashi.search(word);
      payload = Array.isArray(raw) ? { results: raw } : raw;
    } else {
      const response = await fetch(`http://localhost:3001/api/search?word=${encodeURIComponent(word)}`);
      if (!response.ok) {
        throw new Error('搜索请求失败');
      }
      const raw = (await response.json()) as SearchApiResponse | GroupedSearchResult[];
      payload = Array.isArray(raw) ? { results: raw } : raw;
    }

    const groups = payload.results ?? [];
    const lineResponses = await Promise.all(
      groups.map(async (group) => {
        const response = await fetch(`http://localhost:3001/api/song-lines?songId=${encodeURIComponent(group.songId)}`);
        if (!response.ok) {
          throw new Error('歌词时间轴请求失败');
        }
        const linesPayload = (await response.json()) as { lines?: GojuuonSongLine[] };
        return { songId: group.songId, lines: linesPayload.lines ?? [] };
      })
    );

    const linesBySong: Record<string, GojuuonSongLine[]> = {};
    for (const item of lineResponses) {
      linesBySong[item.songId] = item.lines;
    }
    return { groups, linesBySong };
  };

  const loadWordLyrics = async (word: string): Promise<void> => {
    if (lyricsCache.has(word) || lyricsLoading.value[word]) {
      return; // 已缓存或在途，重复展开不重复请求
    }
    lyricsLoading.value = { ...lyricsLoading.value, [word]: true };
    lyricsErrors.value = { ...lyricsErrors.value, [word]: '' };

    try {
      const lyrics = await fetchWordLyrics(word);
      lyricsCache.set(word, lyrics);
    } catch (error) {
      lyricsErrors.value = {
        ...lyricsErrors.value,
        [word]: `歌词句加载失败: ${error instanceof Error ? error.message : '未知错误'}`
      };
    } finally {
      const next = { ...lyricsLoading.value };
      delete next[word];
      lyricsLoading.value = next;
    }
  };

  /** 单开手风琴：'' 或与当前展开词相同 = 收起；否则切换展开并惰性加载 */
  const toggleWord = (word: string): void => {
    if (!word || expandedWord.value === word) {
      if (expandedWord.value !== null) {
        expandedWord.value = null;
        options.onStopPlayback();
      }
      return;
    }
    // 展开新词会自动收起旧词 —— 若旧词含有正在播放的句子，同样停止
    if (expandedWord.value !== null) {
      options.onStopPlayback();
    }
    expandedWord.value = word;
    void loadWordLyrics(word);
  };

  const getWordLyrics = (word: string): GojuuonWordLyrics | null => {
    return lyricsCache.get(word) ?? null;
  };

  /** 计算句尾时间：该词缓存的歌词行中，此句之后最近一句的起始时间，末句为 null */
  const getLineEndTime = (word: string, songId: string, time: number): number | null => {
    const lines = lyricsCache.get(word)?.linesBySong[songId];
    if (!lines) {
      return null;
    }
    let endTime: number | null = null;
    for (const line of lines) {
      if (line.time > time + LINE_TIME_EPSILON && (endTime === null || line.time < endTime)) {
        endTime = line.time;
      }
    }
    return endTime;
  };

  return {
    kanaGrid,
    displayMode,
    setDisplayMode,
    selectedKana,
    selectKana,
    entries,
    isLoading,
    loadError,
    loadEntries,
    startsGroup,
    containsGroup,
    totalCount,
    visibleStarts,
    visibleContains,
    remainingStartsCount,
    remainingContainsCount,
    loadMoreStarts,
    loadMoreContains,
    expandedWord,
    toggleWord,
    getWordLyrics,
    getLineEndTime,
    lyricsLoading,
    lyricsErrors
  };
}
