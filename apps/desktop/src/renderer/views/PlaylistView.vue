<template>
  <div class="flex h-full min-h-0">
    <!-- 左：在线歌单列表 -->
    <aside class="flex w-[300px] shrink-0 flex-col border-r border-[var(--ok-divider)]">
      <header class="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
        <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">在线歌单</h3>
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--ok-border)] px-2 py-1 text-[11px] text-[var(--ok-text-secondary)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-brand-subtle)] hover:text-[var(--ok-brand-text)]"
          title="刷新列表"
          @click="onRefresh"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="isLoadingList ? 'animate-spin' : ''" />
          刷新
        </button>
      </header>

      <p v-if="error" class="px-4 pb-2 text-xs text-[var(--ok-danger)]">{{ error }}</p>

      <div v-if="isLoadingList && playlists.length === 0" class="px-4 py-3 text-xs text-[var(--ok-text-muted)]">
        加载中…
      </div>

      <div
        v-else-if="playlists.length === 0"
        class="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-[var(--ok-text-muted)]"
      >
        <ListMusic class="h-7 w-7" aria-hidden="true" />
        <p class="text-sm leading-6">
          还没有在线歌单。去「导入」粘贴歌单链接，选择「仅保存在线」即可建立，歌词会进入搜索。
        </p>
      </div>

      <ul v-else class="ok-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <li v-for="item in playlists" :key="item.rowId">
          <button
            type="button"
            class="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors"
            :class="
              item.rowId === selectedId
                ? 'bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]'
                : 'hover:bg-[var(--ok-surface-2)]'
            "
            :aria-current="item.rowId === selectedId ? 'true' : undefined"
            @click="onSelect(item.rowId)"
          >
            <img
              v-if="item.coverUrl"
              :src="getPlaylistCoverUrl(item.rowId)"
              alt=""
              loading="lazy"
              class="h-10 w-10 shrink-0 rounded-md border border-[var(--ok-border)] object-cover"
            />
            <span
              v-else
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[var(--ok-border)] bg-[var(--ok-surface-2)]"
            >
              <ListMusic class="h-4 w-4 text-[var(--ok-text-muted)]" aria-hidden="true" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm">{{ item.name }}</span>
              <span class="block truncate text-xs text-[var(--ok-text-muted)]">
                {{ platformLabel(item.provider) }} · {{ item.trackCount }} 首 · 上次同步
                {{ formatSyncedAt(item.lastSyncedAt) }}
              </span>
            </span>
          </button>
        </li>
      </ul>
    </aside>

    <!-- 右：歌单详情 -->
    <section class="flex min-w-0 flex-1 flex-col">
      <div
        v-if="selectedId === null"
        class="flex flex-1 items-center justify-center text-sm text-[var(--ok-text-muted)]"
      >
        在左侧选择一个在线歌单查看曲目。
      </div>

      <div
        v-else-if="isLoadingDetail && !detail"
        class="flex flex-1 items-center justify-center text-sm text-[var(--ok-text-muted)]"
      >
        加载中…
      </div>

      <div v-else-if="detail" class="flex min-h-0 flex-1 flex-col">
        <header class="flex items-start gap-4 border-b border-[var(--ok-divider)] px-5 py-4">
          <img
            v-if="detail.playlist.coverUrl"
            :src="getPlaylistCoverUrl(detail.playlist.rowId)"
            alt=""
            class="h-20 w-20 shrink-0 rounded-lg border border-[var(--ok-border)] object-cover"
          />
          <div class="min-w-0 flex-1">
            <button
              type="button"
              class="mb-1 inline-flex cursor-pointer items-center gap-1 text-xs text-[var(--ok-text-muted)] transition-colors hover:text-[var(--ok-brand-text)]"
              @click="onSelect(null)"
            >
              <ArrowLeft class="h-3.5 w-3.5" />
              返回歌单列表
            </button>
            <h2 class="truncate text-base font-semibold text-[var(--ok-text-primary)]">
              {{ detail.playlist.name }}
            </h2>
            <p class="mt-0.5 text-xs tabular-nums text-[var(--ok-text-muted)]">
              {{ platformLabel(detail.playlist.provider) }} · {{ detail.playlist.trackCount }} 首 · 上次同步
              {{ formatSyncedAt(detail.playlist.lastSyncedAt) }}
            </p>
            <p v-if="detail.playlist.description" class="mt-1 line-clamp-2 text-xs text-[var(--ok-text-secondary)]">
              {{ detail.playlist.description }}
            </p>

            <!-- 同步 / 下载（批 2，ADR-0042）：手动触发；进度复用导入/下载两条状态源 -->
            <div class="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--ok-border)] px-2 py-1 text-[11px] text-[var(--ok-text-secondary)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-brand-subtle)] hover:text-[var(--ok-brand-text)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
                :disabled="isSyncing"
                title="重新拉取歌单信息与曲目列表；已有歌词不覆盖"
                @click="onSync"
              >
                <RefreshCw class="h-3.5 w-3.5" :class="isSyncing ? 'animate-spin' : ''" />
                {{ isSyncing ? '同步中…' : '同步' }}
              </button>
              <button
                type="button"
                class="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--ok-border)] px-2 py-1 text-[11px] text-[var(--ok-text-secondary)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-brand-subtle)] hover:text-[var(--ok-brand-text)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
                :disabled="downloadRunning"
                title="把歌词已收的曲目下载为本地音乐库文件（音频 + .lrc）"
                @click="onDownloadAll"
              >
                <Download class="h-3.5 w-3.5" />
                下载全部
              </button>
              <span v-if="downloadRunning" class="text-[11px] tabular-nums text-[var(--ok-text-muted)]">
                下载中 {{ downloadStatus?.completed ?? 0 }}/{{ downloadStatus?.total ?? 0 }}
                <template v-if="(downloadStatus?.failed ?? 0) > 0">（失败 {{ downloadStatus?.failed }}）</template>
                <template v-if="downloadStatus?.currentTitle"> · {{ downloadStatus.currentTitle }}</template>
              </span>
              <span v-else-if="downloadStatus?.state === 'failed'" class="text-[11px] text-[var(--ok-danger)]">
                {{ downloadStatus.error || '下载失败' }}
              </span>
            </div>
          </div>
        </header>

        <!-- 曲目表：歌曲 / 歌手 / 歌词 / 音频状态 -->
        <div class="min-h-0 flex-1 overflow-hidden">
          <div
            class="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)_72px_56px_56px_72px] items-center gap-3 border-b border-[var(--ok-divider)] px-5 py-2 text-[11px] text-[var(--ok-text-muted)]"
          >
            <span>歌曲</span>
            <span>歌手</span>
            <span class="text-center">歌词</span>
            <span class="text-center">音频</span>
            <span class="text-center">缓存</span>
            <span></span>
          </div>
          <ul class="ok-scroll h-full list-none overflow-y-auto pb-4">
            <li
              v-for="track in detail.tracks"
              :key="track.songId"
              class="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)_72px_56px_56px_72px] items-center gap-3 border-b border-[var(--ok-divider)] px-5 py-2"
            >
              <div class="flex min-w-0 items-center gap-2">
                <img
                  v-if="track.coverPicId"
                  :src="getSongCoverUrl(track.songId)"
                  alt=""
                  loading="lazy"
                  class="h-8 w-8 shrink-0 rounded border border-[var(--ok-border)] object-cover"
                />
                <div class="min-w-0">
                  <p class="truncate text-sm text-[var(--ok-text-primary)]">{{ track.title }}</p>
                  <p class="truncate text-[11px] text-[var(--ok-text-muted)]">
                    <span
                      class="mr-1 rounded border border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] px-1 py-px text-[10px] text-[var(--ok-brand-text)]"
                    >
                      在线
                    </span>
                    <span v-if="track.album">{{ track.album }}</span>
                  </p>
                </div>
              </div>
              <span class="truncate text-xs text-[var(--ok-text-secondary)]">{{
                track.artists.join('、') || '未知艺人'
              }}</span>
              <span class="flex items-center justify-center gap-1 text-xs">
                <template v-if="track.lyricState === 'ok'">
                  <Check class="h-3.5 w-3.5 text-[var(--ok-brand-text)]" aria-hidden="true" />
                  <span class="sr-only">已收歌词</span>
                </template>
                <template v-else-if="track.lyricState === 'untimed'">
                  <Minus class="h-3.5 w-3.5 text-[var(--ok-text-muted)]" aria-hidden="true" />
                  <span class="text-[10px] text-[var(--ok-text-muted)]">无时间轴</span>
                </template>
                <template v-else>
                  <X class="h-3.5 w-3.5 text-[var(--ok-danger)]" aria-hidden="true" />
                  <span class="sr-only">无歌词</span>
                </template>
              </span>
              <span class="text-center text-xs" :class="audioStatusClass(track)">
                {{ audioStatusLabel(track) }}
              </span>
              <span class="text-center text-xs" :class="cacheStateClass(track)">
                {{ cacheStateLabel(track) }}
              </span>
              <span class="flex justify-end gap-1">
                <button
                  type="button"
                  class="inline-flex cursor-pointer items-center justify-center rounded-lg border border-[var(--ok-border)] p-1.5 text-[var(--ok-text-secondary)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-brand-subtle)] hover:text-[var(--ok-brand-text)]"
                  :title="`从开头播放 ${track.title}`"
                  :aria-label="`从开头播放 ${track.title}`"
                  @click="onPlaySong(track.songId)"
                >
                  <Play class="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  class="inline-flex cursor-pointer items-center justify-center rounded-lg border border-[var(--ok-border)] p-1.5 text-[var(--ok-text-secondary)] transition-colors hover:border-[color-mix(in_srgb,var(--ok-brand-text)_45%,transparent)] hover:bg-[var(--ok-brand-subtle)] hover:text-[var(--ok-brand-text)] disabled:cursor-not-allowed disabled:text-[var(--ok-text-disabled)]"
                  :disabled="Boolean(track.localSongId) || track.lyricState !== 'ok' || downloadRunning"
                  :title="
                    track.localSongId
                      ? '已下载为本地'
                      : track.lyricState !== 'ok'
                        ? '无歌词的曲目不会下载（落盘后不入库）'
                        : '下载到本地'
                  "
                  :aria-label="`下载 ${track.title} 到本地`"
                  @click="onDownloadSong(track.songId)"
                >
                  <Download class="h-3.5 w-3.5" />
                </button>
              </span>
            </li>
          </ul>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ArrowLeft, Check, Download, ListMusic, Minus, Play, RefreshCw, X } from '@lucide/vue';
