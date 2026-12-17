/**
 * Anki 笔记类型 profile：语言中立、只含意图的 JSON 契约 + 纯 validator。
 *
 * 为什么需要它：5mdld 卡组的字段名 / 4 个例句槽 / 去重字段曾经硬编码在 `ankiService.ts`，
 * 卡组改名或换作者就得改代码。profile 把「字段怎么映射、目标词怎么高亮、重复怎么处理」
 * 变成数据；内置 5mdld 只是第一个 profile，不是唯一代码路径。
 *
 * 本文件必须**浏览器安全**（renderer 的设置页会直接 import）：不得引入 Node 内置模块。
 * profile 是应用内部的 TS 契约（内置 JSON 资产 + 实时生成的自定义映射），
 * **不维护外部 JSON Schema，也不提供用户/外部 JSON 导入导出**。
 *
 * 安全边界：profile 只是数据，不包含模板 HTML/CSS/JS；应用**不调用**
 * `createModel` / `updateModelTemplates` / `updateModelStyling`，也不改写用户模板。
 */

/** 当前唯一受支持的 `schemaVersion`；未知版本明确拒绝，不做静默迁移。 */
export const ANKI_PROFILE_SCHEMA_VERSION = 1;

export const ANKI_PROFILE_KIND = 'anki-note-type-profile';

/** 角色名语言中立：读法如何渲染由 `highlight` 与字段内容决定，不在名字里写 furigana/pinyin。 */
export const ANKI_PROFILE_ROLES = [
  'word',
  'wordReading',
  'sentence',
  'sentenceReading',
  'sentenceTranslation',
  'sentenceAudio',
  'wordAudio',
  'image',
  'notes'
] as const;

export type AnkiProfileRole = (typeof ANKI_PROFILE_ROLES)[number];

/** 必填角色：没有词条或例句就不成其为制卡目标。 */
export const ANKI_PROFILE_REQUIRED_ROLES = ['word', 'sentence'] as const;

/** 与例句槽一一对应的固定角色；`image` 是否按槽对齐由 `isImageSlotAligned` 决定。 */
export const ANKI_SLOT_ROLES = ['sentence', 'sentenceReading', 'sentenceTranslation', 'sentenceAudio'] as const;

export type AnkiSlotRole = (typeof ANKI_SLOT_ROLES)[number];

export function isAnkiSlotRole(role: AnkiProfileRole): role is AnkiSlotRole {
  return (ANKI_SLOT_ROLES as readonly string[]).includes(role);
}

/**
 * 自定义映射的字段内容模板只认这组固定标记。
 *
 * 不走 Handlebars / 正则 DSL：模板是用户数据的「填空题」，不是可执行表达式。
 * `{sentence}` 是纯文本例句；`{sentenceFurigana}` 是按 highlight 渲染后的例句
 * （日语为注音 + 目标词高亮，其它语言为读法 + 高亮）。
 */
export const ANKI_TEMPLATE_MARKERS = [
  'word',
  'reading',
  'sentence',
  'sentenceFurigana',
  'translation',
  'audio',
  'wordAudio',
  'image',
  'pos',
  'source',
  'tags'
] as const;

export type AnkiTemplateMarker = (typeof ANKI_TEMPLATE_MARKERS)[number];

export type AnkiHighlightTarget = 'sentence' | 'sentenceReading';
export type AnkiHighlightSyntax = 'anki-furigana' | 'html-ruby' | 'bold' | 'none';
export type AnkiHighlightWrap = 'b' | 'strong' | 'none';
export type AnkiDuplicatePolicy = 'append' | 'skip' | 'allow';
export type AnkiDuplicateScope = 'collection' | 'deck';
export type AnkiProfileSourceKind = 'builtin' | 'manual';

/** 一个角色到模型字段的映射：单字段（`field`）或多槽（`fields[]`，顺序即槽位顺序）。 */
export interface AnkiProfileRoleFields {
  field?: string;
  fields?: string[];
}

export interface AnkiProfileMatch {
  /** 正则，**只用于排序/提示**：能力判据始终是字段形状。 */
  modelName?: string;
  /** 能力识别的最小字段集合。 */
  requiredFields?: string[];
}

export interface AnkiProfileHighlight {
  target: AnkiHighlightTarget;
  syntax: AnkiHighlightSyntax;
  wrap: AnkiHighlightWrap;
  /** 目标词出现多处时是否全部高亮，缺省 true。 */
  allOccurrences?: boolean;
}

