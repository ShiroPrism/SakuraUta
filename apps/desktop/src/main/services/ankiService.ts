import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isVideoSongId, isWebDavVideoSongId } from '@okashi/core';
import { escapeHtml } from '@okashi/nlp';
import { resolveFfmpegExecutable } from './ffmpegAssets.js';
import { runFfmpegAudioSlice, runFfmpegVideoStill } from './ffmpegSlicer.js';
import type { TtsLanguage } from '@shared/types/tts.js';
import {
  ANKI_ERROR_WORD_AUDIO_FIELD_CONFLICT,
  ANKI_ERROR_WORD_VOICEVOX_OFFLINE,
  ANKI_WARNING_WORD_AUDIO_UNAVAILABLE,
  type AnkiCardPayload,
  type AnkiCardSubmitContext,
  type AnkiLyricLine,
  type AnkiSubmitResult,
  type AnkiWordLookupRequest,
  type AnkiWordLookupResult,
  type DuplicateNoteInfo
} from '@shared/types/anki.js';
import {
  getImageFieldsForSlot,
  getRoleSlots,
  getSentenceSlotCount,
  validateAnkiProfile,
  withBuiltinWordAudioMapping,
  type AnkiNoteTypeProfile,
  type AnkiTemplateCapabilities
} from '@shared/types/ankiProfile.js';

import {
  checkAnkiAvailable,
  deleteMediaFile,
  getModelFieldNames,
  listModelNames,
  storeMediaFile
} from './ankiConnectClient.js';
import {
  addNoteWithProfile,
  appendToExistingNoteByProfile,
  buildFields,
  findBuiltinProfileForFields,
  findDuplicateByField,
  findAvailableSentenceSlotIndex,
  getBuiltinEggrollsProfile,
  getBuiltinProfiles,
  getAppendSlotWordAudioConflict,
  getModelTemplateCapabilities,
  getMissingProfileFields,
  matchProfile,
  pickSlotFields,
  profileFullyResolved,
  resolveDuplicateMatchField,
  scoreProfileMatch,
  syncAfterAdd,
  validateProfileAgainstModel,
  type DuplicateNote,
  type AnkiFieldData
} from './ankiProfileService.js';
import { AnkiVoicevoxOfflineError, speakAnkiWord } from './ttsService.js';

/**
 * Anki 制卡编排：发现笔记类型 → profile 校验 → 切片/媒体 → 写入（新建 / 追加）→ 可选同步。
 *
 * - AnkiConnect 只经 `ankiConnectClient`（唯一 HTTP 实现）；字段映射与校验在
 *   `ankiProfileService`（唯一 profile 引擎）。本文件只管流程与 ffmpeg。
 * - **不会有任何 5mdld 专用字段常量**：5mdld 只是内置 profile。
 * - 不调用 `createModel` / `updateModelTemplates` / `updateModelStyling`。
 */

/** 新词未带释义（profile 声明 `extras.definitionField` 且该字段为空）。 */
const WARNING_NEW_WORD_WITHOUT_DEFINITION = (field: string): string => `新词未带释义（${field} 为空）`;

class AnkiTargetError extends Error {
  readonly code: string;
  readonly params?: Record<string, string | number>;

  constructor(message: string, code: string, params?: Record<string, string | number>) {
    super(message);
    this.code = code;
    this.params = params;
  }
}

/** 已发现的笔记类型 + 命中的 profile（字段形状来自 Anki，不在这里自建模板）。 */
export interface DiscoveredEggrollsModel {
  modelName: string;
  fieldNames: string[];
  profile: AnkiNoteTypeProfile;
}

/** 候选模型列表：优先列出名字像 5mdld 的，其次给出前几个，供用户改设置时对照。 */
function formatModelCandidates(modelNames: string[]): string {
  const eggrollsLike = modelNames.filter((name) => /eggrolls/i.test(name));
  const listed = (eggrollsLike.length > 0 ? eggrollsLike : modelNames).slice(0, 6);
  return listed.length > 0 ? listed.map((name) => `「${name}」`).join('、') : '（Anki 中没有任何笔记类型）';
}

function builtinProfileHint(): string {
  return getBuiltinProfiles()
    .map((profile) => `「${profile.displayName}」`)
    .join('、');
}

/**
 * 发现可用的内置 profile 笔记类型。**不会创建任何笔记类型**（`createModel` 已彻底移除：
 * 自建的简化模板没有卡组的 CSS 与 furigana 模板，只会造出「伪 eggrolls」）。
 *
 * - `override` 非空：必须是已安装的笔记类型名；不存在或字段不全都报可行动错误。
 * - `override` 为空：按内置 profile 的字段形状筛出候选，名称正则 / 版本号高者优先。
 * - `override` 恰好是历史默认值且该模型已不在 Anki 里：视同未设置，走自动发现。
 */
