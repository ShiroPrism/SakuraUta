import path from 'node:path';
import os from 'node:os';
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
  filename: string,
  songVolumeGain: number
): Promise<string> {
  // 源文件缺失时 `fs.access` 抛的是 `ENOENT: no such file or directory, access '<路径>'`：
  // 直接透出给用户不可行动（且泄漏内部路径的裸格式）。这里换成可行动文案。
  try {
    await fs.access(audioFilePath);
  } catch {
    throw new Error(`歌曲音频文件不可访问（可能已被移动或删除），请重新扫描曲库后重试: ${audioFilePath}`);
  }
  await fs.mkdir(outputDir, { recursive: true });

  const outputPath = path.join(outputDir, filename);
  // 与影子跟读的片段逐秒一致：调用方已按 `getDisplayLineEndTime` 算好起止，切片侧不再加 padding。
  const duration = endSec - startSec;
  if (!(duration > 0)) {
    throw new Error('音频片段时长无效：结束时间必须晚于开始时间');
  }

  return new Promise((resolve, reject) => {
    // 播放有效增益（主控 × 歌曲补偿，已钳位 0..1）作为线性系数交给 ffmpeg `volume`；
    // 1 = 不加滤镜。gain ≤ 1 不会放大，因此不存在编码削波。
    const command = ffmpeg(audioFilePath).setStartTime(startSec).setDuration(duration);
    if (Number.isFinite(songVolumeGain) && songVolumeGain !== 1) {
      command.audioFilters(`volume=${songVolumeGain}`);
    }
    command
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

/**
 * 把切片写入 Anki 媒体库并登记（AnkiConnect `storeMediaFile`）。
 *
 * 媒体目录的唯一真相是 Anki：应用不传路径、也不写 `collection.media`。
 * 返回**实际存储的文件名**（Anki 可能改写文件名：NFC / 去非法字符 / 长度上限 / 重名改名，大小写处理随版本而异），
 * `[sound:...]` 必须用它而不是期望文件名。
 */
export async function storeMediaFile(url: string, filename: string, bytes: Buffer): Promise<string> {
  return callAnkiConnect<string>(url, 'storeMediaFile', {
    filename,
    data: bytes.toString('base64')
  });
}

/** best-effort 回滚已登记的媒体：失败只记日志，不掩盖上层错误。 */
async function deleteMediaFile(url: string, filename: string): Promise<void> {
  try {
    await callAnkiConnect(url, 'deleteMediaFile', { filename });
  } catch (error) {
    console.warn(`删除 Anki 媒体失败（${filename}）:`, error instanceof Error ? error.message : error);
  }
}

export async function submitAnkiCard(payload: AnkiCardPayload): Promise<AnkiSubmitResult> {
  const noteType = normalizeNoteType(payload.noteType);

  const available = await checkAnkiAvailable(payload.ankiConnectUrl);
  if (!available) {
    return {
      status: 'error',
      message: '无法连接到 Anki，请确保 Anki 正在运行且已安装 AnkiConnect 插件'
    };
  }

  // 音频是制卡的必经步骤：没有可切片的源文件就明确失败，不静默出无音频卡。
  // `resolveAudioPath` 只解析音频条目（视频条目的 `media_path` 是视频文件，见 `fileResolver`），
  // 所以「空」有两种成因：音频条目解析失败，或视频条目（本版明确不支持制卡）。
  if (!payload.audioFilePath) {
    return {
      status: 'error',
      message: '未解析到可切片的歌曲音频路径：视频条目暂不支持制卡；音频条目请确认已完成索引并且数据库路径正确'
    };
  }

  // 所听即所得：导出电平 = 当前主控 × 歌曲补偿（audio.songVolume）。0 会导出整段静音，直接阻断。
  if (!(payload.songVolumeGain > 0)) {
    return {
      status: 'error',
      message: '当前应用音量为 0，导出的音频会是静音；请调高底栏音量后再制卡'
    };
  }

  // 先做纯元数据操作（去重 / note type），再做不可逆的媒体写入。
  const duplicate = await findDuplicateNote(payload.ankiConnectUrl, payload.deckName, payload.baseForm, noteType);

  // Ensure the note type exists (creates it if needed)
  await ensureNoteTypeExists(payload.ankiConnectUrl, noteType);

  const normalizedPayload: AnkiCardPayload = {
    ...payload,
    noteType
  };

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'okashi-anki-'));
  try {
    const safeBase = payload.baseForm.replace(/[^\w\u3000-\u9fff\u30a0-\u30ff\u3040-\u309f]/g, '_');
    const filename = `okashi_${safeBase}_${Date.now()}.mp3`;

    let slicedPath: string;
    try {
      slicedPath = await sliceAudio(
        payload.audioFilePath,
        payload.audioStartSec,
        payload.audioEndSec,
        tempDir,
        filename,
        payload.songVolumeGain
      );
    } catch (audioErr) {
      const audioMsg = audioErr instanceof Error ? audioErr.message : '音频切片失败';
      return { status: 'error', message: audioMsg };
    }

    let audioFilename: string;
    try {
      const bytes = await fs.readFile(slicedPath);
      audioFilename = (await storeMediaFile(payload.ankiConnectUrl, filename, bytes)) || filename;
    } catch (mediaErr) {
      const mediaMsg = mediaErr instanceof Error ? mediaErr.message : '未知错误';
      return { status: 'error', message: `保存音频到 Anki 媒体库失败: ${mediaMsg}` };
    }

    try {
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
    } catch (writeErr) {
      // 媒体已入库但卡片没写成：回滚媒体，避免孤儿文件。
      await deleteMediaFile(payload.ankiConnectUrl, audioFilename);
      throw writeErr;
    }
  } finally {
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch (cleanupErr) {
      console.warn('清理 Anki 切片临时目录失败:', cleanupErr instanceof Error ? cleanupErr.message : cleanupErr);
    }
  }
}
