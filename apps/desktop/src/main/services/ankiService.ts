import path from 'node:path';
import fs from 'node:fs/promises';
import ffmpeg from 'fluent-ffmpeg';
import type { AnkiCardPayload, AnkiSubmitResult, DuplicateNoteInfo } from '@shared/types/anki.js';

interface AnkiConnectRequest {
  action: string;
  version: number;
  params?: Record<string, unknown>;
}

interface AnkiConnectResponse<T = unknown> {
  result: T;
  error: string | null;
}

const EGGROLLS_NOTE_TYPE = 'eggrolls-JLPT10k-v3';

function normalizeNoteType(noteType: string): string {
  return noteType.trim() || EGGROLLS_NOTE_TYPE;
}

async function callAnkiConnect<T = unknown>(
  url: string,
  action: string,
  params: Record<string, unknown> = {}
): Promise<T> {
  const body: AnkiConnectRequest = { action, version: 6, params };
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    throw new Error(`AnkiConnect HTTP error: ${response.status}`);
  }

  const payload = (await response.json()) as AnkiConnectResponse<T>;
  if (payload.error) {
    throw new Error(`AnkiConnect error: ${payload.error}`);
  }

  return payload.result;
}

export async function checkAnkiAvailable(url: string): Promise<boolean> {
  try {
    await callAnkiConnect<string[]>(url, 'deckNames');
    return true;
  } catch {
    return false;
  }
}

export async function findDuplicateNote(
  url: string,
  deckName: string,
  baseForm: string,
  noteType: string
): Promise<DuplicateNoteInfo | null> {
  try {
    const query = `deck:"${deckName}" note:"${noteType}" VocabKanji:"${baseForm}"`;
    const noteIds = await callAnkiConnect<number[]>(url, 'findNotes', { query });
    if (!noteIds || noteIds.length === 0) {
      return null;
    }

    const notesInfo = await callAnkiConnect<Array<{ noteId: number; fields: Record<string, { value: string }> }>>(
      url,
      'notesInfo',
      { notes: [noteIds[0]] }
    );
    const note = notesInfo?.[0];
    if (!note) {
      return null;
    }

    return {
      noteId: note.noteId,
      existingSentences: note.fields['SentKanji1']?.value ?? ''
    };
  } catch {
    return null;
  }
}

const EGGROLLS_CSS = `
.card { font-family: "Noto Sans JP", Arial, sans-serif; font-size: 18px; text-align: center; color: #333; background: #fff; }
.vocab { font-size: 2em; font-weight: bold; margin-bottom: 8px; }
.reading { font-size: 1em; color: #888; margin-bottom: 16px; }
.sentences { text-align: left; line-height: 1.8; margin-top: 12px; }
.sentence-jp { font-size: 1em; }
.sentence-def { font-size: 0.9em; color: #555; }
hr { border: none; border-top: 1px solid #ddd; margin: 12px 0; }
`;

const EGGROLLS_FRONT = `<div class="vocab">{{VocabKanji}}</div><div class="reading">{{VocabFurigana}}</div>`;
const EGGROLLS_BACK = `{{FrontSide}}<hr>
<div class="sentences">
{{#SentKanji1}}<div class="sentence-jp">{{SentKanji1}}</div><div class="sentence-def">{{SentDefSC1}}</div>{{SentAudio1}}{{/SentKanji1}}
{{#SentKanji2}}<div class="sentence-jp">{{SentKanji2}}</div><div class="sentence-def">{{SentDefSC2}}</div>{{SentAudio2}}{{/SentKanji2}}
{{#SentKanji3}}<div class="sentence-jp">{{SentKanji3}}</div><div class="sentence-def">{{SentDefSC3}}</div>{{SentAudio3}}{{/SentKanji3}}
{{#SentKanji4}}<div class="sentence-jp">{{SentKanji4}}</div><div class="sentence-def">{{SentDefSC4}}</div>{{SentAudio4}}{{/SentKanji4}}
</div>`;

const EGGROLLS_FIELDS = [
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

async function ensureNoteTypeExists(url: string, noteType: string): Promise<void> {
  const existingModels = await callAnkiConnect<string[]>(url, 'modelNames');
  if (existingModels.includes(noteType)) return;

  await callAnkiConnect(url, 'createModel', {
    modelName: noteType,
    inOrderFields: EGGROLLS_FIELDS,
    css: EGGROLLS_CSS,
    cardTemplates: [
      {
        Name: '日-中',
        Front: EGGROLLS_FRONT,
        Back: EGGROLLS_BACK
      }
    ]
  });
}

export async function addNewNote(url: string, payload: AnkiCardPayload, audioFilename: string): Promise<number> {
  // Build sentence text from selected lines (all lines form a single sentence)
  const sentKanji = payload.selectedLines.map((l) => l.rawText).join('');
  const sentDefSC = payload.selectedLines
    .map((l) => l.translationText ?? '')
    .filter(Boolean)
    .join(' ');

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
    SentAudio1: audioFilename ? `[sound:${audioFilename}]` : '',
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
    modelName: payload.noteType,
    fields,
    options: {
      allowDuplicate: true,
      duplicateScope: 'deck'
    },
    tags: ['okashi']
  };

  const noteId = await callAnkiConnect<number>(url, 'addNote', { note });
  return noteId;
}