export async function discoverEggrollsModel(url: string, override = ''): Promise<DiscoveredEggrollsModel> {
  const modelNames = await listModelNames(url);
  const wanted = override.trim();

  if (wanted) {
    if (!modelNames.includes(wanted)) {
      throw new AnkiTargetError(
        `Anki 中找不到笔记类型「${wanted}」。请在设置中选择内置模板或配置字段映射，` +
          `或留空以自动识别。内置支持：${builtinProfileHint()}；` +
          `当前可用：${formatModelCandidates(modelNames)}`,
        'anki_model_not_found',
        { noteType: wanted }
      );
    }

    const fieldNames = await getModelFieldNames(url, wanted);
    const profile = matchProfile(wanted, fieldNames, undefined) ?? findBuiltinProfileForFields(fieldNames);
    const missing = profile ? getMissingProfileFields(profile, fieldNames) : [];
    if (!profile || missing.length > 0) {
      throw new AnkiTargetError(
        `笔记类型「${wanted}」不符合内置模板映射${missing.length > 0 ? `（缺字段：${missing.join('、')}）` : ''}。` +
          `请在设置中选择内置模板或配置字段映射。内置支持：${builtinProfileHint()}；` +
          `当前可用：${formatModelCandidates(modelNames)}`,
        'anki_profile_invalid'
      );
    }
    return { modelName: wanted, fieldNames, profile };
  }

  const candidates: Array<DiscoveredEggrollsModel & { score: number }> = [];
  for (const modelName of modelNames) {
    let fieldNames: string[];
    try {
      fieldNames = await getModelFieldNames(url, modelName);
    } catch {
      // 查询期间被删除 / 改名：跳过，不影响其它候选。
      continue;
    }

    const profile = matchProfile(modelName, fieldNames, undefined);
    if (!profile || !profileFullyResolved(profile, fieldNames)) {
      continue;
    }

    candidates.push({
      modelName,
      fieldNames,
      profile,
      score: scoreProfileMatch(profile, modelName, fieldNames) ?? 0
    });
  }

  if (candidates.length === 0) {
    throw new AnkiTargetError(
      `未找到可识别的内置笔记类型。请在设置中选择内置模板或配置字段映射。` +
        `内置支持：${builtinProfileHint()}；当前可用：${formatModelCandidates(modelNames)}`,
      'anki_builtin_profile_not_found'
    );
  }

  candidates.sort((a, b) => b.score - a.score || a.modelName.localeCompare(b.modelName));
  const best = candidates[0];
  return { modelName: best.modelName, fieldNames: best.fieldNames, profile: best.profile };
}

/** 把制卡 payload 投影成 profile 引擎的数据形状（分词必须与原文同源同序）。 */
function toFieldData(
  payload: AnkiCardPayload,
  audioFilename: string,
  fieldNames: string[] | undefined,
  slotIndex = 0,
  templateCapabilities?: AnkiTemplateCapabilities,
  imageFilename = '',
  wordAudioFilename = '',
  definitionText = ''
): AnkiFieldData {
  return {
    baseForm: payload.baseForm,
    reading: payload.reading,
    ...(payload.pos ? { pos: payload.pos } : {}),
    ...(payload.sourceTitle ? { sourceTitle: payload.sourceTitle } : {}),
    selectedLines: payload.selectedLines as AnkiLyricLine[],
    ...(audioFilename ? { audioFilename } : {}),
    ...(wordAudioFilename ? { wordAudioFilename } : {}),
    ...(imageFilename ? { imageFilename } : {}),
    ...(fieldNames ? { fieldNames } : {}),
    slotIndex,
    ...(templateCapabilities ? { templateCapabilities } : {}),
    ...(definitionText.trim() ? { definition: definitionText.trim() } : {}),
    ...(payload.paragraphDraft ? { paragraphDraft: payload.paragraphDraft } : {})
  };
}

/** 直接调用 addNewNote 时的新词缺释义软警告；submitAnkiCard 对新词改为拒绝写入。 */
function definitionWarnings(profile: AnkiNoteTypeProfile, fields: Record<string, string>): string[] {
  const field = profile.extras?.definitionField;
  if (!field || !(field in fields)) {
    return [];
  }
  return fields[field].trim() ? [] : [WARNING_NEW_WORD_WITHOUT_DEFINITION(field)];
}