import { getPlaylistCoverUrl, getSongCoverUrl } from '../utils/coverUrl.js';
import type {
  RemoteDownloadStatus,
  RemotePlaylistDetail,
  RemotePlaylistDetailTrack,
  RemotePlaylistSummary
} from '@shared/types/remote.js';

interface Props {
  playlists: RemotePlaylistSummary[];
  detail: RemotePlaylistDetail | null;
  selectedId: number | null;
  isLoadingList: boolean;
  isLoadingDetail: boolean;
  error: string;
  downloadStatus: RemoteDownloadStatus | null;
  isSyncing: boolean;
  onSelect: (playlistId: number | null) => void;
  onRefresh: () => void;
  onSync: () => void;
  onDownloadAll: () => void;
  onDownloadSong: (songId: string) => void;
  onPlaySong: (songId: string) => void;
}

const props = defineProps<Props>();

const downloadRunning = computed(() => props.downloadStatus?.state === 'running');

const PLATFORM_LABELS: Record<string, string> = {
  netease: '网易云',
  tencent: 'QQ音乐',
  kuwo: '酷我',
  kugou: '酷狗'
};

const platformLabel = (provider: string): string => PLATFORM_LABELS[provider] ?? provider;

const formatSyncedAt = (ms: number): string => {
  if (!ms) {
    return '—';
  }
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/**
 * 音频状态（批 1 无磁盘缓存）：
 * - 已下载为本地（`localSongId` 非空）→「本地」；
 * - 平台可取源且未下载 →「在线」；
 * - 导入时即知不可取源 →「—」（悬停给出原因）。
 */
const audioStatusLabel = (track: RemotePlaylistDetailTrack): string => {
  if (track.localSongId) {
    return '本地';
  }
  return track.playable ? '在线' : '—';
};

const audioStatusClass = (track: RemotePlaylistDetailTrack): string => {
  if (track.localSongId) {
    return 'text-[var(--ok-text-secondary)]';
  }
  return track.playable ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-disabled)]';
};

/** 播放缓存列（批 2，ADR-0042 决策 6）：cached = 已缓存；caching = 抓取中；none = —。 */
const cacheStateLabel = (track: RemotePlaylistDetailTrack): string => {
  if (track.cacheState === 'cached') {
    return '已缓存';
  }
  return track.cacheState === 'caching' ? '缓存中' : '—';
};

const cacheStateClass = (track: RemotePlaylistDetailTrack): string => {
  if (track.cacheState === 'cached') {
    return 'text-[var(--ok-text-secondary)]';
  }
  return track.cacheState === 'caching' ? 'text-[var(--ok-brand-text)]' : 'text-[var(--ok-text-disabled)]';
};
</script>