export async function appendToExistingNote(
  url: string,
  noteId: number,
  payload: AnkiCardPayload,
  audioFilename: string
): Promise<void> {
  const notesInfo = await callAnkiConnect<Array<{ fields: Record<string, { value: string }> }>>(url, 'notesInfo', {
    notes: [noteId]
  });
  const existing = notesInfo?.[0];
  if (!existing) {
    throw new Error('Note not found for update');
  }

  // Find the first empty SentKanji slot
  let slotIndex = -1;
  for (let n = 1; n <= 4; n++) {
    if (!existing.fields[`SentKanji${n}`]?.value?.trim()) {
      slotIndex = n;
      break;
    }
  }
  if (slotIndex === -1) {
    throw new Error('该笔记的 4 个例句槽已满，无法继续追加');
  }

  const sentKanji = payload.selectedLines.map((l) => l.rawText).join('');
  const sentDefSC = payload.selectedLines
    .map((l) => l.translationText ?? '')
    .filter(Boolean)
    .join(' ');

  await callAnkiConnect(url, 'updateNoteFields', {
    note: {
      id: noteId,
      fields: {
        [`SentKanji${slotIndex}`]: sentKanji,
        [`SentDefSC${slotIndex}`]: sentDefSC,
        [`SentAudio${slotIndex}`]: audioFilename ? `[sound:${audioFilename}]` : ''
      }
    }
  });
}

export async function sliceAudio(
  audioFilePath: string,
  startSec: number,
  endSec: number,
  outputDir: string,
  filename: string
): Promise<string> {
  await fs.access(audioFilePath);
  await fs.mkdir(outputDir, { recursive: true });

  const outputPath = path.join(outputDir, filename);
  const paddedStart = Math.max(0, startSec - 0.2);
  const paddedEnd = endSec + 0.5;
  const duration = paddedEnd - paddedStart;

  return new Promise((resolve, reject) => {
    ffmpeg(audioFilePath)
      .setStartTime(paddedStart)
      .setDuration(duration)
      .audioCodec('libmp3lame')
      .audioBitrate(192)
      .output(outputPath)
      .on('end', () => resolve(outputPath))
      .on('error', (err: Error) => {
        const message = err.message ?? '';
        if (message.includes('ENOENT') || message.includes('spawn') || message.toLowerCase().includes('ffmpeg')) {
          reject(new Error('ffmpeg 未找到，请先安装 ffmpeg 并确保其已添加到系统 PATH'));
        } else {
          reject(new Error(`音频切片失败: ${message}`));
        }
      })
      .run();
  });
}

export async function submitAnkiCard(payload: AnkiCardPayload): Promise<AnkiSubmitResult> {
  const noteType = normalizeNoteType(payload.noteType);
  const mediaPath = payload.mediaPath.trim();

  const available = await checkAnkiAvailable(payload.ankiConnectUrl);
  if (!available) {
    return {
      status: 'error',
      message: '无法连接到 Anki，请确保 Anki 正在运行且已安装 AnkiConnect 插件'
    };
  }

  let audioFilename = '';
  if (mediaPath) {
    try {
      await fs.access(mediaPath);
    } catch {
      return {
        status: 'error',
        message: 'Anki media 路径无效，请在设置中选择正确的 collection.media 文件夹'
      };
    }

    if (!payload.audioFilePath) {
      return {
        status: 'error',
        message: '未解析到歌曲音频路径，无法导出音频片段（请确认已完成索引并且数据库路径正确）'
      };
    }

    try {
      const ext = path.extname(payload.audioFilePath) || '.mp3';
      const safeBase = payload.baseForm.replace(/[^\w\u3000-\u9fff\u30a0-\u30ff\u3040-\u309f]/g, '_');
      const timestamp = Date.now();
      audioFilename = `okashi_${safeBase}_${timestamp}${ext === '.mp3' ? '.mp3' : '.mp3'}`;
      await sliceAudio(payload.audioFilePath, payload.audioStartSec, payload.audioEndSec, mediaPath, audioFilename);
    } catch (audioErr) {
      const audioMsg = audioErr instanceof Error ? audioErr.message : '音频切片失败';
      return { status: 'error', message: audioMsg };
    }
  }

  const duplicate = await findDuplicateNote(payload.ankiConnectUrl, payload.deckName, payload.baseForm, noteType);

  // Ensure the note type exists (creates it if needed)
  await ensureNoteTypeExists(payload.ankiConnectUrl, noteType);

  const normalizedPayload: AnkiCardPayload = {
    ...payload,
    noteType
  };

  if (duplicate) {
    await appendToExistingNote(payload.ankiConnectUrl, duplicate.noteId, normalizedPayload, audioFilename);
    return {
      status: 'appended',
      message: `已追加例句到已有笔记（VocabKanji: ${payload.baseForm}）`,
      noteId: duplicate.noteId
    };
  }

  const noteId = await addNewNote(payload.ankiConnectUrl, normalizedPayload, audioFilename);
  return {
    status: 'added',
    message: `已创建新笔记（VocabKanji: ${payload.baseForm}）`,
    noteId
  };
}
