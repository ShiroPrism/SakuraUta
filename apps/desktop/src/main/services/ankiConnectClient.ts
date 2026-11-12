import type { AnkiCatalog } from '@shared/types/ankiProfile.js';

/**
 * AnkiConnect HTTP 客户端的**唯一实现**（legacy v6：`{action, version:6, params}`）。
 *
 * 制卡编排（`ankiService`）与 profile 引擎（`ankiProfileService`）都从这里取连接，
 * 不得各自复刻 fetch / 响应解包 / 错误文案。
 *
 * 只读面（`modelFieldNames` / `modelFieldsOnTemplates` / `modelTemplates` / `modelStyling`）
 * 用于 profile 匹配与校验；**绝不**调用 `createModel` / `updateModelTemplates` /
 * `updateModelStyling` —— 应用不创建、不修改用户的笔记类型。
 */

interface AnkiConnectRequest {
  action: string;
  version: number;
  params?: Record<string, unknown>;
}

interface AnkiConnectResponse<T = unknown> {
  result: T;
  error: string | null;
}

/** 一条笔记的字段值（`notesInfo` 的 `fields` 投影）。 */
export interface AnkiNoteFields {
  [field: string]: string;
}

export interface AnkiNoteInfo {
  noteId: number;
  modelName?: string;
  fields: AnkiNoteFields;
}

/** `modelFieldsOnTemplates` 的返回：模板名 → [正面字段…, 背面字段…]。 */
export interface AnkiTemplateFields {
  questionFields: string[];
  answerFields: string[];
}

export interface AnkiModelTemplates {
  [templateName: string]: { Front?: string; Back?: string };
}

/** AnkiConnect 调用失败的统一错误类型（HTTP / AnkiConnect error / 响应形状都收敛到这里）。 */
export class AnkiConnectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnkiConnectError';
  }
}

export async function callAnkiConnect<T = unknown>(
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
    throw new AnkiConnectError(`AnkiConnect HTTP error: ${response.status}`);
  }

  const payload = (await response.json()) as AnkiConnectResponse<T>;
  if (payload.error) {
    throw new AnkiConnectError(`AnkiConnect error: ${payload.error}`);
  }

  return payload.result;
}

export async function checkAnkiAvailable(url: string): Promise<boolean> {
  try {
    await listDeckNames(url);
    return true;
  } catch {
    return false;
  }
}

export async function listDeckNames(url: string): Promise<string[]> {
  return callAnkiConnect<string[]>(url, 'deckNames');
}

export async function listModelNames(url: string): Promise<string[]> {
  return callAnkiConnect<string[]>(url, 'modelNames');
}

/** `modelFieldNames` 的按 URL 缓存：模型装好之后字段名不会再变，无需每次制卡都查。 */
const modelFieldNamesCache = new Map<string, Map<string, string[]>>();

/** 清空字段名缓存（`GET /api/anki/catalog` 的「刷新 Anki 数据」要求拿到实时结果）。 */
export function clearModelFieldNamesCache(url?: string): void {
  if (url) {
    modelFieldNamesCache.delete(url);
  } else {
    modelFieldNamesCache.clear();
  }
}

export async function getModelFieldNames(url: string, modelName: string): Promise<string[]> {
  let perUrl = modelFieldNamesCache.get(url);
  if (!perUrl) {
    perUrl = new Map<string, string[]>();
    modelFieldNamesCache.set(url, perUrl);
  }

  const cached = perUrl.get(modelName);
  if (cached) {
    return cached;
  }

  const fieldNames = await callAnkiConnect<string[]>(url, 'modelFieldNames', { modelName });
  perUrl.set(modelName, fieldNames);
  return fieldNames;
}

/**
 * 字段是否出现在某张卡片上。返回的字段集合已摊平正面 + 背面；
 * 老版本 AnkiConnect 返回形状不同则退化为空 map（调用方按「无法检查」处理，不报错）。
 */
export async function getModelFieldsOnTemplates(
  url: string,
  modelName: string
): Promise<Record<string, AnkiTemplateFields>> {
  const raw = await callAnkiConnect<Record<string, unknown>>(url, 'modelFieldsOnTemplates', { modelName });
  const result: Record<string, AnkiTemplateFields> = {};

  for (const [templateName, value] of Object.entries(raw ?? {})) {
    if (!Array.isArray(value)) {
      continue;
    }
    const [question, answer] = value;
    result[templateName] = {
      questionFields: Array.isArray(question)
        ? question.filter((item): item is string => typeof item === 'string')
        : [],
      answerFields: Array.isArray(answer) ? answer.filter((item): item is string => typeof item === 'string') : []
    };
  }

  return result;
}

