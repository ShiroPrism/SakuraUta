import { watch, type Ref } from 'vue';
import type { ViewId } from '../types/ui.js';

interface UseViewEntryEffectsOptions {
  currentView: Ref<ViewId>;
  loadTokenizerPreviewOptions: () => void | Promise<void>;
  enterWordStatsView: () => void | Promise<void>;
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
  // 顶层视图由 App.vue 的 KeepAlive 缓存；这里只做数据刷新，不清本地界面状态。
  watch(options.currentView, (view) => {
    if (view === 'tokenize') {
      void options.loadTokenizerPreviewOptions();
    }
  });

  // 进入词频统计页时触发加载（同参数在 useWordStats 内按曲库版本去重；离开不清状态，
  // 返回保留筛选与数据，但版本已变时会重新拉取）
  watch(options.currentView, (view) => {
    if (view !== 'word-stats') {
      return;
    }
    void options.enterWordStatsView();
  });
}
