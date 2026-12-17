import type { AnkiLyricLine, AnkiParagraphDraft } from '@shared/types/anki.js';
import {
  ANKI_SLOT_ROLES,
  ANKI_PROFILE_ROLES,
  DEFAULT_ANKI_PROFILE_TAGS,
  getConfiguredImageFields,
  getConfiguredWordAudioFields,
  getRoleSlots,
  getSentenceSlotCount,
  isAnkiSlotRole,
  isImageFieldAppendAligned,
  isImageSlotAligned,
  renderAnkiTemplate,
  templateHasMarker,
  validateAnkiProfile,
  type AnkiCatalog,
  type AnkiImageCapability,
  type AnkiNoteTypeProfile,
  type AnkiProfileRole,
  type AnkiProfileValidation,
  type AnkiTemplateCapabilities,
  type AnkiTemplateMarker
} from '@shared/types/ankiProfile.js';
import { joinSegmentTexts } from '@okashi/core';
import { buildAnkiSentenceText, escapeHtml, protectAnkiEnglishWordGaps, type AnkiHighlightSyntax } from '@okashi/nlp';

import builtinEggrollsProfile from './ankiProfiles/builtin/eggrolls-jlpt10k-v3.json' with { type: 'json' };
import {
  addNote,
  getModelFieldNames,
  getModelFieldsOnTemplates,
  getModelStyling,
  getModelTemplates,
  getNotesInfo,
  findNoteIds,
  listModelNames,
  readAnkiCatalog,
  syncCollection,
  updateNoteFields,
  type AnkiModelAnnotation,
  type AnkiModelTemplates,
  type AnkiNoteFields
} from './ankiConnectClient.js';

/**
 * Anki 笔记类型 profile 引擎：内置 registry / 匹配 / 只读校验 / 角色→字段组装 / 去重与追加。
 *
 * 边界（ADR-0038 决策 4 的同构约定）：
 * - 这里只做规则与整形，不处理 HTTP 状态码（那是 `ankiHandlers` 的事）；
 * - AnkiConnect 只经 `ankiConnectClient` 调用（单一 HTTP 实现）；
 * - **绝不**调用 `createModel` / `updateModelTemplates` / `updateModelStyling`：
 *   应用不创建、不修改用户的笔记类型 / 模板 / CSS / 字段。
 */

/** 内置 profile 的 JSON 源；新增内置 profile 只需在这里登记（另需通过 validator）。 */
const BUILTIN_PROFILE_SOURCES: readonly unknown[] = [builtinEggrollsProfile];

let builtinProfilesCache: AnkiNoteTypeProfile[] | null = null;

/** 内置 profile 列表（深拷贝：调用方可以安全地应用字段覆盖而不污染 registry）。 */
export function getBuiltinProfiles(): AnkiNoteTypeProfile[] {
  if (!builtinProfilesCache) {
    builtinProfilesCache = BUILTIN_PROFILE_SOURCES.map((source, index) => {
      const result = validateAnkiProfile(source);
      if (!result.ok) {
        throw new Error(`内置 Anki profile #${index} 无效：${result.errors.join('；')}`);
      }
      return result.profile;
    });
  }
  return builtinProfilesCache.map((profile) => structuredClone(profile));
}

/** 5mdld 内置 profile 的 id（发现 / 回归测试的定位点；不参与运行时分支判断）。 */
export const BUILTIN_EGGROLLS_PROFILE_ID = 'eggrolls-jlpt10k-v3';

function roleEntries(profile: AnkiNoteTypeProfile): Array<[AnkiProfileRole, string[]]> {
  const entries: Array<[AnkiProfileRole, string[]]> = [];
  for (const role of ANKI_PROFILE_ROLES) {
    const fields = getRoleSlots(profile.roles[role]);
    if (fields.length > 0) {
      entries.push([role, fields]);
    }
  }
  return entries;
}

/** profile 的角色映射里在实时模型中缺失的字段（用于发现阶段的完整性判据）。 */
export function getMissingProfileFields(profile: AnkiNoteTypeProfile, fieldNames: string[]): string[] {
  const present = new Set(fieldNames);
  const missing: string[] = [];
  for (const [role, roleFields] of roleEntries(profile)) {
    // 图片 / 词音频是可选的增量角色：模型缺这些字段不影响 profile 适用性。
    if (role === 'wordAudio' || role === 'image') {
      continue;
    }
    for (const field of roleFields) {
      if (!present.has(field) && !missing.includes(field)) {
        missing.push(field);
      }
    }
  }
  return missing;
}

function requiredFieldsOf(profile: AnkiNoteTypeProfile): string[] {
  return profile.match?.requiredFields ?? [];
}

function hasAllRequiredFields(profile: AnkiNoteTypeProfile, fieldNames: string[]): boolean {
  const required = requiredFieldsOf(profile);
  if (required.length === 0) {
    return false;
  }
  const present = new Set(fieldNames);
  return required.every((field) => present.has(field));
}

function modelNameMatches(profile: AnkiNoteTypeProfile, modelName: string): boolean {
  const pattern = profile.match?.modelName;
  if (!pattern) {
    return false;
  }
  try {
    return new RegExp(pattern).test(modelName);
  } catch {
    return false;
  }
}

/** 从名字里取版本号（正则第一个捕获组）：`v3.10` > `v3.5` > 无后缀。名称只参与排序。 */
function versionOf(profile: AnkiNoteTypeProfile, modelName: string): number {
  const pattern = profile.match?.modelName;
  if (!pattern) {
    return 0;
  }
  try {
    const matched = new RegExp(pattern).exec(modelName);
    const captured = matched?.[1];
    return captured && Number.isFinite(Number(captured)) ? Number(captured) : 0;
  } catch {
    return 0;
  }
}

function resolvedRoleCount(profile: AnkiNoteTypeProfile, fieldNames: string[]): number {
  const present = new Set(fieldNames);
  return roleEntries(profile).filter(([, roleFields]) => roleFields.every((field) => present.has(field))).length;
}

