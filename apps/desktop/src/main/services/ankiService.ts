import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { resolveFfmpegExecutable } from './ffmpegAssets.js';
import { runFfmpegAudioSlice } from './ffmpegSlicer.js';
import type { AnkiCardPayload, AnkiLyricLine, AnkiSubmitResult, DuplicateNoteInfo } from '@shared/types/anki.js';
import { validateAnkiProfile, type AnkiNoteTypeProfile } from '@shared/types/ankiProfile.js';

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
  getBuiltinEggrollsProfile,
  getBuiltinProfiles,
  getMissingProfileFields,
  matchProfile,
  profileFullyResolved,
  resolveDuplicateMatchField,
  scoreProfileMatch,
  syncAfterAdd,
  validateProfileAgainstModel,
  type AnkiFieldData
} from './ankiProfileService.js';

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
  slotIndex = 0
): AnkiFieldData {
  return {
    baseForm: payload.baseForm,
    reading: payload.reading,
    ...(payload.pos ? { pos: payload.pos } : {}),
    ...(payload.sourceTitle ? { sourceTitle: payload.sourceTitle } : {}),
    selectedLines: payload.selectedLines as AnkiLyricLine[],
    ...(audioFilename ? { audioFilename } : {}),
    ...(fieldNames ? { fieldNames } : {}),
    slotIndex
  };
}

/** 新词未带释义：profile 声明了 `extras.definitionField` 且该字段为空时提示（5mdld 文案不变）。 */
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
  model: DiscoveredEggrollsModel | { modelName: string; fieldNames: string[] }
): Promise<{ noteId: number; warnings: string[] }> {
  const profile =
    ('profile' in model ? model.profile : undefined) ??
    findBuiltinProfileForFields(model.fieldNames) ??
    getBuiltinEggrollsProfile();
  const built = buildFields(profile, toFieldData(payload, audioFilename, model.fieldNames, 0));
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
  audioFilename: string
): Promise<string[]> {
  return appendToExistingNoteByProfile(
    url,
    noteId,
    getBuiltinEggrollsProfile(),
    toFieldData(payload, audioFilename, undefined, 0)
  );
}

/** 解析本次制卡的目标：显式 profile，或按字段形状自动发现内置 profile。 */
async function resolveAnkiTarget(payload: AnkiCardPayload): Promise<DiscoveredEggrollsModel> {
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

export { storeMediaFile };

/** best-effort 回滚已登记的媒体：失败只记日志，不掩盖上层错误。 */
async function deleteMediaFileBestEffort(url: string, filename: string): Promise<void> {
  try {
    await deleteMediaFile(url, filename);
  } catch (error) {
    console.warn(`删除 Anki 媒体失败（${filename}）:`, error instanceof Error ? error.message : error);
  }
}

function withWarnings(result: AnkiSubmitResult, warnings: string[]): AnkiSubmitResult {
  return warnings.length > 0 ? { ...result, warnings } : result;
}

export async function submitAnkiCard(payload: AnkiCardPayload): Promise<AnkiSubmitResult> {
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
      code: 'anki_audio_unavailable',
      message: '未找到可用的歌曲音频文件：视频条目暂不支持制卡；音频条目请确认已完成索引'
    };
  }

  // 所听即所得：导出电平 = 当前主控 × 歌曲补偿（audio.songVolume）。0 会导出整段静音，直接阻断。
  if (!(payload.songVolumeGain > 0)) {
    return {
      status: 'error',
      code: 'anki_volume_muted',
      message: '当前应用音量为 0，请调高底栏音量后再制卡'
    };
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
  const duplicate =
    policy === 'allow'
      ? null
      : await findDuplicateByField(
          payload.ankiConnectUrl,
          payload.deckName,
          target.modelName,
          matchField,
          payload.baseForm,
          target.profile.duplicate?.scope ?? 'deck'
        );

  if (policy === 'skip' && duplicate) {
    return {
      status: 'skipped',
      code: 'skipped',
      params: { matchField, word: payload.baseForm, noteType: target.modelName },
      message: `已存在同词笔记（${matchField}：${payload.baseForm}，笔记类型：${target.modelName}），按设置未新建`,
      noteId: duplicate.noteId
    };
  }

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
      return {
        status: 'error',
        code: 'anki_media_store_failed',
        message: `保存音频到 Anki 媒体库失败: ${mediaMsg}`
      };
    }

    let result: AnkiSubmitResult;
    try {
      if (duplicate && policy === 'append') {
        const warnings = await appendToExistingNoteByProfile(
          payload.ankiConnectUrl,
          duplicate.noteId,
          target.profile,
          toFieldData(payload, audioFilename, target.fieldNames, 0)
        );
        result = withWarnings(
          {
            status: 'appended',
            code: 'appended',
            params: { matchField, word: payload.baseForm, noteType: target.modelName },
            message: `已追加例句到已有笔记（${matchField}：${payload.baseForm}，笔记类型：${target.modelName}）`,
            noteId: duplicate.noteId
          },
          [...validation.warnings, ...warnings]
        );
      } else {
        const built = buildFields(target.profile, toFieldData(payload, audioFilename, target.fieldNames, 0));
        const warnings = [
          ...validation.warnings,
          ...built.warnings,
          ...definitionWarnings(target.profile, built.fields)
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
      // 媒体已入库但卡片没写成：回滚媒体，避免孤儿文件。
      await deleteMediaFileBestEffort(payload.ankiConnectUrl, audioFilename);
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