export async function getModelTemplates(url: string, modelName: string): Promise<AnkiModelTemplates> {
  return callAnkiConnect<AnkiModelTemplates>(url, 'modelTemplates', { modelName });
}

export async function getModelStyling(url: string, modelName: string): Promise<{ css: string }> {
  const raw = await callAnkiConnect<{ css?: unknown }>(url, 'modelStyling', { modelName });
  return { css: typeof raw?.css === 'string' ? raw.css : '' };
}

export async function findNoteIds(url: string, query: string): Promise<number[]> {
  const noteIds = await callAnkiConnect<number[]>(url, 'findNotes', { query });
  return Array.isArray(noteIds) ? noteIds : [];
}

export async function getNotesInfo(url: string, noteIds: number[]): Promise<AnkiNoteInfo[]> {
  const notes = await callAnkiConnect<
    Array<{ noteId: number; modelName?: string; fields?: Record<string, { value?: string }> }>
  >(url, 'notesInfo', { notes: noteIds });

  return (notes ?? []).map((note) => ({
    noteId: note.noteId,
    ...(note.modelName ? { modelName: note.modelName } : {}),
    fields: Object.fromEntries(
      Object.entries(note.fields ?? {}).map(([field, value]) => [field, String(value?.value ?? '')])
    )
  }));
}

export interface AnkiAddNoteRequest {
  deckName: string;
  modelName: string;
  fields: AnkiNoteFields;
  tags: string[];
  options: {
    allowDuplicate: boolean;
    duplicateScope: 'collection' | 'deck';
  };
}

export async function addNote(url: string, note: AnkiAddNoteRequest): Promise<number> {
  return callAnkiConnect<number>(url, 'addNote', { note });
}

export async function updateNoteFields(url: string, noteId: number, fields: AnkiNoteFields): Promise<void> {
  await callAnkiConnect(url, 'updateNoteFields', { note: { id: noteId, fields } });
}

/** 集合同步（AnkiConnect 只确认接受；最终完成由 Anki 自己跑）。 */
export async function syncCollection(url: string): Promise<void> {
  await callAnkiConnect(url, 'sync');
}

/**
 * 把切片写入 Anki 媒体库并登记（`storeMediaFile`）。
 *
 * 媒体目录的唯一真相是 Anki：应用不传路径、也不写 `collection.media`。
 * 返回**实际存储的文件名**（Anki 可能改写文件名：NFC / 去非法字符 / 长度上限 / 重名改名），
 * `[sound:...]` 必须用它而不是期望文件名。
 */
export async function storeMediaFile(url: string, filename: string, bytes: Buffer): Promise<string> {
  return callAnkiConnect<string>(url, 'storeMediaFile', {
    filename,
    data: bytes.toString('base64')
  });
}

export async function deleteMediaFile(url: string, filename: string): Promise<void> {
  await callAnkiConnect(url, 'deleteMediaFile', { filename });
}

/** catalog 的 profile 归属计算由 `ankiProfileService` 注入，客户端只负责读 Anki。 */
export interface AnkiModelAnnotation {
  matchedProfileId?: string;
  score?: number;
}

/** `POST /api/anki/catalog` 的数据源：牌组 + 笔记类型 + 字段（只读）。 */
export async function readAnkiCatalog(
  url: string,
  annotate: (modelName: string, fieldNames: string[]) => AnkiModelAnnotation
): Promise<AnkiCatalog> {
  // 用户点「刷新 Anki 数据」时期望拿到实时字段，不吃上次的缓存。
  clearModelFieldNamesCache(url);

  const [decks, modelNames] = await Promise.all([listDeckNames(url), listModelNames(url)]);
  const models = await Promise.all(
    modelNames.map(async (name) => {
      let fieldNames: string[] = [];
      try {
        fieldNames = await getModelFieldNames(url, name);
      } catch {
        // 查询期间被删除 / 改名：保留模型名，字段为空，界面提示手动映射。
      }
      const annotation = annotate(name, fieldNames);
      return {
        name,
        fieldNames,
        ...(annotation.matchedProfileId ? { matchedProfileId: annotation.matchedProfileId } : {}),
        ...(typeof annotation.score === 'number' ? { score: annotation.score } : {})
      };
    })
  );

  return { decks: [...decks].sort((a, b) => a.localeCompare(b)), models };
}