export interface AnkiProfileAppend {
  /** 必须与 `roles.sentence` 的槽位数量一致。 */
  slots: number;
  /** 目前只支持 true：追加总是写第一个空槽。 */
  preferEmpty?: boolean;
}

export interface AnkiProfileDuplicate {
  policy: AnkiDuplicatePolicy;
  /** 缺省用 `roles.word.field`。 */
  matchField?: string;
  /** 缺省 `deck`。 */
  scope?: AnkiDuplicateScope;
}

export interface AnkiProfileTags {
  /** 由应用注入的固定标签，缺省 `['okashi']`。 */
  fixed?: string[];
}

export interface AnkiProfileSource {
  url?: string;
  generatedBy?: AnkiProfileSourceKind;
  schemaVersion?: number;
  generatedAt?: string;
}

/**
 * 角色的「非角色字段」（可选）：5mdld 的词性 / 笔记 ID / 释义字段属于模型结构而非语言角色。
 *
 * 这些字段**只在实时模型确实存在时**才写；不写未知字段。
 * - `posField`：写入 token 词性（词卡入口带上 `pos` 时）。
 * - `timestampField`：写入创建时间戳（毫秒）。
 * - `definitionField`：新词卡写入弹窗中确认的单词释义；新建时缺失释义会被拒绝，追加不覆盖已有释义。
 */
export interface AnkiProfileExtras {
  posField?: string;
  timestampField?: string;
  definitionField?: string;
}

export interface AnkiNoteTypeProfile {
  schemaVersion: 1;
  kind: 'anki-note-type-profile';
  id: string;
  displayName: string;
  /** 仅元数据（`ja` / `zh` / `en` …）；不参与内置 profile 匹配或语言过滤。 */
  language?: string;
  match?: AnkiProfileMatch;
  defaultDeck?: string;
  roles: Partial<Record<AnkiProfileRole, AnkiProfileRoleFields>>;
  /**
   * 字段名 → 受控标记模板。字段名必须与实时 `modelFieldNames` 精确匹配。
   *
   * 有模板的字段由模板渲染；没有模板的字段仍走角色默认行为。模板字段不属于任何
   * 例句槽角色时只在新建时写入，追加不会碰它。
   */
  templates?: Record<string, string>;
  highlight?: AnkiProfileHighlight;
  append?: AnkiProfileAppend;
  duplicate?: AnkiProfileDuplicate;
  tags?: AnkiProfileTags;
  extras?: AnkiProfileExtras;
  source?: AnkiProfileSource;
}

/** `validateAnkiProfile` 的成功分支带回解析后的 profile（可直接使用，不需要再断言）。 */
export type AnkiProfileValidationResult = { ok: true; profile: AnkiNoteTypeProfile } | { ok: false; errors: string[] };

/** 只读校验结果（`POST /api/anki/profile/validate` 的响应体）。 */
export interface AnkiProfileValidation {
  /** 是否可写入：模型不存在 / 必填角色字段缺失 / 不支持 cloze / append 槽位不一致时为 false。 */
  ok: boolean;
  warnings: string[];
  unresolvedRoles: AnkiProfileRole[];
  resolvedFields: Partial<Record<AnkiProfileRole, string[]>>;
  /** 实时模板的渲染能力；检测到时用于保护写入字段中的可见空白。 */
  templateCapabilities?: AnkiTemplateCapabilities;
  /** 当前 profile 在实时模型上的图片渲染能力；仅在请求视频截图时作为硬门禁。 */
  imageCapability?: AnkiImageCapability;
  /** 当前 profile 在实时模型上的单词音频能力；仅在请求词音频时使用。 */
  wordAudioCapability?: AnkiWordAudioCapability;
}

export interface AnkiWordAudioCapability {
  /** profile 中会渲染 `{wordAudio}` 的字段（含 wordAudio 角色的旧物化 `{audio}`）。 */
  configuredFields: string[];
  /** 其中真实存在、在卡片模板上可见且未被 `{{text:...}}` 剥离的字段。 */
  playableFields: string[];
}

export interface AnkiTemplateCapabilities {
  /** 模板脚本会从 innerHTML 的文本节点中删除空白。 */
  stripsHtmlTextWhitespace: boolean;
}

export interface AnkiImageCapability {
  /** profile 中有效模板包含 `{image}` 的字段。 */
  configuredFields: string[];
  /** 其中真实存在、在卡片模板上可见且未被 `{{text:...}}` 剥 HTML 的字段。 */
  renderableFields: string[];
  /** 至少有一个可渲染图片字段能与当前例句槽对齐，可安全参与追加。 */
  appendAligned: boolean;
}

