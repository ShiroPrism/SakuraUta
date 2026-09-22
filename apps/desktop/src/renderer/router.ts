import { createRouter, createWebHashHistory } from 'vue-router';
import type { RouteRecordRaw } from 'vue-router';
import {
  House,
  Search,
  Library,
  FolderTree,
  ListMusic,
  ChartColumn,
  Grid3x3,
  ScanText,
  Download,
  Settings
} from '@lucide/vue';
import HomeView from './views/HomeView.vue';
import SearchView from './views/SearchView.vue';
import LibraryView from './views/LibraryView.vue';
import FoldersView from './views/FoldersView.vue';
import PlaylistListView from './views/PlaylistListView.vue';
import PlaylistDetailView from './views/PlaylistDetailView.vue';
import WordStatsView from './views/WordStatsView.vue';
import GojuuonView from './views/GojuuonView.vue';
import TokenizerView from './views/TokenizerView.vue';
import ImportView from './views/ImportView.vue';
import SettingsView from './views/SettingsView.vue';
import type { SidebarItem } from './types/ui.js';

/**
 * 顶层路由（ADR-0021）：router 只负责 sidebar 级页面切换；
 * 弹窗（NowPlayingOverlay/QueuePanel/AnkiCardModal）与底部播放条不属于路由。
 * 路由 name 复用既有 ViewId 值，SidebarNav / PAGE_TITLES 等按 name 对齐。
 */

const NAVIGATION_STORAGE_KEY = 'okashi:desktop-nav';

export const SIDEBAR_ITEMS: SidebarItem[] = [
  { id: 'home', label: '首页', icon: House },
  { id: 'search', label: '搜词', icon: Search },
  { id: 'library', label: '歌曲', icon: Library },
  // 「文件夹」= 按磁盘目录浏览曲库（领域术语是「曲库目录」，见 CONTEXT.md）。
  // 位置紧随「歌曲」：两者是同一份数据的两种切法，相邻才读得出这层关系。
  { id: 'folders', label: '文件夹', icon: FolderTree },
  { id: 'playlists', label: '歌单', icon: ListMusic },
  { id: 'word-stats', label: '歌词统计', icon: ChartColumn },
  { id: 'gojuuon', label: '五十音', icon: Grid3x3 },
  { id: 'tokenize', label: '分词', icon: ScanText },
  { id: 'import', label: '导入', icon: Download },
  { id: 'settings', label: '设置', icon: Settings }
];

const routes: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: HomeView },
  { path: '/search', name: 'search', component: SearchView },
  { path: '/library', name: 'library', component: LibraryView },
  // 选中目录走 query（`?dir=<绝对目录路径>`）：多根下相对路径会重名，且视图内 state
  // 无法在刷新后恢复。hash 模式下 query 随 fullPath 一起进 localStorage（见 afterEach）。
  { path: '/folders', name: 'folders', component: FoldersView },
  { path: '/playlists', name: 'playlists', component: PlaylistListView },
  { path: '/playlists/:playlistId', name: 'playlist-detail', component: PlaylistDetailView },
  { path: '/word-stats', name: 'word-stats', component: WordStatsView },
  { path: '/gojuuon', name: 'gojuuon', component: GojuuonView },
  { path: '/tokenize', name: 'tokenize', component: TokenizerView },
  { path: '/import', name: 'import', component: ImportView },
  { path: '/settings', name: 'settings', component: SettingsView },
  // 未知 hash 兜底回首页，避免渲染无 bindings 的空白视图
  { path: '/:pathMatch(.*)*', redirect: '/' }
];

// ── 启动恢复（应用完全重启时 loadURL 固定入口、无 hash）──────────────────────
// 注意时序：createWebHashHistory 在 createRouter 时（模块加载）就读取并缓存
// location.hash 作为初始位置，因此 seed 必须在 createRouter 之前完成；
// router 初始导航直达目标，无需与二次 replace 竞态。

// 旧格式（useNavigation 时代）：{ currentView, viewParams } → 路由 path
const legacyNavToPath = (payload: { currentView?: unknown; viewParams?: { playlistId?: string } }): string | null => {
  const view = payload.currentView;
  if (view === 'playlist-detail') {
    const playlistId = payload.viewParams?.playlistId;
    return playlistId ? `/playlists/${encodeURIComponent(playlistId)}` : null;
  }
  return SIDEBAR_ITEMS.some((item) => item.id === view) ? `/${String(view)}` : null;
};

/** 读上次路由：新格式 { hash } 优先，兼容旧格式 { currentView, viewParams }。 */
const readStoredRoutePath = (): string | null => {
  try {
    const raw = localStorage.getItem(NAVIGATION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as {
      hash?: unknown;
      currentView?: unknown;
      viewParams?: { playlistId?: string };
    };
    if (typeof parsed.hash === 'string' && parsed.hash.startsWith('/')) {
      return parsed.hash;
    }
    return legacyNavToPath(parsed);
  } catch {
    // ignore malformed storage
    return null;
  }
};

const seedInitialRoute = (): void => {
  // URL 自带 hash（刷新 / 深链）时不干预，只处理全新加载
  if (window.location.hash.length > 1) {
    return;
  }
  const target = readStoredRoutePath();
  if (target && target !== '/') {
    // replaceState 同步改写 URL：不触发导航事件、不新增历史记录
    window.history.replaceState(null, '', `#${target}`);
  }
};

seedInitialRoute();

// 生产环境 renderer 以 file:// 加载本地 index.html（mainWindow.getRendererEntryUrl），
// 没有 web server 做 history fallback，故用 hash 模式：dev / 打包 / dev:browser 刷新均安全。
export const router = createRouter({
  history: createWebHashHistory(),
  routes
});

// hash 即 URL 状态：刷新（webContents.reload）天然保留；此处再落一份 localStorage，
// 供应用完全重启后恢复上次所在页（上面的 seedInitialRoute）——延续 useNavigation 时代的行为。
router.afterEach((to) => {
  try {
    localStorage.setItem(NAVIGATION_STORAGE_KEY, JSON.stringify({ hash: to.fullPath }));
  } catch {
    // ignore storage write failure
  }
});
