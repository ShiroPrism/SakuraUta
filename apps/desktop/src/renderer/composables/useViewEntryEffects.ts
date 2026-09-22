import { watch, type Ref } from 'vue';
import type { ViewId } from '../types/ui.js';

interface UseViewEntryEffectsOptions {
  currentView: Ref<ViewId>;
  loadGojuuonEntries: () => void | Promise<void>;
  loadTokenizerPreviewOptions: () => void | Promise<void>;
  stopGojuuonLine: () => void;
  enterWordStatsView: () => void | Promise<void>;
  /** 文件夹视图：展开态不持久化，每次进入复位到"只展开根"（prd AC8）。 */
  resetFolderExpansion: () => void;
}

/**
 * 路由进入页面的副作用编排：进入该页要拉什么、离开要收什么。
 *
 * 数据取用的去重与版本判定都在各自的模块里（useGojuuon 的生命周期缓存、
 * useTokenizer 的词典试跑选项、useDerivedDataRefresh 的版本对齐），这里只做触发。
 */
export function useViewEntryEffects(options: UseViewEntryEffectsOptions) {
  // 进入五十音页拉取单词全集（composable 内生命周期缓存，仅首次真正请求）。
  //
  // 既有行为（勿改）：gojuuon 与 tokenize 两种进入都不会停止五十音单句播放——
  // 历史实现把三个目的合并在同一个 watch 里，按「进入目标」拆成两个 watch
  // 会让 gojuuon → tokenize 多停一次。要拆必须连同这个行为差异一起决策。
  watch(options.currentView, (view) => {
    if (view === 'gojuuon') {
      void options.loadGojuuonEntries();
      return;
    }
    // 进入分词调试页时刷新可试跑词典：设置页里可能刚下载/切换过，
    // 每次进入都对一次，避免列表停留在旧状态（与派生页进页面对版本的既有做法一致）。
    if (view === 'tokenize') {
      void options.loadTokenizerPreviewOptions();
      return;
    }
    options.stopGojuuonLine();
  });

  // 进入歌词统计页时触发加载（同参数在 useWordStats 内按曲库版本去重；离开不清状态，
  // 返回保留筛选与数据，但版本已变时会重新拉取）
  watch(options.currentView, (view) => {
    if (view !== 'word-stats') {
      return;
    }
    void options.enterWordStatsView();
  });

  // 进入文件夹视图 = 新的一次浏览：展开态刻意不持久化（R8），而树归组合根持有、
  // 不复位就会跨页面留存。**刻意独立成一个 watch**：并进上面第一个 watch 会让
  // 进入 folders 时跳过 `stopGojuuonLine()`（那是一条既有行为，不是顺手能改的）。
  watch(options.currentView, (view) => {
    if (view === 'folders') {
      options.resetFolderExpansion();
    }
  });
}