/**
 * profile 与模型的匹配分：能力判据 = `match.requiredFields` 全部存在；名字正则与版本号只影响排序。
 * 返回 `null` 表示这份 profile 不适用（缺能力字段 / 没写 requiredFields）。
 */
export function scoreProfileMatch(
  profile: AnkiNoteTypeProfile,
  modelName: string,
  fieldNames: string[]
): number | null {
  if (!hasAllRequiredFields(profile, fieldNames)) {
    return null;
  }

  // 名字命中权重高（同一模型只可能属于一个内置家族），角色完整度与版本号用于同族排序。
  return (
    (modelNameMatches(profile, modelName) ? 1000 : 0) +
    resolvedRoleCount(profile, fieldNames) * 10 +
    versionOf(profile, modelName)
  );
}

/**
 * 按 `requiredFields` + 名称正则选出最合适的 profile（不看实时模板/CSS —— 那是校验的职责）。
 * 字段漂移时仍可能返回 profile，由 `validateProfileAgainstModel` 报告未解决角色。
 */
export function matchProfile(
  modelName: string,
  fieldNames: string[],
  profiles?: AnkiNoteTypeProfile[]
): AnkiNoteTypeProfile | null {
  let best: { profile: AnkiNoteTypeProfile; score: number } | null = null;

  for (const profile of profiles ?? getBuiltinProfiles()) {
    const score = scoreProfileMatch(profile, modelName, fieldNames);
    if (score === null) {
      continue;
    }
    if (!best || score > best.score) {
      best = { profile, score };
    }
  }

  return best?.profile ?? null;
}

/** 内置 profile 中与给定字段形状最贴近的一份（用于没有显式 profile 的旧调用方）。 */
export function findBuiltinProfileForFields(fieldNames: string[]): AnkiNoteTypeProfile | null {
  const profiles = getBuiltinProfiles();
  let best: { profile: AnkiNoteTypeProfile; score: number } | null = null;
  for (const profile of profiles) {
    const score = scoreProfileMatch(profile, '', fieldNames);
    if (score === null) {
      continue;
    }
    if (!best || score > best.score) {
      best = { profile, score };
    }
  }
  return best?.profile ?? null;
}

