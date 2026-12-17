import { ref } from 'vue';
import type { AnkiModalTarget, AnkiCardPayload, AnkiSubmitResult } from '@shared/types/anki.js';
import { t } from '../i18n/index.js';
import { apiErrorMessage, apiPost } from '../utils/apiClient.js';

function toPlainAnkiPayload(payload: AnkiCardPayload): AnkiCardPayload {
  return {
    baseForm: String(payload.baseForm ?? ''),
    reading: String(payload.reading ?? ''),
    songId: String(payload.songId ?? ''),
    selectedLines: payload.selectedLines.map((line) => ({
      time: Number(line.time),
      rawText: String(line.rawText ?? ''),
      translationText: line.translationText ? String(line.translationText) : undefined,
      // 分词随行一起过线：主进程用它生成 SentFuriganaN 的注音与目标词 <b>（不是 UI 关注点）。
      ...(line.tokens?.length
        ? {
            tokens: line.tokens.map((token) => ({
              surface: String(token.surface ?? ''),
              base: String(token.base ?? ''),
              ...(token.reading ? { reading: String(token.reading) } : {}),
              ...(token.pos ? { pos: String(token.pos) } : {})
            }))
          }
        : {})
    })),
    ...(payload.paragraphDraft
      ? {
          paragraphDraft: {
            blockId: String(payload.paragraphDraft.blockId ?? ''),
            text: String(payload.paragraphDraft.text ?? ''),
            translation: String(payload.paragraphDraft.translation ?? '')
          }
        }
      : {}),
    deckName: String(payload.deckName ?? ''),
    noteType: String(payload.noteType ?? ''),
    ankiConnectUrl: String(payload.ankiConnectUrl ?? ''),
    audioFilePath: String(payload.audioFilePath ?? ''),
    audioStartSec: Number(payload.audioStartSec),
    audioEndSec: Number(payload.audioEndSec),
    ...(typeof payload.videoStillTimeSec === 'number' && Number.isFinite(payload.videoStillTimeSec)
      ? { videoStillTimeSec: payload.videoStillTimeSec }
      : {}),
    ...(payload.wordAudio ? { wordAudio: { language: payload.wordAudio.language, text: payload.wordAudio.text } } : {}),
    ...(typeof payload.wordDefinition === 'string' && payload.wordDefinition.trim()
      ? { wordDefinition: payload.wordDefinition }
      : {}),
    songVolumeGain: Number(payload.songVolumeGain ?? 1),
    ...(payload.pos ? { pos: String(payload.pos) } : {}),
    ...(payload.sourceTitle ? { sourceTitle: String(payload.sourceTitle) } : {}),
    ...(payload.profile ? { profile: payload.profile } : {}),
    ...(payload.syncAfterAdd ? { syncAfterAdd: true } : {})
  };
}

export function useAnki() {
  const isAnkiModalOpen = ref(false);
  const currentAnkiTarget = ref<AnkiModalTarget | null>(null);

  const openAnkiModal = (target: AnkiModalTarget) => {
    currentAnkiTarget.value = target;
    isAnkiModalOpen.value = true;
  };

  const closeAnkiModal = () => {
    isAnkiModalOpen.value = false;
    currentAnkiTarget.value = null;
  };

  // 领域结果（成功 / append / AnkiConnect 不可达）都是 200 + AnkiSubmitResult；
  // 这里只兜传输层失败（400/500/网络），文案规则走 apiErrorMessage（唯一一份）。
  const submitCard = async (payload: AnkiCardPayload): Promise<AnkiSubmitResult> => {
    try {
      return await apiPost<AnkiSubmitResult>(
        '/api/anki/cards',
        t('anki.card.submitRequest'),
        toPlainAnkiPayload(payload)
      );
    } catch (err) {
      return {
        status: 'error',
        message: apiErrorMessage(err, t('anki.card.submitFailedFallback'))
      };
    }
  };

  return {
    isAnkiModalOpen,
    currentAnkiTarget,
    openAnkiModal,
    closeAnkiModal,
    submitCard
  };
}
