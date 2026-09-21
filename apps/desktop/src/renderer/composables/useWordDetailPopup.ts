import { ref } from 'vue';
import type { TokenDetail, WordDetailResponse } from '@shared/types/tokenization.js';

/** 弹窗锚点坐标（视口坐标，px）。导出以便 `useTokenization` 的返回类型可被命名。 */
export interface Point {
  x: number;
  y: number;
}

interface UseWordDetailPopupOptions {
  /** 打开弹窗前调用（例如播放面板需要暂停播放）。 */
  onBeforeOpen?: () => void;
  /**
   * **用户主动关闭**弹窗后调用（遮罩 / X / ESC 三条路径）。
   *
   * 释义暂停在这里恢复（ADR-0034）—— 只有用户自己关窗才算"看完回来了"。
   * 弹窗本来就没开着时不会触发，所以重复调用不会引起多余的恢复。
   */
  onAfterClose?: () => void;
  /**
   * 弹窗被**上下文收走**后调用（切歌、播放面板关闭/切页签）。
   *
   * 与 `onAfterClose` 分开是刻意的：这些路径下播放上下文已经变了，
   * `usePlaybackInterlude` 必须**放弃恢复**，只清掉记录。
   */
  onAfterDismiss?: () => void;
}

/**
 * 「点击词 → 词典释义弹窗」的共享状态与取数。
 *
 * 原先 `useTokenization` 与 `useWordStats` 各有一份实现（后者注释里自己写着
 * 「与 useTokenization.fetchWordDetail 一致」）。分词调试页是第三个消费方，
 * 因此把它提出来复用，而不是写第三份。
 *
 * 取数直连 HTTP `/api/word-detail`，与其它 renderer 侧取数一致（浏览器联调模式也可用）。
 */
export function useWordDetailPopup(options: UseWordDetailPopupOptions = {}) {
  const selectedToken = ref<TokenDetail | null>(null);
  const wordDetail = ref<WordDetailResponse | null>(null);
  const isLoadingWordDetail = ref(false);
  const isWordPopupVisible = ref(false);
  const wordPopupPosition = ref<Point>({ x: 0, y: 0 });

  const fetchWordDetail = async (query: { surface?: string; base?: string; reading?: string }) => {
    const params = new URLSearchParams();
    if (query.surface) {
      params.set('surface', query.surface);
    }
    if (query.base) {
      params.set('base', query.base);
    }
    if (query.reading) {
      params.set('reading', query.reading);
    }

    if ([...params.keys()].length === 0) {
      wordDetail.value = null;
      return;
    }

    isLoadingWordDetail.value = true;

    try {
      const response = await fetch(`http://localhost:3001/api/word-detail?${params.toString()}`);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = (await response.json()) as WordDetailResponse;
      wordDetail.value = data;
    } catch {
      wordDetail.value = null;
    } finally {
      isLoadingWordDetail.value = false;
    }
  };

  const openWordPopup = async (token: TokenDetail, event: MouseEvent) => {
    // ⚠️ 只在**关闭 → 打开**这条边上通知，不在"弹窗开着时又点了一个词卡"时通知。
    // `onBeforeOpen` 的消费者要的是"弹窗开起来了"这个事件（释义暂停在它上面开始，ADR-0034），
    // 而换词只是换了内容：再通知一次，插曲就会在"播放早已被自己暂停"的状态下重开一轮，
    // 记录被清空 → 用户最终关窗时什么都不恢复。
    if (!isWordPopupVisible.value) {
      options.onBeforeOpen?.();
    }

    selectedToken.value = token;
    isWordPopupVisible.value = true;

    // Position popup below the clicked element.
    // 必须在任何 await 之前读 currentTarget：事件派发结束后该字段会被置空。
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    wordPopupPosition.value = {
      x: rect.left,
      y: rect.bottom + 8
    };

    // Fetch detailed word info by surface / base form / reading
    await fetchWordDetail({
      surface: token.surface,
      base: token.base,
      reading: token.reading
    });
  };

  const resetPopupState = () => {
    isWordPopupVisible.value = false;
    selectedToken.value = null;
    wordDetail.value = null;
  };

  /**
   * 用户主动关闭（遮罩 / X / ESC）。
   *
   * ⚠️ 只有"当时真的开着"才通知 —— 否则切歌等路径留下的重复调用会把
   * 一次不属于它的恢复动作触发出去。
   */
  const closeWordPopup = () => {
    if (!isWordPopupVisible.value) {
      return;
    }
    resetPopupState();
    options.onAfterClose?.();
  };

  /**
   * 被上下文收走（切歌 / 面板关闭）：只关，**不**走 `onAfterClose`。
   *
   * 这些路径下播放上下文已经变了，`usePlaybackInterlude` 必须放弃恢复而不是把新播放
   * 打断 —— 它们改调 `onAfterDismiss` 只为清掉那条待恢复记录。
   */
  const dismissWordPopup = () => {
    if (!isWordPopupVisible.value) {
      return;
    }
    resetPopupState();
    options.onAfterDismiss?.();
  };

  return {
    selectedToken,
    wordDetail,
    isLoadingWordDetail,
    isWordPopupVisible,
    wordPopupPosition,
    openWordPopup,
    closeWordPopup,
    dismissWordPopup
  };
}