/** 发现的牌组与笔记类型（`POST /api/anki/catalog` 的响应体）。 */
export interface AnkiCatalogModel {
  name: string;
  fieldNames: string[];
  /** 形状命中的内置 profile；名称只影响排序/提示。 */
  matchedProfileId?: string;
  score?: number;
}

export interface AnkiCatalog {
  decks: string[];
  models: AnkiCatalogModel[];
}

const HIGHLIGHT_TARGETS: readonly AnkiHighlightTarget[] = ['sentence', 'sentenceReading'];
const HIGHLIGHT_SYNTAXES: readonly AnkiHighlightSyntax[] = ['anki-furigana', 'html-ruby', 'bold', 'none'];
const HIGHLIGHT_WRAPS: readonly AnkiHighlightWrap[] = ['b', 'strong', 'none'];
const DUPLICATE_POLICIES: readonly AnkiDuplicatePolicy[] = ['append', 'skip', 'allow'];
const DUPLICATE_SCOPES: readonly AnkiDuplicateScope[] = ['collection', 'deck'];
const SOURCE_KINDS: readonly AnkiProfileSourceKind[] = ['builtin', 'manual'];

const TOP_LEVEL_KEYS = new Set([
  'schemaVersion',
  'kind',
  'id',
  'displayName',
  'language',
  'match',
  'defaultDeck',
  'roles',
  'templates',
  'highlight',
  'append',
  'duplicate',
  'tags',
  'extras',
  'source'
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => isNonEmptyString(item));
}

/** 字段名数组：非空数组 + 每项非空。 */
function isNonEmptyStringArray(value: unknown): value is string[] {
  return isStringArray(value) && value.length > 0;
}

function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

/** 未知键要显式报错，不能静默接受。 */
function unknownKeyErrors(value: Record<string, unknown>, allowed: readonly string[], prefix: string): string[] {
  return Object.keys(value)
    .filter((key) => !allowed.includes(key))
    .map((key) => (prefix ? `未知字段「${prefix}.${key}」` : `未知字段「${key}」`));
}

function isKnownRole(value: string): value is AnkiProfileRole {
  return (ANKI_PROFILE_ROLES as readonly string[]).includes(value);
}

/**
 * 校验 profile 数据（来自内置 JSON / 用户导入 / skill 生成）。
 *
 * 纯函数：不读文件、不触网、不访问 Node API。所有错误一次性收集，便于设置页整体展示。
 */
export function validateAnkiProfile(value: unknown): AnkiProfileValidationResult {
  const errors: string[] = [];

  if (!isPlainObject(value)) {
    return { ok: false, errors: ['profile 必须是 JSON 对象'] };
  }

  for (const key of Object.keys(value)) {
    if (!TOP_LEVEL_KEYS.has(key)) {
      errors.push(`未知字段「${key}」`);
    }
  }

  if (value.schemaVersion !== ANKI_PROFILE_SCHEMA_VERSION) {
    errors.push(
      `不支持的 schemaVersion：${JSON.stringify(value.schemaVersion)}（当前只接受 ${ANKI_PROFILE_SCHEMA_VERSION}）`
    );
  }
  if (value.kind !== ANKI_PROFILE_KIND) {
    errors.push(`kind 必须是 "${ANKI_PROFILE_KIND}"`);
  }
  if (!isNonEmptyString(value.id)) {
    errors.push('id 必须是非空字符串');
  }
  if (!isNonEmptyString(value.displayName)) {
    errors.push('displayName 必须是非空字符串');
  }
  if (hasOwn(value, 'language') && !isNonEmptyString(value.language)) {
    errors.push('language 必须是非空字符串');
  }
  if (hasOwn(value, 'match')) {
    errors.push(...validateMatch(value.match));
  }
  if (hasOwn(value, 'defaultDeck') && !isNonEmptyString(value.defaultDeck)) {
    errors.push('defaultDeck 必须是非空字符串');
  }

  const roles = validateRoles(value.roles);
  errors.push(...roles.errors);

  if (hasOwn(value, 'templates')) {
    errors.push(...validateTemplates(value.templates));
  }

  const sentenceSlots = roles.sentenceSlots;

  if (hasOwn(value, 'highlight')) {
    errors.push(...validateHighlight(value.highlight));
  }
  if (hasOwn(value, 'append')) {
    errors.push(...validateAppend(value.append, sentenceSlots));
  }
  if (hasOwn(value, 'duplicate')) {
    errors.push(...validateDuplicate(value.duplicate));
  }
  if (hasOwn(value, 'tags')) {
    errors.push(...validateTags(value.tags));
  }
  if (hasOwn(value, 'extras')) {
    errors.push(...validateExtras(value.extras));
  }
  if (hasOwn(value, 'source')) {
    errors.push(...validateSource(value.source));
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, profile: value as unknown as AnkiNoteTypeProfile };
}

