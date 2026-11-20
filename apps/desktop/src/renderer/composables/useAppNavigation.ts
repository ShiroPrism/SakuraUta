import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { SIDEBAR_ITEMS } from '../router.js';
import type { ViewId } from '../types/ui.js';

/**
 * 导航（ADR-0021：router 是唯一导航事实源）。
 *
 * 由路由派生的当前视图、侧栏折叠持久化与页面标题都在这里；
 * hash 持久化与启动恢复留在 router.ts（必须在 createRouter 之前种入 URL）。
 */

// Titles shown in the custom title bar; per-page PageHeader hints were removed.
const PAGE_TITLES: Partial<Record<ViewId, string>> = {
  search: '搜词',
  library: '歌曲库',
  folders: '文件夹',
  playlists: '在线歌单',
  'word-stats': '词频统计',
  tokenize: '分词',
  settings: '设置'
};

const SIDEBAR_COLLAPSED_KEY = 'okashi:sidebar-collapsed';

export const SIDEBAR_WIDTH_EXPANDED = 220;
export const SIDEBAR_WIDTH_COLLAPSED = 71;
export const SIDEBAR_COLLAPSE_SHIFT = (SIDEBAR_WIDTH_EXPANDED - SIDEBAR_WIDTH_COLLAPSED) / 2;

export function useAppNavigation() {
  const route = useRoute();
  const router = useRouter();

  // `route.name` 非字符串 = 初始导航落地前的瞬时态，回落落地页（搜词）——
  // 侧栏选中态是 `currentView === item.id` 的派生，必须有落点。
  const currentView = computed<ViewId>(() => {
    const name = route.name;
    return typeof name === 'string' ? (name as ViewId) : 'search';
  });
  const sidebarItems = SIDEBAR_ITEMS;

  // 已无参数化顶层视图（原唯一入参是歌单详情的 playlistId），故不带 params。
  const navigateTo = (view: ViewId) => {
    void router.push({ name: view });
  };

  /**
   * 顶栏「返回」。
   *
   * ⚠️ 当前**无调用者**（原唯一调用者是已随歌单移除的详情视图）。保留它是「顶栏返回」
   * 这条能力的落点 —— 将来新增子视图时在这里接；别当成死代码删掉（真要删，先确认全仓零引用）。
   */
  const navigateBack = () => {
    void router.push({ name: 'search' });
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

  /**
   * 歌单视图的选中歌单（路由 query `?id=<rowId>`，ADR-0042）。
   *
   * 与文件夹同形制：字符串身份读写（vue-router 自行编解码，不再双重编码）；
   * 非法值回落 null（列表态），取数由 `useRemotePlaylists` 负责。
   * 切换选中同样用 `replace`（浏览动作不堆历史记录，语义与 `navigateToFolder` 相同）。
   */
  const currentPlaylistId = computed<number | null>(() => {
    const raw = route.query.id;
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value !== 'string' || !value) {
      return null;
    }
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  });

  const navigateToPlaylist = (playlistId: number | null) => {
    void router.replace({ name: 'playlists', query: playlistId === null ? {} : { id: String(playlistId) } });
  };

  /**
   * 标题栏中段的语义**只有**「当前页面名」，与播放浮层开闭无关。
   *
   * 曾经在 `isNowPlayingOpen` 时返回「正在播放」，但全屏播放面板展开后会盖住整条标题栏，
   * 于是这条分支唯一可观测的效果只剩下两个错误窗口：① 点「入队播放」到面板首次渲染之间
   * 约 1s 的长任务期（窗口顶部只有标题栏，文案已经变了）；② 面板 300ms 入场动画期间。
   * 曲目身份由面板自己的标题栏承载，不在外层重复。
   */
  const pageTitle = computed(() => PAGE_TITLES[currentView.value] ?? '搜词');

  return {
    currentView,
    sidebarItems,
    sidebarCollapsed,
    navigateTo,
    navigateBack,
    currentFolderId,
    navigateToFolder,
    currentPlaylistId,
    navigateToPlaylist,
    pageTitle
  };
}
