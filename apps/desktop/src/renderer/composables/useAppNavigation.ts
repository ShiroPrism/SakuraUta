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
  folders: '文件夹',
  playlists: '歌单',
  'word-stats': '歌词统计',
  gojuuon: '五十音',
  tokenize: '分词',
  import: '导入',
  settings: '设置'
};

const SIDEBAR_COLLAPSED_KEY = 'okashi:sidebar-collapsed';

interface UseAppNavigationOptions {
  playlists: Ref<Playlist[]>;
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

  /**
   * 文件夹视图的选中目录（路由 query `?dir=`，绝对目录路径）。
   *
   * 只做字符串身份读写：**不解析成路径**、不规整、不比对大小写 —— 它是节点的 `id`，
   * 存在性判定在 `useLibraryFolders` 里对 `nodeIndex` 做（命中不了就走回落链）。
   * vue-router 自己会对 query 值做百分号编码/解码，这里再 `encodeURIComponent` 就成了
   * 双重编码，解码回来后永远匹配不上节点 id。
   */
  const currentFolderId = computed<string | null>(() => {
    const raw = route.query.dir;
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === 'string' && value ? value : null;
  });

  /**
   * 切换选中目录用 `replace`：`afterEach` 会把 `to.fullPath` 写进 localStorage，
   * 所以"刷新 / 重启恢复选中"照样成立（AC7），而不必为浏览动作堆历史记录
   * —— 否则 Back 会变成"逐个目录回退"，与它的语义（回到上一个页面）不符。
   */
  const navigateToFolder = (id: string) => {
    void router.replace({ name: 'folders', query: { dir: id } });
  };

  const currentPlaylist = computed(() => {
    const raw = route.params.playlistId;
    const playlistId = Array.isArray(raw) ? raw[0] : raw;
    if (!playlistId) return undefined;
    return options.playlists.value.find((p) => p.id === playlistId);
  });

  /**
   * 标题栏中段的语义**只有**「当前页面名」，与播放浮层开闭无关。
   *
   * 曾经在 `isNowPlayingOpen` 时返回「正在播放」，但全屏播放面板展开后会盖住整条标题栏，
   * 于是这条分支唯一可观测的效果只剩下两个错误窗口：① 点「入队播放」到面板首次渲染之间
   * 约 1s 的长任务期（窗口顶部只有标题栏，文案已经变了）；② 面板 300ms 入场动画期间。
   * 曲目身份由面板自己的标题栏承载，不在外层重复。
   */
  const pageTitle = computed(() => {
    if (currentView.value === 'playlist-detail') {
      return currentPlaylist.value?.name ?? '歌单';
    }
    return PAGE_TITLES[currentView.value] ?? 'Okashi';
  });

  return {
    currentView,
    sidebarItems,
    sidebarCollapsed,
    navigateTo,
    navigateBack,
    currentFolderId,
    navigateToFolder,
    currentPlaylist,
    pageTitle
  };
}
