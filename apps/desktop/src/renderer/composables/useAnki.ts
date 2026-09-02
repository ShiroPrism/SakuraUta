import { ref } from 'vue';
import type { AnkiModalTarget, AnkiCardPayload, AnkiSubmitResult } from '@shared/types/anki.js';

// --- Direct AnkiConnect HTTP helpers (used as fallback when IPC is not available) ---

interface AnkiConnectResponse<T = unknown> {
  result: T;
  error: string | null;
}

const EGGROLLS_NOTE_TYPE = 'eggrolls-JLPT10k-v3';

function normalizeNoteType(noteType: string): string {
  return noteType.trim() || EGGROLLS_NOTE_TYPE;
}

function toPlainAnkiPayload(payload: AnkiCardPayload): AnkiCardPayload {
  return {
    baseForm: String(payload.baseForm ?? ''),
    reading: String(payload.reading ?? ''),
    songId: String(payload.songId ?? ''),
    selectedLines: payload.selectedLines.map((line) => ({
      time: Number(line.time),
      rawText: String(line.rawText ?? ''),
      translationText: line.translationText ? String(line.translationText) : undefined
    })),
    deckName: String(payload.deckName ?? ''),
    noteType: String(payload.noteType ?? ''),
    ankiConnectUrl: String(payload.ankiConnectUrl ?? ''),
    mediaPath: String(payload.mediaPath ?? ''),
    audioFilePath: String(payload.audioFilePath ?? ''),
    audioStartSec: Number(payload.audioStartSec),
    audioEndSec: Number(payload.audioEndSec)
  };
}

async function callAnkiConnect<T = unknown>(
  url: string,
  action: string,
  params: Record<string, unknown> = {}
): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, version: 6, params })
  });
  if (!response.ok) throw new Error(`AnkiConnect HTTP ${response.status}`);
  const payload = (await response.json()) as AnkiConnectResponse<T>;
  if (payload.error) throw new Error(payload.error);
  return payload.result;
}

async function ensureNoteTypeExists(url: string, noteType: string): Promise<void> {
  const existingModels = await callAnkiConnect<string[]>(url, 'modelNames');
  if (existingModels.includes(noteType)) return;

  const eggrollsFields = [
    'NoteID',
    'VocabKanji',
    'VocabPitch',
    'VocabPoS',
    'VocabFurigana',
    'VocabDefSC',
    'VocabDefTC',
    'VocabPlus',
    'VocabAudio',
    'SentType1',
    'SentKanji1',
    'SentFurigana1',
    'SentDefSC1',
    'SentDefTC1',
    'SentAudio1',
    'SentType2',
    'SentKanji2',
    'SentFurigana2',
    'SentDefSC2',
    'SentDefTC2',
    'SentAudio2',
    'SentType3',
    'SentKanji3',
    'SentFurigana3',
    'SentDefSC3',
    'SentDefTC3',
    'SentAudio3',
    'SentType4',
    'SentKanji4',
    'SentFurigana4',
    'SentDefSC4',
    'SentDefTC4',
    'SentAudio4',
    'Order',
    'Alt1',
    'Alt2'
  ];
  const css = `.card{font-family:"Noto Sans JP",Arial,sans-serif;font-size:18px;text-align:center;color:#333;background:#fff}.vocab{font-size:2em;font-weight:bold;margin-bottom:8px}.reading{font-size:1em;color:#888;margin-bottom:16px}.sentences{text-align:left;line-height:1.8;margin-top:12px}.sentence-jp{font-size:1em}.sentence-def{font-size:.9em;color:#555}hr{border:none;border-top:1px solid #ddd;margin:12px 0}`;
  const front = `<div class="vocab">{{VocabKanji}}</div><div class="reading">{{VocabFurigana}}</div>`;
  const back = `{{FrontSide}}<hr><div class="sentences">{{#SentKanji1}}<div class="sentence-jp">{{SentKanji1}}</div><div class="sentence-def">{{SentDefSC1}}</div>{{SentAudio1}}{{/SentKanji1}}{{#SentKanji2}}<div class="sentence-jp">{{SentKanji2}}</div><div class="sentence-def">{{SentDefSC2}}</div>{{SentAudio2}}{{/SentKanji2}}{{#SentKanji3}}<div class="sentence-jp">{{SentKanji3}}</div><div class="sentence-def">{{SentDefSC3}}</div>{{SentAudio3}}{{/SentKanji3}}{{#SentKanji4}}<div class="sentence-jp">{{SentKanji4}}</div><div class="sentence-def">{{SentDefSC4}}</div>{{SentAudio4}}{{/SentKanji4}}</div>`;

  await callAnkiConnect(url, 'createModel', {
    modelName: noteType,
    inOrderFields: eggrollsFields,
    css,
    cardTemplates: [{ Name: '日-中', Front: front, Back: back }]
  });
}

