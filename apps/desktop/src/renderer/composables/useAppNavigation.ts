import { computed, ref, watch, type Ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { SIDEBAR_ITEMS } from '../router.js';
import type { Playlist, ViewId } from '../types/ui.js';

/**
 * 导航（ADR-0021：router 是唯一导航事实源）。
 *
 * 由路由派生的当前视图、侧栏折叠持久化、页面标题与「当前歌单」派生都在这里；
 * hash 持久化与启动恢复留在 router.ts（必须在 createRouter 之前种入 URL）。
 */

// Titles shown in the custom title bar; per-page PageHeader hints were removed.
const PAGE_TITLES: Partial<Record<ViewId, string>> = {
  home: '首页',
  search: '搜词',
  library: '歌曲库',
  playlists: '播放列表',
  'word-stats': '歌词统计',
  gojuuon: '五十音',
  tokenize: '分词',
  import: '导入',
  settings: '设置'
};

const SIDEBAR_COLLAPSED_KEY = 'okashi:sidebar-collapsed';

interface UseAppNavigationOptions {
  playlists: Ref<Playlist[]>;
  isNowPlayingOpen: Ref<boolean>;
}

export function useAppNavigation(options: UseAppNavigationOptions) {
  const route = useRoute();
  const router = useRouter();

  const currentView = computed<ViewId>(() => {
    const name = route.name;
    return typeof name === 'string' ? (name as ViewId) : 'home';
  });
  const sidebarItems = SIDEBAR_ITEMS;

  const navigateTo = (view: ViewId, params?: { playlistId?: string }) => {
    void router.push(params ? { name: view, params } : { name: view });
  };

  const navigateBack = () => {
    // 与既有语义一致：子视图回父列表页，其余回首页
    if (currentView.value === 'playlist-detail') {
      void router.push({ name: 'playlists' });
      return;
    }
    void router.push({ name: 'home' });
  };

  const sidebarCollapsed = ref(localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true');
  watch(sidebarCollapsed, (v) => localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(v)));

  const currentPlaylist = computed(() => {
    const raw = route.params.playlistId;
    const playlistId = Array.isArray(raw) ? raw[0] : raw;
    if (!playlistId) return undefined;
    return options.playlists.value.find((p) => p.id === playlistId);
  });

  const pageTitle = computed(() => {
    if (options.isNowPlayingOpen.value) {
      return '正在播放';
    }
    if (currentView.value === 'playlist-detail') {
      return currentPlaylist.value?.name ?? '播放列表';
    }
    return PAGE_TITLES[currentView.value] ?? 'Okashi';
  });

  return {
    currentView,
    sidebarItems,
    sidebarCollapsed,
    navigateTo,
    navigateBack,
    currentPlaylist,
    pageTitle
  };
}
