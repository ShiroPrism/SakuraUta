import { ref, computed, onMounted } from 'vue';
import type { SongAudioSourceKind } from '@okashi/core';
import { ApiError, apiGet } from '../utils/apiClient.js';
import type { RemoteRowAudioState } from '../utils/remotePlaylistDisplay.js';

export interface SongMeta {
  songId: string;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
  audioSource?: SongAudioSourceKind;
  fileSize: number;
  modifiedAt: number;
  duration: number;
  /**
   * 所属音频扫描根（文件夹视图的建树基准，0.33.0）。无归属、或响应来自旧主进程时为 `null`
   * —— 后者让整库退化成「未归属」平铺列表，而不是崩或空（design.md §8）。
   */
  rootPath: string | null;
  /** 相对所属根的目录（正斜杠，根下直存为 `''`）。无归属 / 旧响应为 `null`。 */
  relativeDir: string | null;
  /** 文件所在目录的绝对路径（节点身份 + 面包屑绝对部分）；缺失时退化为 `''`。 */
  dirPath: string;
}

/**
 * 远程曲目行的展示状态（在线歌单变体，ADR-0042）。
 *
 * 由歌单视图从 `RemotePlaylistDetailTrack` **映射成展示态**后再交给 `SongListPanel` ——
 * 面板本身不引入 `@shared/types/remote` 领域类型，只认这三组展示枚举（列渲染单一实现）。
 */
export interface RemoteRowState {
  /** 歌词：ok = 已收时间轴歌词；untimed = 无时间轴；missing = 无歌词。 */
  lyric: 'ok' | 'untimed' | 'missing';
  /**
   * 音频：local = 历史已本地化；online = 可在线尝试；restricted = 平台标 VIP/付费/版权受限，
   * 仍可发起运行时取源；unavailable = 无法构造任何可取源身份。
   */
  audio: RemoteRowAudioState;
  /** 播放缓存：cached = 已缓存；caching = 抓取中；none = 未缓存。 */
  cache: 'cached' | 'caching' | 'none';
}

/**
 * `SongListPanel` 消费的行 = 曲库行 `SongMeta` + 可选的远程状态。
 *
 * 曲库页 / 文件夹页传纯 `SongMeta`（`remote` 缺省，行为一字不变）；
 * 在线歌单页传带 `remote` 的行，面板据此渲染「歌词 / 音频 / 缓存」三列。
 */
export interface SongListRow extends SongMeta {
  remote?: RemoteRowState;
}

interface SongListItem {
  songId: string;
  audioPath: string;
  rootPath?: string | null;
  relativeDir?: string | null;
  dirPath?: string | null;
  fileSize?: number;
  modifiedAt?: number;
  duration?: number;
  title?: string;
  artist?: string;
  album?: string;
  hasCover?: boolean;
  audioSource?: SongAudioSourceKind;
}

// Parse basic info from songId (format: "Artist - Title")
function parseSongId(songId: string): { title: string; artist: string } {
  const parts = songId.split(' - ');
  if (parts.length >= 2) {
    return {
      artist: parts[0] || 'Unknown Artist',
      title: parts.slice(1).join(' - ')
    };
  }
  return {
    artist: 'Unknown Artist',
    title: songId
  };
}

export function useSongList() {
  const songs = ref<SongMeta[]>([]);
  /** 配置的音频扫描根（随 `/api/songs` 同一次返回，不是设置页的草稿态）。 */
  const roots = ref<string[]>([]);
  const isLoading = ref(false);
  const error = ref('');

  const songCount = computed(() => songs.value.length);
  const totalFileSize = computed(() =>
    songs.value.reduce((total, song) => total + (Number.isFinite(song.fileSize) ? Math.max(0, song.fileSize) : 0), 0)
  );

  const fetchSongs = async () => {
    isLoading.value = true;
    error.value = '';

    try {
      const data = await apiGet<{ songs: SongListItem[]; roots?: unknown }>('/api/songs', '加载歌曲列表');

      // 逐字段的存在性兜底（design.md §8）：旧主进程不返回 `roots` / `relativeDir` 时，
      // 全部歌曲落进「未归属」平铺节点 —— 界面退化成一条平铺列表，不崩、不空。
      roots.value = Array.isArray(data.roots)
        ? data.roots.filter((root): root is string => typeof root === 'string')
        : [];
      songs.value = data.songs.map((item) => {
        const fallback = parseSongId(item.songId);
        return {
          songId: item.songId,
          title: item.title?.trim() || fallback.title,
          artist: item.artist?.trim() || fallback.artist,
          album: item.album?.trim() || '',
          hasCover: Boolean(item.hasCover),
          audioSource: item.audioSource,
          fileSize: Number(item.fileSize ?? 0),
          modifiedAt: Number(item.modifiedAt ?? 0),
          duration: Number(item.duration ?? 0),
          rootPath: typeof item.rootPath === 'string' ? item.rootPath : null,
          relativeDir: typeof item.relativeDir === 'string' ? item.relativeDir : null,
          dirPath: typeof item.dirPath === 'string' ? item.dirPath : ''
        };
      });
    } catch (err) {
      // 收敛前非 2xx 走 `throw new Error('Failed to fetch songs')`，即**不展示服务端文案**。
      // 这条错误语义按 Q15 原样保留（含它本来就是英文这一点，别顺手"修正"成中文）。
      if (err instanceof ApiError) {
        error.value = 'Failed to fetch songs';
      } else {
        error.value = err instanceof Error ? err.message : '加载歌曲列表失败';
      }
    } finally {
      isLoading.value = false;
    }
  };

  const refreshSongs = () => {
    return fetchSongs();
  };

  onMounted(() => {
    fetchSongs();
  });

  return {
    songs,
    roots,
    songCount,
    totalFileSize,
    isLoading,
    error,
    fetchSongs,
    refreshSongs
  };
}