async function submitCardDirect(payload: AnkiCardPayload): Promise<AnkiSubmitResult> {
  const url = payload.ankiConnectUrl;
  const noteType = normalizeNoteType(payload.noteType);

  const available = await callAnkiConnect<string[]>(url, 'deckNames')
    .then(() => true)
    .catch(() => false);
  if (!available) {
    return { status: 'error', message: '无法连接到 Anki，请确保 Anki 正在运行且已安装 AnkiConnect 插件' };
  }

  const sentKanji = payload.selectedLines.map((l) => l.rawText).join('');
  const sentDefSC = payload.selectedLines
    .map((l) => l.translationText ?? '')
    .filter(Boolean)
    .join(' ');

  const query = `deck:"${payload.deckName}" note:"${noteType}" VocabKanji:"${payload.baseForm}"`;
  const noteIds = await callAnkiConnect<number[]>(url, 'findNotes', { query }).catch(() => [] as number[]);

  if (noteIds.length > 0) {
    const noteId = noteIds[0];
    const notesInfo = await callAnkiConnect<Array<{ fields: Record<string, { value: string }> }>>(url, 'notesInfo', {
      notes: [noteId]
    });
    const existing = notesInfo?.[0];

    // Find first empty SentKanji slot
    let slotIndex = -1;
    for (let n = 1; n <= 4; n++) {
      if (!existing?.fields[`SentKanji${n}`]?.value?.trim()) {
        slotIndex = n;
        break;
      }
    }
    if (slotIndex === -1) {
      return { status: 'error', message: '该笔记的 4 个例句槽已满，无法继续追加' };
    }

    await callAnkiConnect(url, 'updateNoteFields', {
      note: {
        id: noteId,
        fields: {
          [`SentKanji${slotIndex}`]: sentKanji,
          [`SentDefSC${slotIndex}`]: sentDefSC,
          [`SentAudio${slotIndex}`]: ''
        }
      }
    });
    return { status: 'appended', message: `已追加例句到已有笔记（VocabKanji: ${payload.baseForm}）`, noteId };
  }

  // Ensure note type exists, create if needed
  await ensureNoteTypeExists(url, noteType);

  const fields: Record<string, string> = {
    NoteID: String(Date.now()),
    VocabKanji: payload.baseForm,
    VocabPitch: '',
    VocabPoS: '',
    VocabFurigana: payload.reading,
    VocabDefSC: '',
    VocabDefTC: '',
    VocabPlus: '',
    VocabAudio: '',
    SentType1: '',
    SentKanji1: sentKanji,
    SentFurigana1: '',
    SentDefSC1: sentDefSC,
    SentDefTC1: '',
    SentAudio1: '',
    SentType2: '',
    SentKanji2: '',
    SentFurigana2: '',
    SentDefSC2: '',
    SentDefTC2: '',
    SentAudio2: '',
    SentType3: '',
    SentKanji3: '',
    SentFurigana3: '',
    SentDefSC3: '',
    SentDefTC3: '',
    SentAudio3: '',
    SentType4: '',
    SentKanji4: '',
    SentFurigana4: '',
    SentDefSC4: '',
    SentDefTC4: '',
    SentAudio4: '',
    Order: '',
    Alt1: '',
    Alt2: ''
  };

  const note = {
    deckName: payload.deckName,
    modelName: noteType,
    fields,
    options: { allowDuplicate: true, duplicateScope: 'deck' },
    tags: ['okashi']
  };
  const noteId = await callAnkiConnect<number>(url, 'addNote', { note });
  return { status: 'added', message: `已创建新笔记（VocabKanji: ${payload.baseForm}）`, noteId };
}

// --- Composable ---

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

  const submitCard = async (payload: AnkiCardPayload): Promise<AnkiSubmitResult> => {
    if (window.okashi?.ankiSubmitCard) {
      // Electron IPC path (supports audio slicing via ffmpeg)
      try {
        const plainPayload = toPlainAnkiPayload(payload);
        return await window.okashi.ankiSubmitCard(plainPayload);
      } catch (err) {
        return {
          status: 'error',
          message: err instanceof Error ? err.message : '制卡失败，请检查 Anki 是否正在运行'
        };
      }
    }
    // Browser/fallback path — direct HTTP (no audio clip)
    try {
      return await submitCardDirect(payload);
    } catch (err) {
      return {
        status: 'error',
        message: err instanceof Error ? err.message : '制卡失败，请检查 Anki 是否正在运行'
      };
    }
  };

  const checkAnkiConnect = async (url: string): Promise<boolean> => {
    if (window.okashi?.ankiCheckConnect) {
      try {
        return await window.okashi.ankiCheckConnect(url);
      } catch {
        return false;
      }
    }
    // Direct HTTP fallback
    try {
      await callAnkiConnect<string[]>(url, 'deckNames');
      return true;
    } catch {
      return false;
    }
  };

  return {
    isAnkiModalOpen,
    currentAnkiTarget,
    openAnkiModal,
    closeAnkiModal,
    submitCard,
    checkAnkiConnect
  };
}
