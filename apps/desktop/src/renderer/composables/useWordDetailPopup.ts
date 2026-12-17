import { computed, nextTick, ref } from 'vue';
import { isFullLearningNlpLanguage } from '@okashi/core';
import type { AnkiModalTarget } from '@shared/types/anki.js';
import type { TokenDetail, WordDetailResponse } from '@shared/types/tokenization.js';
import { t } from '../i18n/index.js';
import { apiGet } from '../utils/apiClient.js';

/** 弹窗锚点坐标（视口坐标，px）。导出以便 `useTokenization` 的返回类型可被命名。 */
export interface Point {
  x: number;
  y: number;
}

/** 词卡的上下文：词元属于哪首歌的哪一行。制卡拿它定位命中行。 */
export interface WordPopupOrigin {
  songId: string;
  lineTime: number;
  /** 来自 Suta 段落分词视图时记录当前块，供重叠段落优先选择。 */
  blockId?: string;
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
  /**
   * 词卡里的「制卡」入口：把词元 + 当前歌词行交给 Anki 弹窗。
   *
   * 只有传了它、且打开时带了 `origin`（＝词元来自某首歌的某一行）才显示制卡按钮 ——
   * 分词调试页 / 词频统计页没有歌词行上下文，不应出现这个入口。
   */
  onCreateCard?: (target: AnkiModalTarget) => void;
}

/**
 * 「点击词 → 词典释义弹窗」的共享状态与取数。
 *
 * 原先 `useTokenization` 与 `useWordStats` 各有一份实现（后者注释里自己写着
 * 「与 useTokenization.fetchWordDetail 一致」）。分词调试页是第三个消费方，
 * 因此把它提出来复用；词频统计页现已迁入本模块，不再保留第二份取数。
 *
 * 取数直连 HTTP `/api/word-detail`，与其它 renderer 侧取数一致（浏览器联调模式也可用）。
 */
export function useWordDetailPopup(options: UseWordDetailPopupOptions = {}) {
  const selectedToken = ref<TokenDetail | null>(null);
  const wordDetail = ref<WordDetailResponse | null>(null);
  const isLoadingWordDetail = ref(false);
  const isWordPopupVisible = ref(false);
  const wordPopupPosition = ref<Point>({ x: 0, y: 0 });
  /** 本次弹窗的词元出处；换词时跟着换，关闭/收走时清空。 */
  const origin = ref<WordPopupOrigin | null>(null);

  const canCreateCard = computed(
    () =>
      !!origin.value &&
      !!selectedToken.value &&
      isFullLearningNlpLanguage(selectedToken.value.lang) &&
      !!options.onCreateCard
  );

  // 每次取数领取一个世代号。关闭/上下文收走会推进它，让迟到的响应连 loading 都不能写回。
  let requestSeq = 0;

  const fetchWordDetail = async (query: { surface?: string; base?: string; reading?: string; lang?: string }) => {
    const seq = ++requestSeq;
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
    if (query.lang) {
      params.set('lang', query.lang);
    }

    if ([...params.keys()].length === 0) {
      if (seq === requestSeq) {
        wordDetail.value = null;
        isLoadingWordDetail.value = false;
      }
      return;
    }

    isLoadingWordDetail.value = true;

    try {
      const data = await apiGet<WordDetailResponse>(
        `/api/word-detail?${params.toString()}`,
        t('lyrics.errors.fetchWordDetailRequest')
      );
      if (seq === requestSeq) {
        wordDetail.value = data;
      }
    } catch {
      if (seq === requestSeq) {
        wordDetail.value = null;
      }
    } finally {
      if (seq === requestSeq) {
        isLoadingWordDetail.value = false;
      }
    }
  };

  const openWordPopup = async (
    token: TokenDetail,
    event: MouseEvent | KeyboardEvent,
    popupOrigin?: WordPopupOrigin
  ) => {
    // ⚠️ 只在**关闭 → 打开**这条边上通知，不在"弹窗开着时又点了一个词卡"时通知。
    // `onBeforeOpen` 的消费者要的是"弹窗开起来了"这个事件（释义暂停在它上面开始，ADR-0034），
    // 而换词只是换了内容：再通知一次，插曲就会在"播放早已被自己暂停"的状态下重开一轮，
    // 记录被清空 → 用户最终关窗时什么都不恢复。
    if (!isWordPopupVisible.value) {
      options.onBeforeOpen?.();
    }

    selectedToken.value = token;
    origin.value = popupOrigin ?? null;
    isWordPopupVisible.value = true;

    // Position popup below the clicked element.
    // 必须在任何 await 之前读 currentTarget：事件派发结束后该字段会被置空。
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    // 横向锚定鼠标位置：词频表的整行都是点击区，用元素左边缘会让弹窗永远贴在表格最左侧。
    // 键盘触发（Enter / Space）没有指针坐标（clientX = 0），退回元素左边缘。
    const anchorX = 'clientX' in event && event.clientX > 0 ? event.clientX : rect.left;
    wordPopupPosition.value = {
      x: anchorX,
      y: rect.bottom + 8
    };

    // Fetch detailed word info by surface / base form / reading / lang
    await fetchWordDetail({
      surface: token.surface,
      base: token.base,
      reading: token.reading,
      lang: token.lang
    });
  };

  /** 词频统计页换词时沿用旧行为：先清掉上一份详情，避免旧释义与新词标题短暂同框。 */
  const clearWordDetail = () => {
    wordDetail.value = null;
  };

  const resetPopupState = () => {
    requestSeq += 1;
    isWordPopupVisible.value = false;
    selectedToken.value = null;
    origin.value = null;
    wordDetail.value = null;
    isLoadingWordDetail.value = false;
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

  /**
   * 词卡里的「制卡」：先收走词卡，再开 Anki 弹窗。
   *
   * 走 `dismissWordPopup` 而不是 `closeWordPopup` 是**刻意**的（ADR-0034）：制卡后用户还在
   * 制卡流程里，此时恢复播放会盖住制卡/试听；只清插曲记录，保持暂停。
   * `nextTick` 让词卡先卸载，避免两个 teleport 弹窗在同一帧互相压层级。
   */
  const createCard = async () => {
    const token = selectedToken.value;
    const currentOrigin = origin.value;
    if (!token || !currentOrigin || !options.onCreateCard || !isFullLearningNlpLanguage(token.lang)) {
      return;
    }
    const target: AnkiModalTarget = {
      baseForm: token.base,
      reading: token.reading ?? '',
      pronunciationSource: { language: token.lang, surface: token.surface },
      songId: currentOrigin.songId,
      hitTime: currentOrigin.lineTime,
      ...(currentOrigin.blockId ? { paragraphBlockId: currentOrigin.blockId } : {}),
      // 词性随目标一起带到制卡弹窗 → 主进程写进 VocabPoS（没有就不写空话）。
      ...(token.pos ? { pos: token.pos } : {})
    };
    dismissWordPopup();
    await nextTick();
    options.onCreateCard(target);
  };

  return {
    selectedToken,
    wordDetail,
    isLoadingWordDetail,
    isWordPopupVisible,
    wordPopupPosition,
    origin,
    canCreateCard,
    openWordPopup,
    clearWordDetail,
    closeWordPopup,
    dismissWordPopup,
    createCard
  };
}