/** 去重查询：缺省用内置 profile 的去重字段（5mdld = `VocabKanji`）。 */
export async function findDuplicateNote(
  url: string,
  deckName: string,
  baseForm: string,
  noteType: string
): Promise<DuplicateNoteInfo | null> {
  const profile = getBuiltinEggrollsProfile();
  const duplicate = await findDuplicateByField(
    url,
    deckName,
    noteType,
    resolveDuplicateMatchField(profile),
    baseForm,
    profile.duplicate?.scope ?? 'deck'
  );
  if (!duplicate) {
    return null;
  }

  const sentenceFields = profile.roles.sentence
    ? 'fields' in profile.roles.sentence
      ? (profile.roles.sentence.fields ?? [])
      : profile.roles.sentence.field
        ? [profile.roles.sentence.field]
        : []
    : [];

  return {
    noteId: duplicate.noteId,
    existingSentences: sentenceFields[0] ? (duplicate.fields[sentenceFields[0]] ?? '') : ''
  };
}

export async function addNewNote(
  url: string,
  payload: AnkiCardPayload,
  audioFilename: string,
  model: DiscoveredEggrollsModel | { modelName: string; fieldNames: string[] },
  imageFilename = '',
  wordAudioFilename = ''
): Promise<{ noteId: number; warnings: string[] }> {
  const profile =
    ('profile' in model ? model.profile : undefined) ??
    findBuiltinProfileForFields(model.fieldNames) ??
    getBuiltinEggrollsProfile();
  const templateCapabilities = await getModelTemplateCapabilities(url, model.modelName);
  const built = buildFields(
    profile,
    toFieldData(
      payload,
      audioFilename,
      model.fieldNames,
      0,
      templateCapabilities,
      imageFilename,
      wordAudioFilename,
      payload.wordDefinition ?? ''
    )
  );
  const warnings = [...built.warnings, ...definitionWarnings(profile, built.fields)];

  const noteId = await addNoteWithProfile({
    url,
    deckName: payload.deckName,
    modelName: model.modelName,
    profile,
    fields: built.fields
  });

  return { noteId, warnings };
}

export async function appendToExistingNote(
  url: string,
  noteId: number,
  payload: AnkiCardPayload,
  audioFilename: string,
  imageFilename = ''
): Promise<string[]> {
  return appendToExistingNoteByProfile(
    url,
    noteId,
    getBuiltinEggrollsProfile(),
    toFieldData(payload, audioFilename, undefined, 0, undefined, imageFilename)
  );
}

/** 解析本次制卡的目标：显式 profile，或按字段形状自动发现内置 profile。 */
async function resolveAnkiTarget(
  payload: Pick<AnkiCardPayload, 'ankiConnectUrl' | 'noteType' | 'profile'>
): Promise<DiscoveredEggrollsModel> {
  if (!payload.profile) {
    return discoverEggrollsModel(payload.ankiConnectUrl, payload.noteType);
  }

  const validated = validateAnkiProfile(payload.profile);
  if (!validated.ok) {
    throw new AnkiTargetError(`字段映射配置无效：${validated.errors.join('；')}`, 'anki_profile_invalid');
  }
  const modelName = payload.noteType.trim();
  if (!modelName) {
    throw new AnkiTargetError(
      '已配置字段映射，但未指定笔记类型，请在设置中选择或填写笔记类型',
      'anki_note_type_missing'
    );
  }

  const modelNames = await listModelNames(payload.ankiConnectUrl);
  if (!modelNames.includes(modelName)) {
    throw new AnkiTargetError(
      `Anki 中找不到笔记类型「${modelName}」，请在设置中刷新列表后重选。` +
        `当前可用：${formatModelCandidates(modelNames)}`,
      'anki_model_not_found',
      { noteType: modelName }
    );
  }

  const fieldNames = await getModelFieldNames(payload.ankiConnectUrl, modelName);
  return { modelName, fieldNames, profile: validated.profile };
}

