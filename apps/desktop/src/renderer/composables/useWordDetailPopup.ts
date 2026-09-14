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
    options.onBeforeOpen?.();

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

  const closeWordPopup = () => {
    isWordPopupVisible.value = false;
    selectedToken.value = null;
    wordDetail.value = null;
  };

  return {
    selectedToken,
    wordDetail,
    isLoadingWordDetail,
    isWordPopupVisible,
    wordPopupPosition,
    openWordPopup,
    closeWordPopup
  };
}
