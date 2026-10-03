import { createRouter, createWebHashHistory } from 'vue-router';
import type { RouteRecordRaw } from 'vue-router';
import {
  Search,
  Library,
  FolderTree,
  Download,
  ListMusic,
  ChartColumn,
  Grid3x3,
  ScanText,
  Settings
} from '@lucide/vue';
import SearchView from './views/SearchView.vue';
import LibraryView from './views/LibraryView.vue';
import FoldersView from './views/FoldersView.vue';
import ImportView from './views/ImportView.vue';
import PlaylistView from './views/PlaylistView.vue';
import WordStatsView from './views/WordStatsView.vue';
import GojuuonView from './views/GojuuonView.vue';
import TokenizerView from './views/TokenizerView.vue';
import SettingsView from './views/SettingsView.vue';
import type { SidebarItem } from './types/ui.js';

/**
 * 顶层路由（ADR-0021）：router 只负责 sidebar 级页面切换；
 * 弹窗（NowPlayingOverlay/QueuePanel/AnkiCardModal）与底部播放条不属于路由。
 * 路由 name 复用既有 ViewId 值，SidebarNav / PAGE_TITLES 等按 name 对齐。
 *
 * 这里的路由表与 `SIDEBAR_ITEMS` 是**同一份视图清单**：`/` 只是重定向、不占 name，
 * `SIDEBAR_ITEMS` 的 id 集合同时充当「启动恢复白名单」（见下方 readStoredRoutePath）。
 * 新增顶层视图必须两处同时补，否则那个视图无法从陈旧导航里恢复。
 */

const NAVIGATION_STORAGE_KEY = 'okashi:desktop-nav';

export const SIDEBAR_ITEMS: SidebarItem[] = [
  // 「搜词」是落地页（`/` → `/search`），故位于首项。
  { id: 'search', label: '搜词', icon: Search },
  { id: 'library', label: '歌曲', icon: Library },
  // 「文件夹」= 按磁盘目录浏览曲库（领域术语是「曲库目录」，见 CONTEXT.md）。
  // 位置紧随「歌曲」：两者是同一份数据的两种切法，相邻才读得出这层关系。
  { id: 'folders', label: '文件夹', icon: FolderTree },
  // 「导入」把外部歌单接进来；「歌单」是已接入的在线歌单中心（ADR-0042）。
  // 两者同属"把外部内容接进应用"这一簇，相邻放置；其余是学习/分析视图，设置收尾。
  { id: 'import', label: '导入', icon: Download },
  { id: 'playlists', label: '歌单', icon: ListMusic },
  { id: 'word-stats', label: '歌词统计', icon: ChartColumn },
  { id: 'gojuuon', label: '五十音', icon: Grid3x3 },
  { id: 'tokenize', label: '分词', icon: ScanText },
  { id: 'settings', label: '设置', icon: Settings }
];

const routes: RouteRecordRaw[] = [
  // 搜词是应用落地页：根路径只做重定向，刻意不保留 `home` 这个 name ——
  // 「路由 name 与侧栏 id 一一对应」是侧栏高亮与 pageTitle 的前提。
  { path: '/', redirect: '/search' },
  { path: '/search', name: 'search', component: SearchView },
  { path: '/library', name: 'library', component: LibraryView },
  // 选中目录走 query（`?dir=<绝对目录路径>`）：多根下相对路径会重名，且视图内 state
  // 无法在刷新后恢复。hash 模式下 query 随 fullPath 一起进 localStorage（见 afterEach）。
  { path: '/folders', name: 'folders', component: FoldersView },
  { path: '/import', name: 'import', component: ImportView },
  // 选中歌单走 query（`?id=<rowId>`）：与 `/folders?dir=` 同一形制（参数，不是子视图），
  // 刷新/重启后靠 localStorage 里的 fullPath 恢复（见文件尾 afterEach）。
  { path: '/playlists', name: 'playlists', component: PlaylistView },
  { path: '/word-stats', name: 'word-stats', component: WordStatsView },
  { path: '/gojuuon', name: 'gojuuon', component: GojuuonView },
  { path: '/tokenize', name: 'tokenize', component: TokenizerView },
  { path: '/settings', name: 'settings', component: SettingsView },
  // 未知 hash 兜底回落地页，避免渲染无 bindings 的空白视图
  { path: '/:pathMatch(.*)*', redirect: '/search' }
];

// ── 启动恢复（应用完全重启时 loadURL 固定入口、无 hash）──────────────────────
// 注意时序：createWebHashHistory 在 createRouter 时（模块加载）就读取并缓存
// location.hash 作为初始位置，因此 seed 必须在 createRouter 之前完成；
// router 初始导航直达目标，无需与二次 replace 竞态。

// 旧格式（useNavigation 时代）：{ currentView, viewParams } → 路由 path。
// 只认现存的顶层视图 id（白名单与 SIDEBAR_ITEMS 同源，不另立第二份清单）；
// 其中「歌单详情」那条带 `viewParams` 的旧格式分支随歌单页一起删除。
const legacyNavToPath = (payload: { currentView?: unknown }): string | null => {
  const view = payload.currentView;
  return SIDEBAR_ITEMS.some((item) => item.id === view) ? `/${String(view)}` : null;
};

/**
 * 存储里的路径是否指向一个**现存**的顶层视图。
 *
 * `/` 放行（它自己会 redirect 到搜词）；其余必须是 `/<id>` 的**精确形**（比对时剥掉 query，
 * 但返回给调用方的仍是带 query 的原值 —— 文件夹视图靠 `?dir=` 恢复选中目录，ADR-0035）。
 * 之所以要求精确而不是"首段匹配"：`/search/xxx` 这种既不存在、也不该被种进 URL 的路径
 * 一旦放行，初始导航会先渲染一次兜底再重定向。
 */
const isKnownViewPath = (storedPath: string): boolean => {
  if (storedPath === '/') {
    return true;
  }
  const pathname = storedPath.split('?')[0];
  return SIDEBAR_ITEMS.some((item) => pathname === `/${item.id}`);
};

/**
 * 读上次路由：新格式 { hash } 优先，兼容旧格式 { currentView, viewParams }。
 *
 * ⚠️ 白名单校验不可省：`seedInitialRoute` 用 `history.replaceState` 直接把存储值种进 URL，
 * 不走路由导航 —— 老用户机器上残留的 `/home` / `/playlists/xxx` 会被原样种进去，
 * 初始导航再渲染一次兜底、多一帧空白（兜底 redirect 只对**真实导航**生效）。
 * 未命中的存储值一律返回 `null` ⇒ 不种 URL ⇒ 走 `/` → `/search`。
 */
const readStoredRoutePath = (): string | null => {
  try {
    const raw = localStorage.getItem(NAVIGATION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as {
      hash?: unknown;
      currentView?: unknown;
    };
    if (typeof parsed.hash === 'string' && parsed.hash.startsWith('/')) {
      return isKnownViewPath(parsed.hash) ? parsed.hash : null;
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