/** 弹窗预查：只读判断目标牌组是否已有同词笔记，以及 append 时是否还有空例句槽。 */
export async function lookupAnkiWord(request: AnkiWordLookupRequest): Promise<AnkiWordLookupResult> {
  const baseForm = request.baseForm.trim();
  const ankiConnectUrl = request.ankiConnectUrl.trim();
  const deckName = request.deckName.trim();
  const noteType = request.noteType.trim();
  if (!baseForm || !ankiConnectUrl) {
    return { status: 'error', message: '缺少查询 Anki 单词所需的参数', existing: null };
  }
  if (!deckName) {
    return { status: 'error', message: '请先选择或填写目标牌组', existing: null };
  }
  const available = await checkAnkiAvailable(ankiConnectUrl);
  if (!available) {
    return {
      status: 'error',
      message: '无法连接到 Anki，请确保 Anki 正在运行且已安装 AnkiConnect 插件',
      existing: null
    };
  }

  let target: DiscoveredEggrollsModel;
  try {
    target = await resolveAnkiTarget({
      ankiConnectUrl,
      noteType,
      ...(request.profile ? { profile: request.profile } : {})
    });
  } catch (targetError) {
    return {
      status: 'error',
      message: targetError instanceof Error ? targetError.message : '未找到可用的 Anki 笔记类型',
      ...(targetError instanceof AnkiTargetError
        ? { code: targetError.code, ...(targetError.params ? { params: targetError.params } : {}) }
        : {}),
      existing: null
    };
  }

  const policy = target.profile.duplicate?.policy ?? 'skip';
  const matchField = resolveDuplicateMatchField(target.profile);
  if (!matchField || !target.fieldNames.includes(matchField)) {
    return {
      status: 'error',
      code: 'anki_profile_invalid',
      message: `去重字段「${matchField || '未配置'}」不在笔记类型「${target.modelName}」中，无法检查同词笔记`,
      existing: null
    };
  }

  let duplicate: DuplicateNote | null;
  try {
    duplicate = await findDuplicateByField(
      ankiConnectUrl,
      deckName,
      target.modelName,
      matchField,
      baseForm,
      target.profile.duplicate?.scope ?? 'deck'
    );
  } catch (lookupErr) {
    const detail = lookupErr instanceof Error ? lookupErr.message : '未知错误';
    return {
      status: 'error',
      code: 'anki_duplicate_lookup_failed',
      message: `查询已有 Anki 笔记失败，无法确认是否已有同词卡片：${detail}`,
      params: { detail },
      existing: null
    };
  }

  if (!duplicate) {
    return {
      status: 'ok',
      modelName: target.modelName,
      duplicatePolicy: policy,
      existing: null
    };
  }

  const slots = getRoleSlots(target.profile.roles.sentence);
  let emptySlotIndex: number | null = null;
  let emptySlotCount = 0;
  for (let index = 0; index < slots.length; index += 1) {
    if ((duplicate.fields[slots[index]] ?? '').trim()) {
      continue;
    }
    if (emptySlotIndex === null) {
      emptySlotIndex = index;
    }
    emptySlotCount += 1;
  }

  return {
    status: 'ok',
    modelName: target.modelName,
    duplicatePolicy: policy,
    existing: {
      noteId: duplicate.noteId,
      matchField,
      emptySlotIndex,
      emptySlotCount,
      slotCount: slots.length
    }
  };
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
    throw new Error('例句音频文件不可访问（源文件可能已被移动或删除），请重新扫描曲库后重试');
  }
  await fs.mkdir(outputDir, { recursive: true });

  const outputPath = path.join(outputDir, filename);
  // 与影子跟读的片段逐秒一致：调用方已按 `getDisplayLineEndTime` 算好起止，切片侧不再加 padding。
  const duration = endSec - startSec;
  if (!(duration > 0)) {
    throw new Error('音频片段时长无效：结束时间必须晚于开始时间');
  }

  const executablePath = await resolveFfmpegExecutable();

  // 播放有效增益（主控 × 歌曲补偿，已钳位 0..1）作为线性系数交给 ffmpeg `volume`；
  // 1 = 不加滤镜。gain ≤ 1 不会放大，因此不存在编码削波。
  await runFfmpegAudioSlice({
    inputPath: audioFilePath,
    outputPath,
    startSec,
    durationSec: duration,
    volumeGain: songVolumeGain,
    executablePath
  });
  return outputPath;
}

export async function extractVideoStill(
  videoFilePath: string,
  timeSec: number,
  outputDir: string,
  filename: string
): Promise<string> {
  try {
    await fs.access(videoFilePath);
  } catch {
    throw new Error('视频文件不可访问（可能已被移动或删除），请重新扫描曲库后重试');
  }
  await fs.mkdir(outputDir, { recursive: true });

  const outputPath = path.join(outputDir, filename);
  const executablePath = await resolveFfmpegExecutable();
  await runFfmpegVideoStill({
    inputPath: videoFilePath,
    outputPath,
    timeSec,
    executablePath
  });
  return outputPath;
}

export { storeMediaFile };

/** best-effort 回滚已登记的媒体：失败只记日志，不掩盖上层错误。 */
async function deleteMediaFileBestEffort(url: string, filename: string): Promise<void> {
  try {
    await deleteMediaFile(url, filename);
  } catch (error) {
    console.warn(`删除 Anki 媒体失败（${filename}）:`, error instanceof Error ? error.message : error);
  }
}