function validateMatch(match: unknown): string[] {
  if (!isPlainObject(match)) {
    return ['match 必须是对象'];
  }

  const errors = unknownKeyErrors(match, ['modelName', 'requiredFields'], 'match');
  if (hasOwn(match, 'modelName')) {
    if (!isNonEmptyString(match.modelName)) {
      errors.push('match.modelName 必须是非空字符串');
    } else {
      try {
        new RegExp(match.modelName);
      } catch {
        errors.push(`match.modelName 不是合法的正则表达式：${match.modelName}`);
      }
    }
  }
  if (hasOwn(match, 'requiredFields') && !isNonEmptyStringArray(match.requiredFields)) {
    errors.push('match.requiredFields 必须是非空字符串数组');
  }
  return errors;
}

function validateRoles(roles: unknown): { errors: string[]; sentenceSlots: number | null } {
  if (!isPlainObject(roles)) {
    return { errors: ['roles 必须是对象'], sentenceSlots: null };
  }

  const errors: string[] = [];
  for (const key of Object.keys(roles)) {
    if (!isKnownRole(key)) {
      errors.push(`未知角色「${key}」`);
      continue;
    }

    const role = roles[key];
    if (!isPlainObject(role)) {
      errors.push(`roles.${key} 必须是对象`);
      continue;
    }
    errors.push(...unknownKeyErrors(role, ['field', 'fields'], `roles.${key}`));

    const hasField = hasOwn(role, 'field');
    const hasFields = hasOwn(role, 'fields');
    if (hasField === hasFields) {
      errors.push(`roles.${key} 必须且只能提供 field 或 fields 之一`);
      continue;
    }
    if (hasField && !isNonEmptyString(role.field)) {
      errors.push(`roles.${key}.field 必须是非空字符串`);
    }
    if (hasFields && !isNonEmptyStringArray(role.fields)) {
      errors.push(`roles.${key}.fields 必须是非空字符串数组`);
    }
  }

  for (const required of ANKI_PROFILE_REQUIRED_ROLES) {
    if (!isKnownRole(required) || !hasOwn(roles, required)) {
      errors.push(`roles.${required} 是必填角色`);
    }
  }

  const sentence = roles.sentence;
  let sentenceSlots: number | null = null;
  if (isPlainObject(sentence)) {
    if (Array.isArray(sentence.fields)) {
      sentenceSlots = sentence.fields.length;
    } else if (isNonEmptyString(sentence.field)) {
      sentenceSlots = 1;
    }
  }

  return { errors, sentenceSlots };
}

const TEMPLATE_MARKER_PATTERN = /\{([^{}]*)\}/g;
const KNOWN_TEMPLATE_MARKERS = new Set<string>(ANKI_TEMPLATE_MARKERS);

/** 纯模板校验：只认固定标记；未知标记、未闭合/多余花括号都报错。 */
export function validateAnkiTemplate(template: string): string[] {
  const errors: string[] = [];

  for (const match of template.matchAll(TEMPLATE_MARKER_PATTERN)) {
    const marker = match[1];
    if (!KNOWN_TEMPLATE_MARKERS.has(marker)) {
      errors.push(`未知标记「{${marker}}」；可用标记：${ANKI_TEMPLATE_MARKERS.map((item) => `{${item}}`).join(' ')}`);
    }
  }

  const withoutMarkers = template.replace(/\{[^{}]*\}/g, '');
  if (withoutMarkers.includes('{') || withoutMarkers.includes('}')) {
    errors.push('模板只能使用已知标记，不能包含未闭合或多余的花括号');
  }

  return errors;
}

/** 把已知标记替换成值；缺值按空串处理。未知道具不会被替换。 */
export function renderAnkiTemplate(template: string, values: Partial<Record<AnkiTemplateMarker, string>>): string {
  return template.replace(TEMPLATE_MARKER_PATTERN, (match, marker: string) =>
    KNOWN_TEMPLATE_MARKERS.has(marker) ? (values[marker as AnkiTemplateMarker] ?? '') : match
  );
}

