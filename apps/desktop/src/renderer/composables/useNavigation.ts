import { ref, computed, watch, onMounted } from 'vue';
import { Home, Search, Library, ListMusic, Disc, BarChart3, Grid3x3, Download, Settings } from 'lucide-vue-next';
import type { ViewId, ViewParams, SidebarItem } from '../types/ui.js';

const NAVIGATION_STORAGE_KEY = 'okashi:desktop-nav';

const SIDEBAR_ITEMS: SidebarItem[] = [
  { id: 'home', label: '首页', icon: Home, view: 'HomeView' },
  { id: 'search', label: '搜词', icon: Search, view: 'SearchView' },
  { id: 'library', label: '歌曲', icon: Library, view: 'LibraryView' },
  { id: 'playlists', label: '播放列表', icon: ListMusic, view: 'PlaylistListView' },
  { id: 'now-playing', label: '正在播放', icon: Disc, view: 'NowPlayingView' },
  { id: 'word-stats', label: '歌词统计', icon: BarChart3, view: 'WordStatsView' },
  { id: 'gojuuon', label: '五十音', icon: Grid3x3, view: 'GojuuonView' },
  { id: 'import', label: '导入', icon: Download, view: 'ImportView' },
  { id: 'settings', label: '设置', icon: Settings, view: 'SettingsView' }
];

const DEFAULT_VIEW: ViewId = 'home';

export function useNavigation() {
  const currentView = ref<ViewId>(DEFAULT_VIEW);
  const viewParams = ref<ViewParams>({});

  const navigateTo = (view: ViewId, params?: ViewParams) => {
    currentView.value = view;
    viewParams.value = params ?? {};
  };

  const navigateBack = () => {
    // Simple back: if we are in a sub-view, go to its parent list view
    if (currentView.value === 'playlist-detail') {
      navigateTo('playlists');
      return;
    }
    if (currentView.value === 'gojuuon-words') {
      navigateTo('gojuuon');
      return;
    }
    navigateTo('home');
  };

  const sidebarItems = computed(() => SIDEBAR_ITEMS);

  const currentSidebarItem = computed(() => SIDEBAR_ITEMS.find((item) => item.id === currentView.value));

  onMounted(() => {
    try {
      const raw = localStorage.getItem(NAVIGATION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { currentView?: ViewId; viewParams?: ViewParams };
        if (parsed.currentView && SIDEBAR_ITEMS.some((item) => item.id === parsed.currentView)) {
          currentView.value = parsed.currentView;
        }
        if (parsed.viewParams) {
          viewParams.value = parsed.viewParams;
        }
      }
    } catch {
      // Ignore malformed storage
    }
  });

  watch(
    [currentView, viewParams],
    () => {
      try {
        localStorage.setItem(
          NAVIGATION_STORAGE_KEY,
          JSON.stringify({
            currentView: currentView.value,
            viewParams: viewParams.value
          })
        );
      } catch {
        // Ignore storage write failure
      }
    },
    { deep: true }
  );

  return {
    currentView,
    viewParams,
    sidebarItems,
    currentSidebarItem,
    navigateTo,
    navigateBack
  };
}

export { SIDEBAR_ITEMS };