async function deleteMediaFilesBestEffort(url: string, filenames: readonly string[]): Promise<void> {
  for (const filename of [...filenames].reverse()) {
    await deleteMediaFileBestEffort(url, filename);
  }
}

function ankiError(code: string, message: string, params?: Record<string, string | number>): AnkiSubmitResult {
  return { status: 'error', code, message, ...(params ? { params } : {}) };
}

/** 单词音频文件名扩展名跟随 TTS 实际 MIME。 */
function extensionForTtsMime(mimeType: string): string {
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  if (normalized === 'audio/wav' || normalized === 'audio/x-wav' || normalized === 'audio/wave') {
    return '.wav';
  }
  return '.mp3';
}

function withWarnings(result: AnkiSubmitResult, warnings: string[]): AnkiSubmitResult {
  return warnings.length > 0 ? { ...result, warnings } : result;
}

export async function submitAnkiCard(
  payload: AnkiCardPayload,
  context: AnkiCardSubmitContext = {}
): Promise<AnkiSubmitResult> {
  const available = await checkAnkiAvailable(payload.ankiConnectUrl);
  if (!available) {
    return {
      status: 'error',
      message: '无法连接到 Anki，请确保 Anki 正在运行且已安装 AnkiConnect 插件'
    };
  }

  const isVideoEntry = isVideoSongId(payload.songId);
  const wantsStill = payload.videoStillTimeSec !== undefined;
  const stillTimeSec = payload.videoStillTimeSec;
  const shouldSliceSongAudio = !isVideoEntry && !context.skipSentenceAudio;
  const localVideoPath = context.videoSource?.kind === 'local' ? context.videoSource.path : '';

  if (isVideoEntry && (isWebDavVideoSongId(payload.songId) || context.videoSource?.kind === 'webdav')) {
    return ankiError('anki_video_remote_unsupported', 'WebDAV 远程视频暂不支持制卡，请改用本地视频或音频条目');
  }

  if (wantsStill) {
    if (!isVideoEntry) {
      return ankiError('anki_video_still_requires_video', '只有本地视频条目可以附带视频截图');
    }
    if (typeof stillTimeSec !== 'number' || !Number.isFinite(stillTimeSec) || stillTimeSec < 0) {
      return ankiError('anki_video_still_time_invalid', '视频截图时间无效：必须是非负有限秒数');
    }
  }
  if (isVideoEntry && !localVideoPath.trim()) {
    return ankiError('anki_video_source_unavailable', '未找到该本地视频文件，请重新扫描曲库后重试');
  }
  const audioSourcePath = isVideoEntry ? localVideoPath : payload.audioFilePath;
  if (shouldSliceSongAudio && !audioSourcePath) {
    return ankiError('anki_audio_unavailable', '未找到可用的歌曲音频文件，请确认音频条目已完成索引');
  }
  if (shouldSliceSongAudio && !(payload.songVolumeGain > 0)) {
    return ankiError('anki_volume_muted', '当前应用音量为 0，请调高底栏音量后再制卡');
  }

  // 先做纯元数据操作（发现 / 校验 / 去重），再做不可逆的媒体写入。
  // 模型缺失或 profile 与实时模型不一致时在这里就返回可行动错误 —— 绝不 createModel 造伪模板。
  let target: DiscoveredEggrollsModel;
  try {
    target = await resolveAnkiTarget(payload);
  } catch (targetError) {
    return {
      status: 'error',
      message: targetError instanceof Error ? targetError.message : '未找到可用的 Anki 笔记类型',
      ...(targetError instanceof AnkiTargetError
        ? { code: targetError.code, ...(targetError.params ? { params: targetError.params } : {}) }
        : {})
    };
  }

  // 旧自定义副本（如为截图改过模板的 5mdld）可能缺少 wordAudio 映射：
  // 实时模型匹配内置形状时只补充缺失映射，不动既有模板与已有 wordAudio 角色。
  const builtinForModel =
    findBuiltinProfileForFields(target.fieldNames) ?? matchProfile(target.modelName, target.fieldNames, undefined);
  const profileWithWordAudio = withBuiltinWordAudioMapping(target.profile, builtinForModel, target.fieldNames);
  if (profileWithWordAudio !== target.profile) {
    target = { ...target, profile: profileWithWordAudio };
  }

  // 每次提交前用实时模型重校验，防止设置页校验后模型被改（字段漂移不静默写）。
  const validation = await validateProfileAgainstModel(payload.ankiConnectUrl, target.profile, target.modelName);
  if (!validation.ok) {
    return {
      status: 'error',
      code: 'anki_profile_invalid',
      message: `笔记类型「${target.modelName}」校验未通过：${validation.warnings.join('；')}`
    };
  }

  const policy = target.profile.duplicate?.policy ?? 'skip';
  const matchField = resolveDuplicateMatchField(target.profile);
  let duplicate: DuplicateNote | null = null;
  if (policy !== 'allow') {
    try {
      duplicate = await findDuplicateByField(
        payload.ankiConnectUrl,
        payload.deckName,
        target.modelName,
        matchField,
        payload.baseForm,
        target.profile.duplicate?.scope ?? 'deck'
      );
    } catch (lookupErr) {
      const detail = lookupErr instanceof Error ? lookupErr.message : '未知错误';
      return ankiError(
        'anki_duplicate_lookup_failed',
        `查询已有 Anki 笔记失败，无法确认是否已有同词卡片，已取消写入：${detail}`,
        { detail }
      );
    }
  }

  if (policy === 'skip' && duplicate) {
    return {
      status: 'skipped',
      code: 'skipped',
      params: { matchField, word: payload.baseForm, noteType: target.modelName },
      message: `已存在同词笔记（${matchField}：${payload.baseForm}，笔记类型：${target.modelName}），按设置未新建`,
      noteId: duplicate.noteId
    };
  }

  const isAppend = Boolean(duplicate && policy === 'append');
  let appendSlotIndex: number | null = null;
  if (isAppend && duplicate) {
    const sentenceSlots = getSentenceSlotCount(target.profile);
    if (sentenceSlots === 0) {
      return { status: 'error', message: '该 profile 没有映射 sentence 角色，无法追加例句' };
    }
    const availableSlot = findAvailableSentenceSlotIndex(target.profile, duplicate.fields);
    if (availableSlot === -1) {
      return { status: 'error', message: `该笔记的 ${sentenceSlots} 个例句槽已满，无法继续追加` };
    }
    appendSlotIndex = availableSlot;
    const conflictField = getAppendSlotWordAudioConflict(target.profile, appendSlotIndex);
    if (conflictField) {
      return ankiError(
        ANKI_ERROR_WORD_AUDIO_FIELD_CONFLICT,
        `例句槽字段「${conflictField}」与单词音频字段冲突：请将单词音频映射到独立字段或取消该槽的冲突后重试`
      );
    }
  }

  // 新词卡必须带词典释义：目标 profile 声明的释义字段须真实存在且本次拿到释义。
  // 追加/跳过已有笔记不触碰原词释义；不能用空字符串静默建出缺义项的新词卡。
  const definitionField = target.profile.extras?.definitionField;
  let definitionText = '';
  if (!isAppend && definitionField) {
    if (!target.fieldNames.includes(definitionField)) {
      return ankiError(
        'anki_word_definition_unavailable',
        `当前笔记类型缺少单词释义字段「${definitionField}」，无法创建带释义的新词卡。请检查 Anki 字段映射后重试`
      );
    }
    definitionText = (payload.wordDefinition ?? '').trim();
    if (!definitionText) {
      return ankiError(
        'anki_word_definition_unavailable',
        '新建单词卡需要单词释义。请填写弹窗中的单词释义，或从 Yomitan 复制后重试；给已有单词追加例句不受影响'
      );
    }
  }

  const destinationSlot = appendSlotIndex ?? 0;
  let videoAudioMapped = false;
  if (isVideoEntry) {
    // 按实际写入规则检查这次是否有字段可引用音频，避免在仅配置文字/图片的模板中留下孤立媒体。
    const probe = 'sakurauta-audio-mapping-check.mp3';
    const { fields } = buildFields(target.profile, toFieldData(payload, probe, target.fieldNames, destinationSlot));
    const writableFields = isAppend ? pickSlotFields(target.profile, fields, destinationSlot) : fields;
    videoAudioMapped = Object.values(writableFields).some((value) => value.includes(`[sound:${probe}]`));
    if (videoAudioMapped && !(payload.songVolumeGain > 0)) {
      return ankiError('anki_volume_muted', '当前应用音量为 0，请调高底栏音量后再制卡');
    }
  }
  const mediaWarnings = isVideoEntry && !videoAudioMapped ? ['anki_video_audio_mapping_missing'] : [];

  if (wantsStill) {
    const capability = validation.imageCapability;
    if (!capability || capability.configuredFields.length === 0) {
      return ankiError(
        'anki_video_still_mapping_missing',
        '当前笔记类型没有配置可显示的图片字段：请在「设置 → Anki → 编辑字段与内容」中为 HTML 字段添加 {image}；复制 5mdld 后可在对应的 SentDef 槽位模板中组合 {translation}<br>{image}'
      );
    }
    if (capability.renderableFields.length === 0) {
      return ankiError(
        'anki_video_still_unrenderable',
        '图片字段未出现在卡片模板、会被 {{text:...}} 剥离，或当前无法校验；请检查字段与模板映射'
      );
    }
    const usableImageFields = getImageFieldsForSlot(
      target.profile,
      capability.renderableFields,
      isAppend ? 'append' : 'new',
      destinationSlot
    );
    if (usableImageFields.length === 0) {
      return ankiError(
        isAppend ? 'anki_video_still_not_appendable' : 'anki_video_still_unrenderable',
        isAppend
          ? '当前追加槽位没有可渲染的图片字段：请为各例句槽配置对应的 {image} 模板，或取消附图'
          : '当前新建槽位没有可渲染的图片字段：请检查 image 角色槽位与 {image} 模板'
      );
    }
  }

  // 仅新建笔记且存在真实可播放的单词音频字段时才合成：
  // 追加 / 跳过 / 缺映射都不触发 TTS，也不产生额外媒体。
  const wantsWordAudio =
    payload.wordAudio !== undefined && !isAppend && (validation.wordAudioCapability?.playableFields.length ?? 0) > 0;
  let wordAudioBytes: Uint8Array | null = null;
  let wordAudioMimeType = '';
  let wordAudioWarning: string | null = null;

  if (wantsWordAudio && payload.wordAudio) {
    try {
      const synthesize: (language: TtsLanguage, text: string) => Promise<{ data: Uint8Array; mimeType: string }> =
        context.synthesizeWordAudio ?? ((language, text) => speakAnkiWord(language, text));
      const synthesized = await synthesize(payload.wordAudio.language, payload.wordAudio.text);
      wordAudioBytes = synthesized.data;
      wordAudioMimeType = synthesized.mimeType;
    } catch (wordErr) {
      if (wordErr instanceof AnkiVoicevoxOfflineError) {
        return ankiError(
          ANKI_ERROR_WORD_VOICEVOX_OFFLINE,
          'VOICEVOX 未启动或未连接：请启动 VOICEVOX 后重试，或取消勾选单词音频'
        );
      }
      wordAudioWarning = ANKI_WARNING_WORD_AUDIO_UNAVAILABLE;
    }
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'okashi-anki-'));
  try {
    const audioMediaName = `su_aud_${randomUUID()}.mp3`;
    const imageMediaName = `su_img_${randomUUID()}.jpg`;
    let slicedAudioPath: string | null = null;
    let extractedStillPath: string | null = null;

    if (shouldSliceSongAudio || videoAudioMapped) {
      try {
        const slice = context.sliceSentenceAudio ?? sliceAudio;
        slicedAudioPath = await slice(
          audioSourcePath,
          payload.audioStartSec,
          payload.audioEndSec,
          tempDir,
          audioMediaName,
          payload.songVolumeGain
        );
      } catch (audioErr) {
        const audioMsg = audioErr instanceof Error ? audioErr.message : '音频切片失败';
        if (isVideoEntry) {
          return ankiError('anki_video_audio_failed', `无法截取视频音轨：${audioMsg}`, { detail: audioMsg });
        }
        return { status: 'error', message: audioMsg };
      }
    }
    if (wantsStill) {
      try {
        const capture =
          context.captureVideoStill ??
          ((input: { videoFilePath: string; timeSec: number; outputDir: string; filename: string }) =>
            extractVideoStill(input.videoFilePath, input.timeSec, input.outputDir, input.filename));
        extractedStillPath = await capture({
          videoFilePath: localVideoPath,
          timeSec: stillTimeSec as number,
          outputDir: tempDir,
          filename: imageMediaName
        });
      } catch (stillErr) {
        const detail = stillErr instanceof Error ? stillErr.message : '视频截图失败';
        return ankiError('anki_video_still_failed', detail, { detail });
      }
    }

    const storedMedia: string[] = [];
    let audioFilename = '';
    let imageFilename = '';
    let wordAudioFilename = '';

    if (slicedAudioPath) {
      try {
        const bytes = await fs.readFile(slicedAudioPath);
        audioFilename = (await storeMediaFile(payload.ankiConnectUrl, audioMediaName, bytes)) || audioMediaName;
        storedMedia.push(audioFilename);
      } catch (mediaErr) {
        const mediaMsg = mediaErr instanceof Error ? mediaErr.message : '未知错误';
        await deleteMediaFilesBestEffort(payload.ankiConnectUrl, storedMedia);
        return {
          status: 'error',
          code: 'anki_media_store_failed',
          message: `保存音频到 Anki 媒体库失败: ${mediaMsg}`
        };
      }
    }

    if (extractedStillPath) {
      try {
        const bytes = await fs.readFile(extractedStillPath);
        imageFilename = (await storeMediaFile(payload.ankiConnectUrl, imageMediaName, bytes)) || imageMediaName;
        storedMedia.push(imageFilename);
      } catch (mediaErr) {
        const mediaMsg = mediaErr instanceof Error ? mediaErr.message : '未知错误';
        await deleteMediaFilesBestEffort(payload.ankiConnectUrl, storedMedia);
        return ankiError('anki_image_store_failed', `保存图片到 Anki 媒体库失败: ${mediaMsg}`, {
          detail: mediaMsg
        });
      }
    }

    if (wordAudioBytes) {
      const wordAudioMediaName = `su_word_${randomUUID()}${extensionForTtsMime(wordAudioMimeType)}`;
      try {
        const storedName = await storeMediaFile(
          payload.ankiConnectUrl,
          wordAudioMediaName,
          Buffer.from(wordAudioBytes)
        );
        wordAudioFilename = storedName || wordAudioMediaName;
        storedMedia.push(wordAudioFilename);
      } catch (mediaErr) {
        // 单词音频是附加媒体：登记失败不阻断原卡，也不回滚已有例句音频 / 图片。
        wordAudioWarning = ANKI_WARNING_WORD_AUDIO_UNAVAILABLE;
        console.warn(
          '保存单词音频到 Anki 媒体库失败，继续制卡:',
          mediaErr instanceof Error ? mediaErr.message : mediaErr
        );
      }
    }

    const fieldData = toFieldData(
      payload,
      audioFilename,
      target.fieldNames,
      destinationSlot,
      validation.templateCapabilities,
      imageFilename,
      wordAudioFilename,
      definitionText
    );

    let result: AnkiSubmitResult;
    try {
      if (isAppend && duplicate) {
        const warnings = await appendToExistingNoteByProfile(
          payload.ankiConnectUrl,
          duplicate.noteId,
          target.profile,
          fieldData
        );
        result = withWarnings(
          {
            status: 'appended',
            code: 'appended',
            params: { matchField, word: payload.baseForm, noteType: target.modelName },
            message: `已追加例句到已有笔记（${matchField}：${payload.baseForm}，笔记类型：${target.modelName}）`,
            noteId: duplicate.noteId
          },
          [...validation.warnings, ...warnings, ...mediaWarnings, ...(wordAudioWarning ? [wordAudioWarning] : [])]
        );
      } else {
        const built = buildFields(target.profile, fieldData);
        if (imageFilename) {
          const expectedImageTag = `<img src="${escapeHtml(imageFilename)}">`;
          if (!Object.values(built.fields).some((value) => value.includes(expectedImageTag))) {
            throw new Error('当前新建槽位没有可渲染的图片字段，已取消写入');
          }
        }
        const warnings = [
          ...validation.warnings,
          ...built.warnings,
          ...definitionWarnings(target.profile, built.fields),
          ...mediaWarnings,
          ...(wordAudioWarning ? [wordAudioWarning] : [])
        ];
        const noteId = await addNoteWithProfile({
          url: payload.ankiConnectUrl,
          deckName: payload.deckName,
          modelName: target.modelName,
          profile: target.profile,
          fields: built.fields
        });
        result = withWarnings(
          {
            status: 'added',
            code: 'added',
            params: { matchField, word: payload.baseForm, noteType: target.modelName },
            message: `已创建新笔记（${matchField}：${payload.baseForm}，笔记类型：${target.modelName}）`,
            noteId
          },
          warnings
        );
      }
    } catch (writeErr) {
      // 媒体已入库但卡片没写成：回滚本次创建的全部媒体，避免孤儿文件。
      await deleteMediaFilesBestEffort(payload.ankiConnectUrl, storedMedia);
      throw writeErr;
    }

    if (payload.syncAfterAdd) {
      const syncWarning = await syncAfterAdd(payload.ankiConnectUrl);
      if (syncWarning) {
        result = { ...result, warnings: [...(result.warnings ?? []), syncWarning] };
      }
    }

    return result;
  } finally {
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch (cleanupErr) {
      console.warn('清理 Anki 切片临时目录失败:', cleanupErr instanceof Error ? cleanupErr.message : cleanupErr);
    }
  }
}