/** 按现有标记语法解析模板，不维护第二份标记清单。 */
export function templateHasMarker(template: string, marker: AnkiTemplateMarker): boolean {
  TEMPLATE_MARKER_PATTERN.lastIndex = 0;
  for (const match of template.matchAll(TEMPLATE_MARKER_PATTERN)) {
    if (match[1] === marker) {
      return true;
    }
  }
  return false;
}

/**
 * 角色默认内容对应的模板：用于“从内置映射复制”与通用草稿。
 *
 * `sentence` / `sentenceReading` 必须复刻 `buildFields` 的 effectiveTarget：
 * 只有 `highlight.target=sentence` 且语法是纯文本（bold / none）时高亮才落在 sentence；
 * 否则落在读法字段。
 */
export function defaultTemplateForRole(profile: AnkiNoteTypeProfile, role: AnkiProfileRole): string | null {
  const highlightTarget = effectiveHighlightTarget(profile);

  switch (role) {
    case 'word':
      return '{word}';
    case 'wordReading':
      return '{reading}';
    case 'sentence':
      return highlightTarget === 'sentence' ? '{sentenceFurigana}' : '{sentence}';
    case 'sentenceReading':
      return highlightTarget === 'sentenceReading' ? '{sentenceFurigana}' : '{sentence}';
    case 'sentenceTranslation':
      return '{translation}';
    case 'sentenceAudio':
      return '{audio}';
    case 'wordAudio':
      return '{wordAudio}';
    case 'image':
      return '{image}';
    case 'notes':
      return null;
    default:
      return null;
  }
}

function effectiveHighlightTarget(profile: AnkiNoteTypeProfile): 'sentence' | 'sentenceReading' {
  const target = profile.highlight?.target;
  const syntax = profile.highlight?.syntax ?? 'none';
  const readingMapped = getRoleSlots(profile.roles.sentenceReading).length > 0;
  const declaredTarget =
    target === 'sentence' || (target === 'sentenceReading' && !readingMapped) ? 'sentence' : 'sentenceReading';
  return declaredTarget === 'sentence' && syntax !== 'anki-furigana' && syntax !== 'html-ruby'
    ? 'sentence'
    : 'sentenceReading';
}

/**
 * 为 profile 的角色字段补默认模板（已存在的模板不覆盖）。
 *
 * 复制内置映射后，用户看到的是可编辑的等价模板，而不是“看起来没有配置”的空状态。
 */
export function materializeProfileTemplates(profile: AnkiNoteTypeProfile): AnkiNoteTypeProfile {
  const next = JSON.parse(JSON.stringify(profile)) as AnkiNoteTypeProfile;
  const templates: Record<string, string> = { ...(next.templates ?? {}) };

  for (const role of ANKI_PROFILE_ROLES) {
    const template = defaultTemplateForRole(next, role);
    if (!template) {
      continue;
    }
    for (const field of getRoleSlots(next.roles[role])) {
      if (!(field in templates)) {
        templates[field] = template;
      }
    }
  }

  if (Object.keys(templates).length > 0) {
    next.templates = templates;
  }
  return next;
}

function validateTemplates(templates: unknown): string[] {
  if (!isPlainObject(templates)) {
    return ['templates 必须是对象'];
  }

  const errors: string[] = [];
  for (const [field, template] of Object.entries(templates)) {
    if (!isNonEmptyString(field)) {
      errors.push('templates 的字段名必须是非空字符串');
    }
    if (typeof template !== 'string') {
      errors.push(`templates.${field} 必须是字符串`);
      continue;
    }
    errors.push(...validateAnkiTemplate(template).map((message) => `templates.${field}：${message}`));
  }
  return errors;
}

function validateHighlight(highlight: unknown): string[] {
  if (!isPlainObject(highlight)) {
    return ['highlight 必须是对象'];
  }

  const errors = unknownKeyErrors(highlight, ['target', 'syntax', 'wrap', 'allOccurrences'], 'highlight');
  if (!HIGHLIGHT_TARGETS.includes(highlight.target as AnkiHighlightTarget)) {
    errors.push('highlight.target 必须是 sentence 或 sentenceReading');
  }
  if (!HIGHLIGHT_SYNTAXES.includes(highlight.syntax as AnkiHighlightSyntax)) {
    errors.push('highlight.syntax 必须是 anki-furigana / html-ruby / bold / none');
  }
  if (!HIGHLIGHT_WRAPS.includes(highlight.wrap as AnkiHighlightWrap)) {
    errors.push('highlight.wrap 必须是 b / strong / none');
  }
  if (hasOwn(highlight, 'allOccurrences') && typeof highlight.allOccurrences !== 'boolean') {
    errors.push('highlight.allOccurrences 必须是布尔值');
  }
  return errors;
}