/** 5mdld（内置）profile：旧调用方的兜底，保证没有显式 profile 时行为不变。 */
export function getBuiltinEggrollsProfile(): AnkiNoteTypeProfile {
  const profiles = getBuiltinProfiles();
  const found = profiles.find((profile) => profile.id === BUILTIN_EGGROLLS_PROFILE_ID);
  if (!found) {
    throw new Error(`内置 profile 缺失：${BUILTIN_EGGROLLS_PROFILE_ID}`);
  }
  return found;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 每个 profile 角色的字段解析结果：缺失的角色进 `unresolvedRoles`。 */
function resolveRoleFields(
  profile: AnkiNoteTypeProfile,
  fieldNames: string[]
): {
  resolved: Partial<Record<AnkiProfileRole, string[]>>;
  unresolved: AnkiProfileRole[];
} {
  const present = new Set(fieldNames);
  const resolved: Partial<Record<AnkiProfileRole, string[]>> = {};
  const unresolved: AnkiProfileRole[] = [];

  for (const [role, roleFields] of roleEntries(profile)) {
    if (roleFields.every((field) => present.has(field))) {
      resolved[role] = roleFields;
    } else {
      unresolved.push(role);
    }
  }

  return { resolved, unresolved };
}

/** 只读校验：模型存在 / 角色字段存在 / 字段在卡片上 / 模板过滤器 / `<b>` 样式 / 槽位一致。 */
export async function validateProfileAgainstModel(
  url: string,
  profile: AnkiNoteTypeProfile,
  modelName: string
): Promise<AnkiProfileValidation> {
  const warnings: string[] = [];
  const resolvedFields: Partial<Record<AnkiProfileRole, string[]>> = {};

  let modelNames: string[] | null = null;
  try {
    modelNames = await listModelNames(url);
  } catch (error) {
    warnings.push(`无法读取 Anki 笔记类型列表：${messageOf(error)}`);
  }

  if (modelNames && !modelNames.includes(modelName)) {
    return {
      ok: false,
      warnings: [...warnings, `Anki 中找不到笔记类型「${modelName}」`],
      unresolvedRoles: roleEntries(profile).map(([role]) => role),
      resolvedFields
    };
  }

  if (!modelNames) {
    // 连模型列表都读不到：不能假装校验通过（否则会拿未校验的字段名去写卡）。
    return {
      ok: false,
      warnings: [...warnings, `无法校验笔记类型「${modelName}」：Anki 未返回模型列表`],
      unresolvedRoles: roleEntries(profile).map(([role]) => role),
      resolvedFields
    };
  }

  let fieldNames: string[] = [];
  try {
    fieldNames = await getModelFieldNames(url, modelName);
  } catch (error) {
    return {
      ok: false,
      warnings: [...warnings, `无法读取笔记类型「${modelName}」的字段：${messageOf(error)}`],
      unresolvedRoles: roleEntries(profile).map(([role]) => role),
      resolvedFields
    };
  }

  const { resolved, unresolved } = resolveRoleFields(profile, fieldNames);
  Object.assign(resolvedFields, resolved);

  for (const role of unresolved) {
    const missing = getRoleSlots(profile.roles[role]).filter((field) => !new Set(fieldNames).has(field));
    warnings.push(`角色「${role}」映射的字段不在笔记类型「${modelName}」中：${missing.join('、')}（请重新映射）`);
  }

  const templateFields = Object.keys(profile.templates ?? {});
  for (const field of templateFields) {
    if (!fieldNames.includes(field)) {
      warnings.push(`模板字段「${field}」不在笔记类型「${modelName}」中，将被忽略`);
    }
  }
  if (
    templateFields.some((field) => (profile.templates?.[field] ?? '').includes('{sentenceFurigana}')) &&
    (!profile.highlight || profile.highlight.syntax === 'none')
  ) {
    warnings.push('模板使用 {sentenceFurigana}，但 profile 未配置高亮：只写注音/原文，不加目标词高亮');
  }

  const slotOwners = new Map<string, number>();
  for (const role of ANKI_SLOT_ROLES) {
    getRoleSlots(profile.roles[role]).forEach((field, index) => {
      const existing = slotOwners.get(field);
      if (existing !== undefined && existing !== index) {
        warnings.push(`字段「${field}」同时映射到多个例句槽位：追加时可能错位`);
      } else {
        slotOwners.set(field, index);
      }
    });
  }

  // 必填角色（word / sentence）缺字段 → 拒绝写入；可选角色缺字段只提示。
  const fatalRoles = unresolved.filter((role) => role === 'word' || role === 'sentence');
  let ok = fatalRoles.length === 0;

  if (profile.duplicate?.matchField && !fieldNames.includes(profile.duplicate.matchField)) {
    warnings.push(`去重字段「${profile.duplicate.matchField}」不在笔记类型「${modelName}」中，无法识别同词笔记`);
    if (profile.duplicate.policy === 'append' || profile.duplicate.policy === 'skip') {
      ok = false;
    }
  }

  for (const [key, field] of [
    ['posField', profile.extras?.posField],
    ['timestampField', profile.extras?.timestampField],
    ['definitionField', profile.extras?.definitionField]
  ] as const) {
    if (field && !fieldNames.includes(field)) {
      warnings.push(`extras.${key} 的字段「${field}」不在笔记类型「${modelName}」中，将不会写入`);
    }
  }

  // ── 模板过滤器 / 字段是否在卡片上（老版本 AnkiConnect 缺接口时跳过，不阻断制卡） ──
  let templateText: string | null = null;
  let templateCapabilities: AnkiTemplateCapabilities | undefined;
  let visibleFields: Set<string> | null = null;
  try {
    const templates = await getModelTemplates(url, modelName);
    templateCapabilities = detectTemplateCapabilities(templates);
    templateText = Object.values(templates ?? {})
      .map((template) => `${template?.Front ?? ''}\n${template?.Back ?? ''}`)
      .join('\n');
  } catch (error) {
    warnings.push(`无法读取笔记类型「${modelName}」的模板：${messageOf(error)}`);
  }

  if (templateText !== null) {
    if (/\{\{\s*cloze:/.test(templateText)) {
      warnings.push(`笔记类型「${modelName}」的模板使用 {{cloze:...}}：cloze 笔记类型暂不支持`);
      ok = false;
    }

    const roleFieldNames = new Set(roleEntries(profile).flatMap(([, fields]) => fields));
    for (const [role, roleFields] of roleEntries(profile)) {
      for (const field of roleFields) {
        if (new RegExp(`\\{\\{\\s*text:${escapeRegExp(field)}\\s*\\}\\}`).test(templateText)) {
          warnings.push(
            `模板对字段「${field}」使用 {{text:...}}：HTML 会被剥离，${role === 'sentenceReading' ? '注音与' : ''}目标词高亮不会显示`
          );
        }
      }
    }
    for (const field of templateFields) {
      if (roleFieldNames.has(field)) {
        continue;
      }
      if (new RegExp(`\\{\\{\\s*text:${escapeRegExp(field)}\\s*\\}\\}`).test(templateText)) {
        warnings.push(`模板对字段「${field}」使用 {{text:...}}：HTML 会被剥离，模板中的高亮/注音不会显示`);
      }
    }
    const definitionField = profile.extras?.definitionField;
    if (definitionField && new RegExp(`\\{\\{\\s*text:${escapeRegExp(definitionField)}\\s*\\}\\}`).test(templateText)) {
      warnings.push(`模板对释义字段「${definitionField}」使用 {{text:...}}：换行与 HTML 会被剥离`);
    }
  }

  try {
    const fieldsOnTemplates = await getModelFieldsOnTemplates(url, modelName);
    const visible = new Set<string>();
    for (const entry of Object.values(fieldsOnTemplates)) {
      for (const field of entry.questionFields) {
        visible.add(field);
      }
      for (const field of entry.answerFields) {
        visible.add(field);
      }
    }
    if (visible.size > 0) {
      const roleFieldNames = new Set(roleEntries(profile).flatMap(([, fields]) => fields));
      for (const [role, roleFields] of roleEntries(profile)) {
        for (const field of roleFields) {
          if (!visible.has(field)) {
            warnings.push(`角色「${role}」的字段「${field}」不在任何卡片模板上：写入后看不到`);
          }
        }
      }
      for (const field of templateFields) {
        if (!roleFieldNames.has(field) && !visible.has(field)) {
          warnings.push(`模板字段「${field}」不在任何卡片模板上：写入后看不到`);
        }
      }
      const definitionField = profile.extras?.definitionField;
      if (definitionField && !visible.has(definitionField)) {
        warnings.push(`释义字段「${definitionField}」不在任何卡片模板上：写入后看不到`);
      }
    }
    visibleFields = visible;
  } catch (error) {
    warnings.push(`无法读取笔记类型「${modelName}」的模板字段：${messageOf(error)}`);
  }

  try {
    const { css } = await getModelStyling(url, modelName);
    if (warnsAboutBoldStyling(css)) {
      warnings.push(
        '模板 CSS 可能重置 <b>/<strong> 的样式（font-weight / color）：目标词高亮可能不可见（不会修改用户 CSS）'
      );
    }
  } catch (error) {
    warnings.push(`无法读取笔记类型「${modelName}」的样式：${messageOf(error)}`);
  }

  // ── 槽位一致性 ──
  const sentenceSlots = getSentenceSlotCount(profile);
  const readingSlots = getRoleSlots(profile.roles.sentenceReading).length;
  if (readingSlots > 0 && readingSlots !== sentenceSlots) {
    warnings.push(`sentence 有 ${sentenceSlots} 个槽位，sentenceReading 有 ${readingSlots} 个：追加时会错位`);
  }
  if (profile.append) {
    if (profile.append.slots !== sentenceSlots) {
      warnings.push(`append.slots（${profile.append.slots}）与 sentence 槽位数量（${sentenceSlots}）不一致：不能追加`);
      if ((profile.duplicate?.policy ?? 'skip') === 'append') {
        ok = false;
      }
    }
  }

  const configuredImageFields = getConfiguredImageFields(profile);
  if (configuredImageFields.length > 0 && !isImageSlotAligned(profile)) {
    const imageSlots = getRoleSlots(profile.roles.image);
    if (imageSlots.length > 0) {
      warnings.push(
        `image 角色有 ${imageSlots.length} 个字段，sentence 有 ${sentenceSlots} 个槽位：截图仅可用于新建，追加时不能写入图片字段`
      );
    }
  }
  const imageTextStripped = new Set<string>();
  if (templateText !== null) {
    for (const field of configuredImageFields) {
      if (new RegExp(`\\{\\{\\s*text:${escapeRegExp(field)}\\s*\\}\\}`).test(templateText)) {
        imageTextStripped.add(field);
      }
    }
  }
  const renderableImageFields =
    templateText !== null && visibleFields !== null
      ? configuredImageFields.filter(
          (field) => fieldNames.includes(field) && visibleFields?.has(field) && !imageTextStripped.has(field)
        )
      : [];
  const imageCapability: AnkiImageCapability = {
    configuredFields: configuredImageFields,
    renderableFields: renderableImageFields,
    appendAligned: renderableImageFields.some((field) => isImageFieldAppendAligned(profile, field))
  };

  const configuredWordAudioFields = getConfiguredWordAudioFields(profile);
  const wordAudioTextStripped = new Set<string>();
  if (templateText !== null) {
    for (const field of configuredWordAudioFields) {
      if (new RegExp(`\\{\\{\\s*text:${escapeRegExp(field)}\\s*\\}\\}`).test(templateText)) {
        wordAudioTextStripped.add(field);
      }
    }
  }
  const playableWordAudioFields =
    templateText !== null && visibleFields !== null
      ? configuredWordAudioFields.filter(
          (field) => fieldNames.includes(field) && visibleFields?.has(field) && !wordAudioTextStripped.has(field)
        )
      : [];

  return {
    ok,
    warnings,
    unresolvedRoles: unresolved,
    resolvedFields,
    ...(templateCapabilities ? { templateCapabilities } : {}),
    imageCapability,
    wordAudioCapability: {
      configuredFields: configuredWordAudioFields,
      playableFields: playableWordAudioFields
    }
  };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * CSS 是否可能把 `<b>/<strong>` 重置掉：只做提示，绝不修改用户 CSS。
 *
 * 有专门给 `b/strong` 上色或加粗的规则时**不**报警（5mdld 的 `.SentFurigana b`
 * 就是这样工作的，虽然它同时把 `.card b` 的字重重置为 inherit）。
 */
function warnsAboutBoldStyling(css: string): boolean {
  if (!css) {
    return false;
  }

  let resets = false;
  let styled = false;

  for (const block of css.split('}')) {
    const [selectorPart, body = ''] = block.split('{');
    if (!selectorPart || !body) {
      continue;
    }
    if (!/(?:^|[\s,>+~(])(?:b|strong)(?=$|[\s,{.:>+~])/.test(selectorPart)) {
      continue;
    }

    const color = /color\s*:\s*([^;]+)/i.exec(body)?.[1]?.trim();
    const weight = /font-weight\s*:\s*([^;]+)/i.exec(body)?.[1]?.trim();

    if (color && !/^(?:inherit|unset|initial)$/i.test(color)) {
      styled = true;
    }
    if (weight && /^(?:bold|bolder|[7-9]00)$/i.test(weight)) {
      styled = true;
    }
    if (
      (color && /^(?:inherit|unset|initial)$/i.test(color)) ||
      (weight && /^(?:inherit|normal|lighter|unset|initial|[1-6]00)$/i.test(weight))
    ) {
      resets = true;
    }
  }

  return resets && !styled;
}

// ── 写入引擎：角色 → 字段 ──────────────────────────────────────────────────

export const WARNING_TARGET_NOT_HIGHLIGHTED = '未在例句中找到目标词，已出卡但未高亮';

/** 组装字段所需的数据（main 内部形状；`selectedLines` 与制卡 payload 同源）。 */
export interface AnkiFieldData {
  baseForm: string;
  reading?: string;
  pos?: string;
  selectedLines: AnkiLyricLine[];
  /** 可选：完整 Suta 段落的原文快照与整段意思；原文与源行不一致时不复用源分词。 */
  paragraphDraft?: AnkiParagraphDraft;
  /** 可选：单词词典释义纯文本；新建时写入 profile.extras.definitionField。 */
  definition?: string;
  /** `storeMediaFile` 返回的实际文件名；空则不写音频字段。 */
  audioFilename?: string;
  /** 单词 TTS 音频的实际文件名；空则不写单词音频字段。 */
  wordAudioFilename?: string;
  /** `storeMediaFile` 返回的实际文件名；空则不写图片字段。 */
  imageFilename?: string;
  /** 当前歌曲标题（`{source}` 标记；无法确定时为空）。 */
  sourceTitle?: string;
  /** 实时模型字段名：提供时只保留其中真实存在的字段（不写未知字段）。 */
  fieldNames?: string[];
  /** 目标槽位，默认 0（新建）。 */
  slotIndex?: number;
  /** 实时笔记类型模板的渲染能力；用于在语义文本和 formatter 输出中保护英文词间空格。 */
  templateCapabilities?: AnkiTemplateCapabilities;
}

export interface BuiltAnkiFields {
  fields: AnkiNoteFields;
  warnings: string[];
  matched: boolean;
  sentenceSlots: number;
}

const ANKI_LINE_SEPARATOR = '; ';

function joinAnkiLineTexts(texts: Iterable<string>): string {
  const parts: string[] = [];
  for (const text of texts) {
    if (text.trim().length > 0) {
      parts.push(text.trim());
    }
  }
  return parts.join(ANKI_LINE_SEPARATOR);
}

function joinSelectedLines(lines: AnkiLyricLine[]): {
  paragraphSourceText: string;
  lineText: string;
  tokens: NonNullable<AnkiLyricLine['tokens']>;
} {
  const paragraphSourceText = joinSegmentTexts(lines.map((line) => line.rawText ?? ''));
  const lineText = joinAnkiLineTexts(lines.map((line) => line.rawText ?? ''));
  const tokens = lines.flatMap((line) => line.tokens ?? []);
  return { paragraphSourceText, lineText, tokens };
}

const HTML_WHITESPACE_STRIP_SIGNATURE = '|\\s+/g';

function detectTemplateCapabilities(templates: AnkiModelTemplates): AnkiTemplateCapabilities | undefined {
  const stripsHtmlTextWhitespace = Object.values(templates ?? {}).some((template) => {
    const source = `${template?.Front ?? ''}\n${template?.Back ?? ''}`.replace(/\s+/g, '');
    return source.includes('.innerHTML=') && source.includes(HTML_WHITESPACE_STRIP_SIGNATURE);
  });
  return stripsHtmlTextWhitespace ? { stripsHtmlTextWhitespace: true } : undefined;
}

/** 只读查询实时模板能力；查询失败不阻断制卡，也不启用额外的空白编码。 */
export async function getModelTemplateCapabilities(
  url: string,
  modelName: string
): Promise<AnkiTemplateCapabilities | undefined> {
  try {
    return detectTemplateCapabilities(await getModelTemplates(url, modelName));
  } catch {
    return undefined;
  }
}

function mapSyntax(syntax: string | undefined): AnkiHighlightSyntax {
  if (syntax === 'anki-furigana' || syntax === 'html-ruby') {
    return syntax;
  }
  return 'plain';
}

function hasTemplate(profile: AnkiNoteTypeProfile, field: string): boolean {
  return Object.prototype.hasOwnProperty.call(profile.templates ?? {}, field);
}

interface TemplateValues extends Record<AnkiTemplateMarker, string> {
  word: string;
  reading: string;
  sentence: string;
  sentenceFurigana: string;
  translation: string;
  audio: string;
  wordAudio: string;
  image: string;
  pos: string;
  source: string;
  tags: string;
}

interface DefaultRoleValues {
  word: string;
  reading: string;
  sentence: string;
  sentenceReading: string;
  translation: string;
  audio: string;
  wordAudio: string;
  image: string;
}

/** 没有模板的角色字段默认值；`undefined` 表示该角色当前不写入。 */
function defaultRoleValue(
  role: AnkiProfileRole,
  index: number,
  slotIndex: number,
  values: DefaultRoleValues,
  imageSlotAligned = false
): string | undefined {
  switch (role) {
    case 'word':
      return index === 0 ? values.word : '';
    case 'wordReading':
      return index === 0 ? values.reading : '';
    case 'sentence':
      return index === slotIndex ? values.sentence : '';
    case 'sentenceReading':
      return index === slotIndex ? values.sentenceReading : '';
    case 'sentenceTranslation':
      return index === slotIndex ? values.translation : '';
    case 'sentenceAudio':
      return index === slotIndex ? values.audio : '';
    case 'wordAudio':
      return index === 0 ? values.wordAudio : '';
    case 'image':
      if (imageSlotAligned) {
        return index === slotIndex ? values.image : '';
      }
      return index === 0 ? values.image : '';
    default:
      return undefined;
  }
}

function buildImageTag(imageFilename: string | undefined): string {
  return imageFilename ? `<img src="${escapeHtml(imageFilename)}">` : '';
}

/**
 * 按 profile 把一次制卡数据组装成字段 payload。
 *
 * - 字段有受控模板 → 模板优先；没有模板 → 走角色默认行为（旧 profile / 内置 5mdld 不变）。
 * - 例句槽字段只有当前槽有值，其它槽写空；非槽模板字段只在新建时写。
 * - `{sentenceFurigana}` 始终按 highlight 渲染（含目标词高亮），不受 highlight.target 限制。
 */
export function buildFields(profile: AnkiNoteTypeProfile, data: AnkiFieldData): BuiltAnkiFields {
  const slotIndex = Math.max(0, data.slotIndex ?? 0);
  const sentenceSlots = Math.max(getSentenceSlotCount(profile), 1);
  const paragraphDraft = data.paragraphDraft;
  const { paragraphSourceText, lineText, tokens: sourceTokens } = joinSelectedLines(data.selectedLines);
  const rawText = paragraphDraft?.text ?? lineText;
  // 段落快照仅用于确认所选段落：若它与源行不一致，旧 token 的字符命中不再可靠，宁可退回纯文本也不生成假注音/假高亮。
  const tokens = paragraphDraft && paragraphDraft.text !== paragraphSourceText ? [] : sourceTokens;
  const joinedTranslation = paragraphDraft
    ? paragraphDraft.translation
    : joinAnkiLineTexts(data.selectedLines.map((line) => line.translationText ?? ''));
  const encodeEnglishWordGaps = data.templateCapabilities?.stripsHtmlTextWhitespace === true;
  // 段落文案进入模板前先按纯文本转义，避免源文本里的标签字符被 Anki 当成 HTML 解释。
  const splitParagraphLines = (value: string) => value.split(/\r\n|\r|\n/);
  const formatParagraphPlainText = (value: string): string =>
    splitParagraphLines(value)
      .map((part) => (encodeEnglishWordGaps ? protectAnkiEnglishWordGaps(part, escapeHtml) : escapeHtml(part)))
      .join('<br>');
  const definition = data.definition?.trim() ? formatParagraphPlainText(data.definition) : '';
  const sentenceText = paragraphDraft
    ? formatParagraphPlainText(rawText)
    : encodeEnglishWordGaps
      ? protectAnkiEnglishWordGaps(rawText, escapeHtml)
      : escapeHtml(rawText);
  const translation = paragraphDraft
    ? formatParagraphPlainText(joinedTranslation)
    : encodeEnglishWordGaps
      ? protectAnkiEnglishWordGaps(joinedTranslation, escapeHtml)
      : escapeHtml(joinedTranslation);
  const templates = profile.templates ?? {};
  const imageSlotAligned = isImageSlotAligned(profile);

  const highlight = profile.highlight;
  const syntax = highlight ? mapSyntax(highlight.syntax) : 'plain';
  const wrap = highlight?.wrap ?? 'none';
  const allOccurrences = highlight?.allOccurrences ?? true;
  const target = (data.baseForm ?? '').trim();

  const readingRoleMapped = getRoleSlots(profile.roles.sentenceReading).length > 0;
  const declaredTarget =
    highlight?.target === 'sentence' || (highlight?.target === 'sentenceReading' && !readingRoleMapped)
      ? 'sentence'
      : 'sentenceReading';
  // `sentence` 字段默认写纯文本原文（5mdld 的教训：SentKanjiN 不能塞注音语法）。
  // 只有 bold / none 这类纯文本语法才允许把高亮写进 `sentence`；注音 / ruby 一律落在读法角色。
  const effectiveTarget =
    declaredTarget === 'sentence' && (syntax === 'plain' || !readingRoleMapped) ? 'sentence' : 'sentenceReading';
  const wantsHighlight = highlight !== undefined && highlight.syntax !== 'none' && wrap !== 'none';

  const renderSentence = (syntaxForValue: AnkiHighlightSyntax, highlight: boolean) => {
    if (!paragraphDraft) {
      return buildAnkiSentenceText(rawText, tokens ?? [], target, {
        syntax: syntaxForValue,
        wrap,
        allOccurrences,
        highlight,
        encodeEnglishWordGaps
      });
    }
    const parts = splitParagraphLines(rawText);
    const rendered = parts.map((part) =>
      buildAnkiSentenceText(part, parts.length === 1 ? (tokens ?? []) : [], target, {
        syntax: syntaxForValue,
        wrap,
        allOccurrences,
        highlight,
        encodeEnglishWordGaps
      })
    );
    return {
      text: rendered.map((entry) => entry.text).join('<br>'),
      matched: rendered.some((entry) => entry.matched)
    };
  };
  const reading = renderSentence(syntax, wantsHighlight && effectiveTarget === 'sentenceReading');
  const sentence = renderSentence(
    effectiveTarget === 'sentence' ? syntax : 'plain',
    wantsHighlight && effectiveTarget === 'sentence'
  );
  // 模板显式使用 `{sentenceFurigana}` 时，高亮由该标记决定，不再看 effectiveTarget。
  const renderedReading = renderSentence(syntax, wantsHighlight);

  const audioValue = data.audioFilename ? `[sound:${data.audioFilename}]` : '';
  const wordAudioValue = data.wordAudioFilename ? `[sound:${data.wordAudioFilename}]` : '';
  const imageValue = buildImageTag(data.imageFilename);
  const values: TemplateValues = {
    word: escapeHtml(data.baseForm ?? ''),
    reading: escapeHtml(data.reading ?? ''),
    sentence: sentenceText,
    sentenceFurigana: renderedReading.text,
    translation,
    audio: audioValue,
    wordAudio: wordAudioValue,
    image: imageValue,
    pos: escapeHtml(data.pos ?? ''),
    source: escapeHtml(data.sourceTitle ?? ''),
    tags: escapeHtml(buildTags(profile).join(' '))
  };
  const defaultValues: DefaultRoleValues = {
    word: escapeHtml(data.baseForm ?? ''),
    reading: escapeHtml(data.reading ?? ''),
    sentence: effectiveTarget === 'sentence' ? sentence.text : sentenceText,
    sentenceReading: reading.text,
    translation,
    audio: audioValue,
    wordAudio: wordAudioValue,
    image: imageValue
  };

  const fields: AnkiNoteFields = {};
  const sentenceRoleFields = new Set<string>();
  for (const role of ANKI_SLOT_ROLES) {
    for (const field of getRoleSlots(profile.roles[role])) {
      sentenceRoleFields.add(field);
    }
  }
  const wordAudioRoleFields = new Set(getRoleSlots(profile.roles.wordAudio));

  for (const [role, roleFields] of roleEntries(profile)) {
    const isImageRole = role === 'image';
    const isSlot = isAnkiSlotRole(role) || (isImageRole && imageSlotAligned);
    roleFields.forEach((field, index) => {
      if (role === 'wordAudio' && sentenceRoleFields.has(field)) {
        // 单词音频是独立内容：不与例句槽角色争同一字段。
        return;
      }
      const inactiveImageField = isImageRole && !imageSlotAligned && index > 0;
      let value: string | undefined;
      if (hasTemplate(profile, field)) {
        if (inactiveImageField || (isSlot && index !== slotIndex)) {
          value = '';
        } else if (
          role === 'wordAudio' &&
          wordAudioRoleFields.has(field) &&
          !sentenceRoleFields.has(field) &&
          (templates[field] ?? '').trim() === '{audio}'
        ) {
          // 兼容旧版 materializeProfileTemplates 为 wordAudio 角色生成的精确 `{audio}`。
          value = wordAudioValue;
        } else {
          value = renderAnkiTemplate(templates[field], values);
        }
      } else {
        value = defaultRoleValue(role, index, slotIndex, defaultValues, imageSlotAligned);
      }
      if (value !== undefined) {
        fields[field] = value;
      }
    });
  }

  // 模板键里不属于任何角色字段的：只新建时写（追加由 pickSlotFields 过滤）。
  for (const [field, template] of Object.entries(templates)) {
    if (!Object.prototype.hasOwnProperty.call(fields, field)) {
      fields[field] = renderAnkiTemplate(template, values);
    }
  }

  const hasValue = (field: string): boolean => Object.prototype.hasOwnProperty.call(fields, field);
  if (profile.extras?.posField && !hasValue(profile.extras.posField) && data.pos) {
    fields[profile.extras.posField] = data.pos;
  }
  if (profile.extras?.timestampField && !hasValue(profile.extras.timestampField)) {
    fields[profile.extras.timestampField] = String(Date.now());
  }
  if (profile.extras?.definitionField && !hasValue(profile.extras.definitionField)) {
    fields[profile.extras.definitionField] = definition;
  }

  const warnings: string[] = [];
  const templateUsesFurigana = Object.values(templates).some((template) => template.includes('{sentenceFurigana}'));
  const readingFallbackUsed =
    readingRoleMapped && getRoleSlots(profile.roles.sentenceReading).some((field) => !hasTemplate(profile, field));
  const sentenceFallbackUsed =
    effectiveTarget === 'sentence' &&
    getRoleSlots(profile.roles.sentence).some((field) => !hasTemplate(profile, field));

  if (wantsHighlight) {
    if (templateUsesFurigana || (effectiveTarget === 'sentenceReading' && readingFallbackUsed)) {
      if (!renderedReading.matched) {
        warnings.push(WARNING_TARGET_NOT_HIGHLIGHTED);
      }
    } else if (effectiveTarget === 'sentence' && sentenceFallbackUsed && !sentence.matched) {
      warnings.push(WARNING_TARGET_NOT_HIGHLIGHTED);
    }
  }

  return {
    fields: data.fieldNames ? pickModelFields(fields, data.fieldNames) : fields,
    warnings,
    matched: effectiveTarget === 'sentence' ? sentence.matched : reading.matched,
    sentenceSlots
  };
}

/** 只写模型里真实存在的字段：不塞未知字段，`addNote` 才不会因字段名不匹配而失败。 */
export function pickModelFields(fields: AnkiNoteFields, fieldNames: string[]): AnkiNoteFields {
  const present = new Set(fieldNames);
  const picked: AnkiNoteFields = {};
  for (const [field, value] of Object.entries(fields)) {
    if (present.has(field)) {
      picked[field] = value;
    }
  }
  return picked;
}

export interface PickSlotFieldsOptions {
  /** 缺省写音频字段（兼容既有音频制卡）；本地视频纯文本卡关闭。 */
  includeAudio?: boolean;
  /** 只有明确请求截图时才写图片角色字段；缺省保留既有图片。 */
  includeImage?: boolean;
}

/** 追加时绝不能改写的单词音频字段：wordAudio 角色、独立渲染标记与旧版精确 `{audio}`。 */
function getProtectedWordAudioFields(profile: AnkiNoteTypeProfile): Set<string> {
  const protectedFields = new Set<string>([
    ...getRoleSlots(profile.roles.wordAudio),
    ...getConfiguredWordAudioFields(profile)
  ]);
  for (const [field, template] of Object.entries(profile.templates ?? {})) {
    if (templateHasMarker(template, 'wordAudio')) {
      protectedFields.add(field);
    }
  }
  return protectedFields;
}

/**
 * 目标例句槽内只要有字段同时受单词音频保护，追加前就必须拒绝。
 * 若跳过该字段而写入同级字段，例句槽会处于残缺状态；主字段被跳过还会留下空槽，
 * 导致下一次追加重复选中同一槽。
 */
export function getAppendSlotWordAudioConflict(profile: AnkiNoteTypeProfile, slotIndex: number): string | null {
  const targetFields = new Set<string>();
  for (const role of ANKI_SLOT_ROLES) {
    const field = getRoleSlots(profile.roles[role])[slotIndex];
    if (field) {
      targetFields.add(field);
    }
  }
  if (isImageSlotAligned(profile)) {
    const imageField = getRoleSlots(profile.roles.image)[slotIndex];
    if (imageField) {
      targetFields.add(imageField);
    }
  }
  if (targetFields.size === 0) {
    return null;
  }
  for (const field of getProtectedWordAudioFields(profile)) {
    if (targetFields.has(field)) {
      return field;
    }
  }
  return null;
}

/** 追加时只更新目标槽位的字段：例句角色，以及按需对齐的图片角色。 */
export function pickSlotFields(
  profile: AnkiNoteTypeProfile,
  fields: AnkiNoteFields,
  slotIndex: number,
  options: PickSlotFieldsOptions = {}
): AnkiNoteFields {
  const includeAudio = options.includeAudio ?? true;
  const includeImage = options.includeImage ?? false;
  const picked: AnkiNoteFields = {};
  const protectedWordAudioFields = getProtectedWordAudioFields(profile);
  for (const role of ANKI_SLOT_ROLES) {
    if (role === 'sentenceAudio' && !includeAudio) {
      continue;
    }
    const field = getRoleSlots(profile.roles[role])[slotIndex];
    if (field && field in fields && !protectedWordAudioFields.has(field)) {
      picked[field] = fields[field];
    }
  }
  if (includeImage && isImageSlotAligned(profile)) {
    const field = getRoleSlots(profile.roles.image)[slotIndex];
    if (field && field in fields && !protectedWordAudioFields.has(field)) {
      picked[field] = fields[field];
    }
  }
  return picked;
}

// ── 去重 / 追加 / 标签 / 同步 ──────────────────────────────────────────────

export interface DuplicateNote {
  noteId: number;
  fields: AnkiNoteFields;
}

function escapeQueryValue(value: string): string {
  return value.replaceAll('"', '\\"');
}

/**
 * 按 `duplicate.matchField` 找同词笔记（`findNotes` + `notesInfo`）。
 * 查询失败必须由调用方阻止写入：静默当作“无重复”会在 append 策略下误建重复词卡。
 */
export async function findDuplicateByField(
  url: string,
  deckName: string,
  modelName: string,
  matchField: string,
  word: string,
  scope: 'collection' | 'deck' = 'deck'
): Promise<DuplicateNote | null> {
  if (!matchField || !word) {
    return null;
  }
  const scopeClause = scope === 'collection' ? '' : `deck:"${escapeQueryValue(deckName)}" `;
  const query = `${scopeClause}note:"${escapeQueryValue(modelName)}" ${matchField}:"${escapeQueryValue(word)}"`;
  const noteIds = await findNoteIds(url, query);
  if (noteIds.length === 0) {
    return null;
  }

  const notes = await getNotesInfo(url, [noteIds[0]]);
  const note = notes[0];
  if (!note) {
    return null;
  }
  return { noteId: note.noteId, fields: note.fields };
}

/** 去重字段：`duplicate.matchField` 缺省用 `roles.word` 的字段。 */
export function resolveDuplicateMatchField(profile: AnkiNoteTypeProfile): string {
  return profile.duplicate?.matchField ?? getRoleSlots(profile.roles.word)[0] ?? '';
}

/** 新建笔记（按 profile 的重复策略决定 `allowDuplicate` / `duplicateScope`）。 */
export interface AnkiNoteWriteRequest {
  url: string;
  deckName: string;
  modelName: string;
  profile: AnkiNoteTypeProfile;
  fields: AnkiNoteFields;
}

/** 在已有笔记字段中找第一个空例句槽；-1 表示没有可追加槽位。 */
export function findAvailableSentenceSlotIndex(profile: AnkiNoteTypeProfile, existingFields: AnkiNoteFields): number {
  return getRoleSlots(profile.roles.sentence).findIndex((field) => !(existingFields[field] ?? '').trim());
}

export async function addNoteWithProfile(request: AnkiNoteWriteRequest): Promise<number> {
  const policy = request.profile.duplicate?.policy ?? 'skip';
  const scope = request.profile.duplicate?.scope ?? 'deck';

  return addNote(request.url, {
    deckName: request.deckName,
    modelName: request.modelName,
    // 未知字段一律不写（调用方通常已经过滤；这里再兜一次底）。
    fields: request.fields,
    tags: buildTags(request.profile),
    options: {
      allowDuplicate: policy !== 'skip',
      duplicateScope: scope
    }
  });
}

/**
 * 追加例句：找第一个空例句槽，**同一槽位的 sentence / reading / translation / audio 一起写**。
 * 只写 `sentence` 会让背面既没有注音也没有目标词高亮（5mdld 的真实教训）。
 */
export async function appendToExistingNoteByProfile(
  url: string,
  noteId: number,
  profile: AnkiNoteTypeProfile,
  data: AnkiFieldData
): Promise<string[]> {
  const notes = await getNotesInfo(url, [noteId]);
  const existing = notes[0];
  if (!existing) {
    throw new Error('Note not found for update');
  }

  const sentenceFields = getRoleSlots(profile.roles.sentence);
  if (sentenceFields.length === 0) {
    throw new Error('该 profile 没有映射 sentence 角色，无法追加例句');
  }

  const slotIndex = findAvailableSentenceSlotIndex(profile, existing.fields);
  if (slotIndex === -1) {
    throw new Error(`该笔记的 ${sentenceFields.length} 个例句槽已满，无法继续追加`);
  }
  const conflictField = getAppendSlotWordAudioConflict(profile, slotIndex);
  if (conflictField) {
    throw new Error(
      `例句槽字段「${conflictField}」与单词音频字段冲突：追加不会覆盖单词音频，请改用独立的单词音频字段或取消该槽冲突后重试`
    );
  }

  const templateCapabilities =
    data.templateCapabilities ??
    (existing.modelName ? await getModelTemplateCapabilities(url, existing.modelName) : undefined);

  const built = buildFields(profile, {
    ...data,
    ...(templateCapabilities ? { templateCapabilities } : {}),
    // 追加不变更词条 / extras：只组装目标槽位字段。
    fieldNames: data.fieldNames ?? undefined,
    slotIndex
  });
  const slotFields = pickSlotFields(profile, built.fields, slotIndex, {
    includeAudio: Boolean(data.audioFilename),
    includeImage: Boolean(data.imageFilename)
  });
  if (data.imageFilename) {
    const expectedImageTag = buildImageTag(data.imageFilename);
    if (!Object.values(slotFields).some((value) => value.includes(expectedImageTag))) {
      throw new Error('该目标例句槽没有可渲染的图片字段，已取消写入');
    }
  }
  if (Object.keys(slotFields).length === 0) {
    throw new Error(`该 profile 的 sentence 槽位「${sentenceFields[slotIndex]}」没有可写字段`);
  }

  await updateNoteFields(url, noteId, slotFields);
  return built.warnings;
}

/** 固定标签（缺省 `['okashi']`）；过滤空串并去重。 */
export function buildTags(profile: AnkiNoteTypeProfile): string[] {
  const fixed = profile.tags?.fixed ?? [...DEFAULT_ANKI_PROFILE_TAGS];

  const tags: string[] = [];
  for (const tag of fixed) {
    const trimmed = String(tag ?? '').trim();
    if (trimmed && !tags.includes(trimmed)) {
      tags.push(trimmed);
    }
  }
  return tags;
}

/** 写卡成功后的可选同步：失败只返回 warning 文案，不回滚已写入的卡片。 */
export async function syncAfterAdd(url: string): Promise<string | null> {
  try {
    await syncCollection(url);
    return null;
  } catch (error) {
    return `已出卡但同步 Anki 失败：${messageOf(error)}`;
  }
}

/** `POST /api/anki/catalog`：牌组 + 笔记类型 + 字段 + 命中的内置 profile。 */
export async function getAnkiCatalog(url: string): Promise<AnkiCatalog> {
  return readAnkiCatalog(url, (modelName, fieldNames): AnkiModelAnnotation => {
    let best: { profile: AnkiNoteTypeProfile; score: number } | null = null;
    for (const profile of getBuiltinProfiles()) {
      const score = scoreProfileMatch(profile, modelName, fieldNames);
      if (score === null) {
        continue;
      }
      if (!best || score > best.score) {
        best = { profile, score };
      }
    }
    return best ? { matchedProfileId: best.profile.id, score: best.score } : {};
  });
}

/** 便捷判定：模型字段是否满足 profile 的全部角色映射（发现阶段的完整性判据）。 */
export function profileFullyResolved(profile: AnkiNoteTypeProfile, fieldNames: string[]): boolean {
  return getMissingProfileFields(profile, fieldNames).length === 0;
}
