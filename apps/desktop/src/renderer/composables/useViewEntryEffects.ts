import { watch, type Ref } from 'vue';
import type { ViewId } from '../types/ui.js';

interface UseViewEntryEffectsOptions {
  currentView: Ref<ViewId>;
  loadTokenizerPreviewOptions: () => void | Promise<void>;
  enterWordStatsView: () => void | Promise<void>;
  /** 文件夹视图：展开态不持久化，每次进入复位到"只展开根"（prd AC8）。 */
  resetFolderExpansion: () => void;
}

/**
 * 路由进入页面的副作用编排：进入该页要拉什么、离开要收什么。
 *
 * 数据取用的去重与版本判定都在各自的模块里（useTokenizer 的可选词典列表、
 * useDerivedDataRefresh 的版本对齐），这里只做触发。
 */
export function useViewEntryEffects(options: UseViewEntryEffectsOptions) {
  // 进入分词调试页时刷新可选词典（「词典即语种」下拉）：设置页里可能刚下载/切换过，
  // 每次进入都对一次，避免列表停留在旧状态（与派生页进页面对版本的既有做法一致）。
  //
  // 进入文件夹视图 = 新的一次浏览：展开态刻意不持久化（R8），而树归组合根持有、
  // 不复位就会跨页面留存。两条目的曾经**刻意**分居两个 watch —— 当时第一个 watch 还要
  // 对「其余页面」执行停止五十音单句播放，合并会让进入 folders 时跳过它。那条行为随
  // 五十音页一起删除（0.52.0）后差异消失，故合并为一个 watch；别再按旧注释拆开。
  watch(options.currentView, (view) => {
    if (view === 'tokenize') {
      void options.loadTokenizerPreviewOptions();
      return;
    }
    if (view === 'folders') {
      options.resetFolderExpansion();
    }
  });

  // 进入歌词统计页时触发加载（同参数在 useWordStats 内按曲库版本去重；离开不清状态，
  // 返回保留筛选与数据，但版本已变时会重新拉取）
  watch(options.currentView, (view) => {
    if (view !== 'word-stats') {
      return;
    }
    void options.enterWordStatsView();
  });
}