function validateAppend(append: unknown, sentenceSlots: number | null): string[] {
  if (!isPlainObject(append)) {
    return ['append 必须是对象'];
  }

  const errors = unknownKeyErrors(append, ['slots', 'preferEmpty'], 'append');
  if (!Number.isInteger(append.slots) || (append.slots as number) <= 0) {
    errors.push('append.slots 必须是大于 0 的整数');
  }
  if (hasOwn(append, 'preferEmpty') && typeof append.preferEmpty !== 'boolean') {
    errors.push('append.preferEmpty 必须是布尔值');
  }
  if (sentenceSlots !== null && Number.isInteger(append.slots) && append.slots !== sentenceSlots) {
    errors.push(`append.slots（${String(append.slots)}）必须与 sentence 槽位数量（${sentenceSlots}）一致`);
  }
  return errors;
}

function validateDuplicate(duplicate: unknown): string[] {
  if (!isPlainObject(duplicate)) {
    return ['duplicate 必须是对象'];
  }

  const errors = unknownKeyErrors(duplicate, ['policy', 'matchField', 'scope'], 'duplicate');
  if (!DUPLICATE_POLICIES.includes(duplicate.policy as AnkiDuplicatePolicy)) {
    errors.push('duplicate.policy 必须是 append / skip / allow');
  }
  if (hasOwn(duplicate, 'matchField') && !isNonEmptyString(duplicate.matchField)) {
    errors.push('duplicate.matchField 必须是非空字符串');
  }
  if (hasOwn(duplicate, 'scope') && !DUPLICATE_SCOPES.includes(duplicate.scope as AnkiDuplicateScope)) {
    errors.push('duplicate.scope 必须是 collection 或 deck');
  }
  return errors;
}

function validateTags(tags: unknown): string[] {
  if (!isPlainObject(tags)) {
    return ['tags 必须是对象'];
  }

  const errors = unknownKeyErrors(tags, ['fixed'], 'tags');
  // 空标签在写入前会被过滤；这里只要求是字符串数组，不因空串拒绝整份 profile。
  if (hasOwn(tags, 'fixed') && !(Array.isArray(tags.fixed) && tags.fixed.every((item) => typeof item === 'string'))) {
    errors.push('tags.fixed 必须是字符串数组');
  }
  return errors;
}

function validateExtras(extras: unknown): string[] {
  if (!isPlainObject(extras)) {
    return ['extras 必须是对象'];
  }

  const errors = unknownKeyErrors(extras, ['posField', 'timestampField', 'definitionField'], 'extras');
  for (const key of ['posField', 'timestampField', 'definitionField'] as const) {
    if (hasOwn(extras, key) && !isNonEmptyString(extras[key])) {
      errors.push(`extras.${key} 必须是非空字符串`);
    }
  }
  return errors;
}

function validateSource(source: unknown): string[] {
  if (!isPlainObject(source)) {
    return ['source 必须是对象'];
  }

  const errors = unknownKeyErrors(source, ['url', 'generatedBy', 'schemaVersion', 'generatedAt'], 'source');
  if (hasOwn(source, 'url') && typeof source.url !== 'string') {
    errors.push('source.url 必须是字符串');
  }
  if (hasOwn(source, 'generatedBy') && !SOURCE_KINDS.includes(source.generatedBy as AnkiProfileSourceKind)) {
    errors.push('source.generatedBy 必须是 builtin / manual');
  }
  if (hasOwn(source, 'schemaVersion') && typeof source.schemaVersion !== 'number') {
    errors.push('source.schemaVersion 必须是数字');
  }
  if (hasOwn(source, 'generatedAt') && typeof source.generatedAt !== 'string') {
    errors.push('source.generatedAt 必须是字符串');
  }
  return errors;
}

/** 角色的槽位数量：`fields[]` 用数组长度，单 `field` 为 1。 */
export function getRoleSlots(role: AnkiProfileRoleFields | undefined): string[] {
  if (!role) {
    return [];
  }
  if (Array.isArray(role.fields)) {
    return [...role.fields];
  }
  return role.field ? [role.field] : [];
}

/** `roles.sentence` 的槽数（未映射时为 0）。 */
export function getSentenceSlotCount(profile: AnkiNoteTypeProfile): number {
  return getRoleSlots(profile.roles.sentence).length;
}

/**
 * `roles.image` 的追加槽位对齐：
 * - 单字段映射只在单槽例句模型上安全；
 * - `fields[]` 映射必须与例句槽数量一致且按同序排列；
 * - 不满足时仍可用于新建，追加不得写入该字段。
 */
export function isImageSlotAligned(profile: AnkiNoteTypeProfile): boolean {
  const image = profile.roles.image;
  const sentenceSlots = getSentenceSlotCount(profile);
  if (!image || sentenceSlots <= 0) {
    return false;
  }
  if (Array.isArray(image.fields)) {
    return image.fields.length === sentenceSlots;
  }
  return image.field ? sentenceSlots === 1 : false;
}

/**
 * profile 中实际会渲染 `{image}` 的字段：显式模板与未设模板时的 image 角色默认 `{image}`。
 * 不按字段名猜测图片字段。
 */
export function getConfiguredImageFields(profile: AnkiNoteTypeProfile): string[] {
  const fields = new Set<string>();
  const templates = profile.templates ?? {};
  for (const field of getRoleSlots(profile.roles.image)) {
    const effectiveTemplate = Object.prototype.hasOwnProperty.call(templates, field) ? templates[field] : '{image}';
    if (templateHasMarker(effectiveTemplate, 'image')) {
      fields.add(field);
    }
  }
  for (const [field, template] of Object.entries(templates)) {
    if (templateHasMarker(template, 'image')) {
      fields.add(field);
    }
  }
  return [...fields];
}

/** 句子槽角色占用的字段：这些字段属于例句配置，不当作词音频的专属目标。 */
function getSentenceRoleFields(profile: AnkiNoteTypeProfile): Set<string> {
  const fields = new Set<string>();
  for (const role of ANKI_SLOT_ROLES) {
    for (const field of getRoleSlots(profile.roles[role])) {
      fields.add(field);
    }
  }
  return fields;
}

/**
 * profile 中实际会渲染单词音频的字段。
 *
 * - 显式模板里的 `{wordAudio}` 标记（任意字段均可）；
 * - `wordAudio` 角色的默认模板 `{wordAudio}`；
 * - 兼容旧版 `materializeProfileTemplates` 为 `wordAudio` 角色生成的精确 `{audio}`，
 *   且该字段不属于句子槽角色（不改变既有句子 `{audio}` 语义）。
 */
export function getConfiguredWordAudioFields(profile: AnkiNoteTypeProfile): string[] {
  const fields = new Set<string>();
  const templates = profile.templates ?? {};
  const sentenceFields = getSentenceRoleFields(profile);

  for (const field of getRoleSlots(profile.roles.wordAudio)) {
    if (sentenceFields.has(field)) {
      continue;
    }
    const hasExplicitTemplate = Object.prototype.hasOwnProperty.call(templates, field);
    if (!hasExplicitTemplate) {
      fields.add(field);
      continue;
    }
    const template = templates[field] ?? '';
    if (templateHasMarker(template, 'wordAudio')) {
      fields.add(field);
      continue;
    }
    if (template.trim() === '{audio}') {
      fields.add(field);
    }
  }
  for (const [field, template] of Object.entries(templates)) {
    if (!sentenceFields.has(field) && templateHasMarker(template, 'wordAudio')) {
      fields.add(field);
    }
  }
  return [...fields];
}

/**
 * 为缺少 `wordAudio` 映射的旧自定义副本补充内置映射（典型场景：复制 5mdld 后只改了图片模板）。
 *
 * 仅当词条字段一致、至少第一个例句字段一致且目标字段未被其它角色占用时补充；
 * 不替换已有 `wordAudio` 角色，也不改动任何既有字段内容模板。
 * `fieldNames` 传入实时模型字段时，还要求内置必填字段与目标字段都真实存在。
 */
export function withBuiltinWordAudioMapping(
  profile: AnkiNoteTypeProfile,
  builtinProfile: AnkiNoteTypeProfile | null | undefined,
  fieldNames?: readonly string[]
): AnkiNoteTypeProfile {
  if (!builtinProfile || getRoleSlots(profile.roles.wordAudio).length > 0) {
    return profile;
  }
  const builtinWordAudio = getRoleSlots(builtinProfile.roles.wordAudio);
  if (builtinWordAudio.length === 0) {
    return profile;
  }

  const profileWord = getRoleSlots(profile.roles.word)[0];
  const builtinWord = getRoleSlots(builtinProfile.roles.word)[0];
  if (!profileWord || !builtinWord || profileWord !== builtinWord) {
    return profile;
  }

  const builtinFirstSentence = getRoleSlots(builtinProfile.roles.sentence)[0];
  if (!builtinFirstSentence || !getRoleSlots(profile.roles.sentence).includes(builtinFirstSentence)) {
    return profile;
  }

  const occupied = new Set<string>();
  for (const role of ANKI_PROFILE_ROLES) {
    for (const field of getRoleSlots(profile.roles[role])) {
      occupied.add(field);
    }
  }
  if (builtinWordAudio.some((field) => occupied.has(field))) {
    return profile;
  }

  const explicitTemplates = profile.templates ?? {};
  if (builtinWordAudio.some((field) => Object.prototype.hasOwnProperty.call(explicitTemplates, field))) {
    return profile;
  }
  if (Object.values(explicitTemplates).some((template) => templateHasMarker(template, 'wordAudio'))) {
    return profile;
  }

  if (fieldNames) {
    const present = new Set(fieldNames);
    if (!present.has(builtinWord) || !present.has(builtinFirstSentence)) {
      return profile;
    }
    if (!builtinWordAudio.every((field) => present.has(field))) {
      return profile;
    }
    const required = builtinProfile.match?.requiredFields ?? [];
    if (!required.every((field) => present.has(field))) {
      return profile;
    }
  }

  const builtinRole = builtinProfile.roles.wordAudio;
  if (!builtinRole) {
    return profile;
  }
  return {
    ...profile,
    roles: {
      ...profile.roles,
      wordAudio: Array.isArray(builtinRole.fields)
        ? { fields: [...builtinRole.fields] }
        : { field: builtinRole.field as string }
    }
  };
}

/** 单个图片模板字段能否在追加时安全落到当前例句槽。 */
export function isImageFieldAppendAligned(profile: AnkiNoteTypeProfile, field: string): boolean {
  const sentenceSlots = getSentenceSlotCount(profile);
  if (sentenceSlots <= 0) {
    return false;
  }
  let aligned = getRoleSlots(profile.roles.image).includes(field) && isImageSlotAligned(profile);
  for (const role of ANKI_SLOT_ROLES) {
    const slots = getRoleSlots(profile.roles[role]);
    if (slots.includes(field) && slots.length === sentenceSlots) {
      aligned = true;
    }
  }
  return aligned;
}

export type AnkiImageSlotMode = 'new' | 'append';

/**
 * 给定可渲染图片字段，返回实际会写入目标槽位的字段。
 * - 新建：槽位 0 的例句角色字段、非槽模板字段，以及未对齐 image 角色的首字段；
 * - 追加：仅长度与例句槽一致的槽位角色字段，或对齐的 image 角色字段。
 */
export function getImageFieldsForSlot(
  profile: AnkiNoteTypeProfile,
  candidateFields: readonly string[],
  mode: AnkiImageSlotMode,
  slotIndex: number
): string[] {
  if (candidateFields.length === 0 || !Number.isInteger(slotIndex) || slotIndex < 0) {
    return [];
  }
  const candidates = new Set(candidateFields);
  const sentenceSlots = getSentenceSlotCount(profile);
  const active = new Set<string>();
  const roleFields = new Set<string>();

  for (const role of ANKI_PROFILE_ROLES) {
    const slots = getRoleSlots(profile.roles[role]);
    for (const [index, field] of slots.entries()) {
      roleFields.add(field);
      if (!candidates.has(field)) {
        continue;
      }
      if (role === 'image') {
        if (isImageSlotAligned(profile)) {
          if (index === slotIndex) {
            active.add(field);
          }
        } else if (mode === 'new' && slotIndex === 0 && index === 0) {
          active.add(field);
        }
        continue;
      }
      if (isAnkiSlotRole(role)) {
        if (mode === 'append') {
          if (slots.length === sentenceSlots && index === slotIndex) {
            active.add(field);
          }
        } else if (index === slotIndex) {
          active.add(field);
        }
        continue;
      }
      if (mode === 'new') {
        active.add(field);
      }
    }
  }

  if (mode === 'new') {
    for (const field of Object.keys(profile.templates ?? {})) {
      if (!roleFields.has(field) && candidates.has(field)) {
        active.add(field);
      }
    }
  }

  return [...active];
}

/** 固定标签缺省值：应用注入 `okashi`，5mdld profile 显式写同名值。 */
export const DEFAULT_ANKI_PROFILE_TAGS = ['okashi'] as const;
