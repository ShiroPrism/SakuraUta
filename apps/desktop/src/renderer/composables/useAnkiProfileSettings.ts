import { computed, reactive, ref, type Ref } from 'vue';

import {
  ANKI_PROFILE_ROLES,
  defaultTemplateForRole,
  getRoleSlots,
  getSentenceSlotCount,
  isImageSlotAligned,
  materializeProfileTemplates,
  validateAnkiProfile,
  withBuiltinWordAudioMapping,
  type AnkiCatalog,
  type AnkiCatalogModel,
  type AnkiDuplicatePolicy,
  type AnkiNoteTypeProfile,
  type AnkiProfileRole,
  type AnkiProfileValidation
} from '@shared/types/ankiProfile.js';
import { t } from '../i18n/index.js';
import { apiErrorMessage, apiGet, apiPost } from '../utils/apiClient.js';
import { withRequestTimeout } from '../utils/requestTimeout.js';

const STORAGE_KEY = 'okashi.ankiProfiles.v1';

interface StoredAnkiProfiles {
  customProfile?: AnkiNoteTypeProfile | null;
  activeProfileId?: string;
  syncAfterAdd?: boolean;
}

export interface AnkiProfileOption {
  id: string;
  label: string;
  kind: 'builtin' | 'custom';
}

/** 设置页连接区的一眼状态；目标 / 字段配置只在 connected 时出现。 */
export type AnkiConnectionState = 'unconfigured' | 'checking' | 'connected' | 'disconnected';

/** 设置页的一行：选中笔记类型的真实字段 + 当前模板 + 用途。 */
export interface AnkiFieldRow {
  field: string;
  template: string;
  role: AnkiProfileRole | null;
  slotIndex: number | null;
  slotCount: number;
  defaultTemplate: string | null;
  extraKind: 'pos' | 'timestamp' | 'definition' | null;
  isExtra: boolean;
  /** 可由用户显式设为图片角色；不自动推断，也不抢占其它角色或自动字段。 */
  canMapAsImage: boolean;
}

export interface AnkiProfileSettingsController {
  connectUrl: string;
  deckName: string;
  noteType: string;
  builtinProfiles: AnkiNoteTypeProfile[];
  customProfile: AnkiNoteTypeProfile | null;
  activeProfileId: string;
  activeProfile: AnkiNoteTypeProfile | null;
  profileOptions: AnkiProfileOption[];
  fieldRows: AnkiFieldRow[];
  duplicatePolicy: AnkiDuplicatePolicy;
  duplicateMatchField: string;
  catalog: AnkiCatalog | null;
  decks: string[];
  models: string[];
  fieldNames: string[];
  validation: AnkiProfileValidation | null;
  validationError: string;
  catalogError: string;
  connectionState: AnkiConnectionState;
  imageSlotAligned: boolean;
  isLoading: boolean;
  syncAfterAdd: boolean;
  refresh: () => Promise<void>;
  loadBuiltinProfiles: () => Promise<void>;
  selectProfile: (id: string) => void;
  handleModelChange: (name: string) => Promise<void>;
  handleDeckChange: (name: string) => void;
  copyActiveToCustom: (overwrite?: boolean) => boolean;
  setDuplicatePolicy: (policy: AnkiDuplicatePolicy) => void;
  setDuplicateMatchField: (field: string) => void;
  updateFieldTemplate: (field: string, template: string) => void;
  setImageFieldRole: (field: string, enabled: boolean) => void;
  setSyncAfterAdd: (value: boolean) => void;
  toPayloadExtras: () => {
    profile?: AnkiNoteTypeProfile;
    syncAfterAdd?: boolean;
  };
}

interface UseAnkiProfileSettingsOptions {
  connectUrl: Ref<string>;
  deckName: Ref<string>;
  noteType: Ref<string>;
  /** 复用现有 Anki 三项的 localStorage 持久化（`useUiPreferences`）。 */
  persist: () => void;
}

function cloneProfile(profile: AnkiNoteTypeProfile): AnkiNoteTypeProfile {
  return JSON.parse(JSON.stringify(profile)) as AnkiNoteTypeProfile;
}

function normalizeFieldName(value: string): string {
  return value.toLowerCase().replace(/[\s_\-:：()（）[\]]/g, '');
}

function matchesAny(field: string, patterns: RegExp[], exclude: Set<string>): boolean {
  if (exclude.has(field)) return false;
  const normalized = normalizeFieldName(field);
  return patterns.some((pattern) => pattern.test(normalized));
}

function pickField(
  fieldNames: string[],
  patterns: RegExp[],
  exclude: Set<string>,
  fallback?: string
): string | undefined {
  const match = fieldNames.find((field) => matchesAny(field, patterns, exclude));
  if (match) return match;
  if (fallback) {
    const candidate = fieldNames.find((field) => !exclude.has(field) && field !== fallback);
    if (candidate) return candidate;
  }
  return undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 从实时字段名生成一个可编辑的通用 profile 草稿。
 *
 * 只映射单字段角色；多例句槽 / 特殊注音模板应由维护者 profile 或手动映射覆盖。
 * 通用 deck 默认用 `<b>` 包目标词（模板若 `{{text:}}` 会在校验阶段给 warning）。
 */
export function draftProfileFromModel(modelName: string, fieldNames: string[], deckName: string): AnkiNoteTypeProfile {
  const used = new Set<string>();
  const wordAudio = pickField(fieldNames, [/^(?:word|vocab(?:ulary)?|pronunciation)[ _-]?(?:audio|sound)$/], used);
  if (wordAudio) used.add(wordAudio);
  const word = pickField(fieldNames, [/word|vocab|expression|kanji|単語|单词|語彙/], used) ?? fieldNames[0];
  if (word) used.add(word);

  const wordReading = pickField(fieldNames, [/reading|furigana|kana|読み|读音|假名/], used);
  if (wordReading) used.add(wordReading);

  const sentence =
    pickField(fieldNames, [/sent.*(kanji|sentence|example|text)|sentence|example|context|例句|例文/], used) ??
    pickField(fieldNames, [/sent/], used) ??
    fieldNames.find((field) => !used.has(field)) ??
    fieldNames[0];
  if (sentence) used.add(sentence);

  const sentenceTranslation = pickField(
    fieldNames,
    [/sent.*(translation|meaning|def)|translation|meaning|definition|释义|訳|翻译/],
    used
  );
  if (sentenceTranslation) used.add(sentenceTranslation);

  const sentenceAudio = pickField(fieldNames, [/sent.*audio|audio|sound|音频|音声/], used);
  if (sentenceAudio) used.add(sentenceAudio);

  return materializeProfileTemplates({
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'custom',
    displayName: t('anki.profile.customLabel'),
    match: {
      modelName: `^${escapeRegExp(modelName)}$`,
      requiredFields: [word, sentence].filter(Boolean) as string[]
    },
    ...(deckName.trim() ? { defaultDeck: deckName.trim() } : {}),
    roles: {
      ...(word ? { word: { field: word } } : {}),
      ...(wordReading ? { wordReading: { field: wordReading } } : {}),
      ...(sentence ? { sentence: { field: sentence } } : {}),
      ...(sentenceTranslation ? { sentenceTranslation: { field: sentenceTranslation } } : {}),
      ...(sentenceAudio ? { sentenceAudio: { field: sentenceAudio } } : {}),
      ...(wordAudio && wordAudio !== word ? { wordAudio: { field: wordAudio } } : {})
    },
    highlight: { target: 'sentence', syntax: 'bold', wrap: 'b' },
    duplicate: { policy: 'skip' },
    tags: { fixed: ['okashi'] },
    source: { generatedBy: 'manual' }
  });
}

function profileMatchesModel(profile: AnkiNoteTypeProfile, model: AnkiCatalogModel): boolean {
  const required = profile.match?.requiredFields ?? [];
  if (required.some((field) => !model.fieldNames.includes(field))) {
    return false;
  }
  const namePattern = profile.match?.modelName;
  if (namePattern) {
    try {
      if (!new RegExp(namePattern).test(model.name)) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return required.length > 0;
}

function findProfileForModel(
  profiles: AnkiNoteTypeProfile[],
  model: AnkiCatalogModel
): AnkiNoteTypeProfile | undefined {
  return profiles.find((profile) => profileMatchesModel(profile, model));
}

function isValidStoredProfile(value: unknown): value is AnkiNoteTypeProfile {
  return validateAnkiProfile(value).ok;
}

function roleInfoForField(
  profile: AnkiNoteTypeProfile,
  field: string
): { role: AnkiProfileRole; slotIndex: number; slotCount: number } | null {
  for (const role of ANKI_PROFILE_ROLES) {
    const slots = getRoleSlots(profile.roles[role]);
    const slotIndex = slots.indexOf(field);
    if (slotIndex >= 0) {
      return { role, slotIndex, slotCount: slots.length };
    }
  }
  return null;
}

function isAutomaticExtraField(profile: AnkiNoteTypeProfile, field: string): boolean {
  return [profile.extras?.posField, profile.extras?.timestampField, profile.extras?.definitionField].includes(field);
}

export function useAnkiProfileSettings(options: UseAnkiProfileSettingsOptions): AnkiProfileSettingsController {
  const builtinProfiles = ref<AnkiNoteTypeProfile[]>([]);
  const customProfile = ref<AnkiNoteTypeProfile | null>(null);
  const activeProfileId = ref('custom');
  const catalog = ref<AnkiCatalog | null>(null);
  const validation = ref<AnkiProfileValidation | null>(null);
  const validationError = ref('');
  const catalogError = ref('');
  const isLoading = ref(false);
  const syncAfterAdd = ref(false);
  let lastCatalogUrl = '';
  let pendingBuiltinProfiles: Promise<void> | null = null;

  const activeProfile = computed<AnkiNoteTypeProfile | null>(() => {
    if (activeProfileId.value === 'custom') {
      const custom = customProfile.value;
      return custom
        ? builtinProfiles.value.reduce((profile, builtin) => withBuiltinWordAudioMapping(profile, builtin), custom)
        : null;
    }
    return builtinProfiles.value.find((profile) => profile.id === activeProfileId.value) ?? null;
  });
  const selectedModel = computed(
    () => catalog.value?.models.find((model) => model.name === options.noteType.value.trim()) ?? null
  );
  const profileOptions = computed<AnkiProfileOption[]>(() => {
    const builtins = builtinProfiles.value.map((profile) => ({
      id: profile.id,
      label: profile.displayName,
      kind: 'builtin' as const
    }));
    return [...builtins, { id: 'custom', label: t('anki.profile.customLabel'), kind: 'custom' as const }];
  });
  const decks = computed(() => catalog.value?.decks ?? []);
  const models = computed(() => catalog.value?.models.map((model) => model.name) ?? []);
  const fieldNames = computed(() => selectedModel.value?.fieldNames ?? []);
  const connectionState = computed<AnkiConnectionState>(() => {
    if (!options.connectUrl.value.trim()) {
      return 'unconfigured';
    }
    if (isLoading.value) {
      return 'checking';
    }
    return catalog.value ? 'connected' : 'disconnected';
  });
  const imageSlotAligned = computed(() => (activeProfile.value ? isImageSlotAligned(activeProfile.value) : false));
  const fieldRows = computed<AnkiFieldRow[]>(() => {
    const profile = activeProfile.value;
    const templates = profile?.templates ?? {};
    return fieldNames.value.map((field) => {
      const info = profile ? roleInfoForField(profile, field) : null;
      const role = info?.role ?? null;
      const extraKind: AnkiFieldRow['extraKind'] = profile
        ? profile.extras?.posField === field
          ? 'pos'
          : profile.extras?.timestampField === field
            ? 'timestamp'
            : profile.extras?.definitionField === field
              ? 'definition'
              : null
        : null;
      return {
        field,
        template: templates[field] ?? '',
        role,
        slotIndex: info?.slotIndex ?? null,
        slotCount: info?.slotCount ?? 0,
        defaultTemplate: profile && role ? defaultTemplateForRole(profile, role) : null,
        extraKind,
        isExtra: extraKind !== null,
        canMapAsImage: Boolean(profile) && extraKind === null && (role === null || role === 'image')
      };
    });
  });
  const duplicatePolicy = computed<AnkiDuplicatePolicy>(() => activeProfile.value?.duplicate?.policy ?? 'skip');
  const duplicateMatchField = computed(
    () => activeProfile.value?.duplicate?.matchField ?? getRoleSlots(activeProfile.value?.roles.word)[0] ?? ''
  );

  function toCustomDraft(base: AnkiNoteTypeProfile | null): AnkiNoteTypeProfile {
    const draft = base
      ? cloneProfile(base)
      : draftProfileFromModel(options.noteType.value.trim(), fieldNames.value, options.deckName.value);
    const next = materializeProfileTemplates(draft);
    next.id = 'custom';
    next.displayName = t('anki.profile.customLabel');
    next.source = { ...(next.source ?? {}), generatedBy: 'manual' };
    return next;
  }

  function persistProfiles(): void {
    try {
      const payload: StoredAnkiProfiles = {
        customProfile: customProfile.value,
        activeProfileId: activeProfileId.value,
        syncAfterAdd: syncAfterAdd.value
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // localStorage 不可用：当前会话仍可用，不阻断设置页。
    }
  }

  function restoreProfiles(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as StoredAnkiProfiles;
      if (parsed.customProfile && isValidStoredProfile(parsed.customProfile)) {
        customProfile.value = parsed.customProfile;
      }
      if (typeof parsed.activeProfileId === 'string' && parsed.activeProfileId.trim()) {
        activeProfileId.value = parsed.activeProfileId.trim();
      }
      if (typeof parsed.syncAfterAdd === 'boolean') {
        syncAfterAdd.value = parsed.syncAfterAdd;
      }
    } catch {
      // 损坏的本地数据：保持默认，不阻断设置页。
    }
  }

  async function loadBuiltinProfiles(): Promise<void> {
    if (builtinProfiles.value.length > 0) return;
    if (!pendingBuiltinProfiles) {
      const label = t('anki.profile.profilesRequest');
      pendingBuiltinProfiles = withRequestTimeout(
        apiGet<AnkiNoteTypeProfile[]>('/api/anki/profiles', label),
        5_000,
        label
      )
        .then((profiles) => {
          builtinProfiles.value = profiles;
        })
        .finally(() => {
          pendingBuiltinProfiles = null;
        });
    }
    await pendingBuiltinProfiles;
  }

  let validationSeq = 0;
  async function validateActive(): Promise<void> {
    const profile = activeProfile.value;
    const modelName = options.noteType.value.trim();
    if (!catalog.value || !profile || !modelName) {
      validation.value = null;
      validationError.value = '';
      return;
    }
    const seq = ++validationSeq;
    validationError.value = '';
    try {
      const result = await apiPost<AnkiProfileValidation>(
        '/api/anki/profile/validate',
        t('anki.profile.validateRequest'),
        {
          url: options.connectUrl.value,
          profile,
          modelName
        }
      );
      if (seq === validationSeq) {
        validation.value = result;
      }
    } catch (error) {
      if (seq === validationSeq) {
        validation.value = null;
        validationError.value = apiErrorMessage(error, t('anki.profile.validateFailed'));
      }
    }
  }

  function selectProfile(id: string): void {
    if (id === 'custom') {
      if (!customProfile.value) {
        customProfile.value = toCustomDraft(activeProfile.value);
      }
      activeProfileId.value = 'custom';
      persistProfiles();
      void validateActive();
      return;
    }

    if (!builtinProfiles.value.some((profile) => profile.id === id)) {
      return;
    }

    activeProfileId.value = id;
    const profile = activeProfile.value;
    if (profile?.defaultDeck) {
      options.deckName.value = profile.defaultDeck;
      options.persist();
    }
    if (profile && catalog.value) {
      const model = catalog.value.models.find((candidate) => profileMatchesModel(profile, candidate));
      if (model && options.noteType.value.trim() !== model.name) {
        options.noteType.value = model.name;
        options.persist();
      } else if (!model && options.noteType.value.trim()) {
        // 内置卡组在当前 Anki 中没有匹配模型：清掉旧笔记类型，避免下一次刷新
        // 把用户刚选中的内置卡组悄悄换成别的 profile。fieldWarning 会提示刷新/换模型。
        options.noteType.value = '';
        options.persist();
      }
    }
    persistProfiles();
    void validateActive();
  }

  async function refresh(): Promise<void> {
    isLoading.value = true;
    catalogError.value = '';
    try {
      const url = options.connectUrl.value.trim();
      if (url !== lastCatalogUrl) {
        catalog.value = null;
      }
      if (url) {
        try {
          catalog.value = await apiPost<AnkiCatalog>('/api/anki/catalog', t('anki.profile.catalogRequest'), { url });
          lastCatalogUrl = url;
        } catch {
          // 启动早期 / AnkiConnect 短暂忙时可能瞬时失败；重试一次再报错。
          try {
            await new Promise((resolve) => setTimeout(resolve, 350));
            catalog.value = await apiPost<AnkiCatalog>('/api/anki/catalog', t('anki.profile.catalogRequest'), { url });
            lastCatalogUrl = url;
          } catch (error) {
            catalog.value = null;
            lastCatalogUrl = '';
            catalogError.value = apiErrorMessage(error, t('anki.profile.catalogFailed'));
          }
        }
      } else {
        catalog.value = null;
        lastCatalogUrl = '';
      }
      await loadBuiltinProfiles();

      // 旧 localStorage / 手填值可能指向已不存在的笔记类型：归一化到当前匹配的模型，
      // 避免 UI 把“笔记类型不在列表”误报成“字段无法读取”。
      if (
        options.noteType.value.trim() &&
        catalog.value &&
        !catalog.value.models.some((model) => model.name === options.noteType.value.trim())
      ) {
        const matched = catalog.value.models.find((model) => Boolean(model.matchedProfileId));
        if (matched) {
          options.noteType.value = matched.name;
          options.persist();
        }
      }

      const matchedProfileIdForModel = (model: AnkiCatalogModel): string => model.matchedProfileId ?? '';
      const modelForNoteType = catalog.value?.models.find((model) => model.name === options.noteType.value.trim());
      const modelMatchedId = modelForNoteType ? matchedProfileIdForModel(modelForNoteType) : '';
      const matchedModel = catalog.value?.models.find((model) => Boolean(matchedProfileIdForModel(model)));
      const matchedModelId = matchedModel ? matchedProfileIdForModel(matchedModel) : '';
      const activeBuiltin = builtinProfiles.value.find((profile) => profile.id === activeProfileId.value);

      if (activeProfileId.value !== 'custom' && !activeBuiltin) {
        activeProfileId.value = modelMatchedId || matchedModelId || 'custom';
        persistProfiles();
      } else if (activeProfileId.value === 'custom' && !customProfile.value) {
        const matched = modelMatchedId || matchedModelId;
        if (matched) {
          activeProfileId.value = matched;
          persistProfiles();
        }
      }

      if (!options.noteType.value.trim() && catalog.value) {
        const profile = activeProfile.value;
        const matchedModelForProfile = profile
          ? catalog.value.models.find((model) => profileMatchesModel(profile, model))
          : matchedModel;
        if (matchedModelForProfile) {
          options.noteType.value = matchedModelForProfile.name;
          options.persist();
        }
      }
      if (!options.deckName.value.trim() && activeProfile.value?.defaultDeck) {
        options.deckName.value = activeProfile.value.defaultDeck;
        options.persist();
      }
      if (catalog.value) {
        await validateActive();
      } else {
        validation.value = null;
        validationError.value = '';
      }
    } catch (error) {
      catalogError.value = apiErrorMessage(error, t('anki.profile.readInfoFailed'));
    } finally {
      isLoading.value = false;
    }
  }

  async function handleModelChange(name: string): Promise<void> {
    options.noteType.value = name;
    options.persist();
    const model = catalog.value?.models.find((candidate) => candidate.name === name);
    if (!model) {
      await validateActive();
      return;
    }
    const matched = findProfileForModel(builtinProfiles.value, model);
    if (matched) {
      activeProfileId.value = matched.id;
      persistProfiles();
      await validateActive();
      return;
    }
    customProfile.value = draftProfileFromModel(model.name, model.fieldNames, options.deckName.value);
    activeProfileId.value = 'custom';
    persistProfiles();
    await validateActive();
  }

  function handleDeckChange(name: string): void {
    options.deckName.value = name;
    options.persist();
  }

  function updateFieldTemplate(field: string, template: string): void {
    if (!field) {
      return;
    }
    const next = toCustomDraft(activeProfile.value);
    const nextTemplates = { ...(next.templates ?? {}) };
    if (template.trim()) {
      nextTemplates[field] = template;
    } else {
      delete nextTemplates[field];
    }
    if (Object.keys(nextTemplates).length > 0) {
      next.templates = nextTemplates;
    } else {
      delete next.templates;
    }
    customProfile.value = next;
    activeProfileId.value = 'custom';
    persistProfiles();
    void validateActive();
  }

  function setImageFieldRole(field: string, enabled: boolean): void {
    const target = field.trim();
    if (!target) {
      return;
    }
    const next = toCustomDraft(activeProfile.value);
    const currentImageFields = getRoleSlots(next.roles.image);
    const currentlyImage = currentImageFields.includes(target);
    if (enabled === currentlyImage) {
      return;
    }
    if (enabled) {
      const owner = roleInfoForField(next, target);
      if ((owner && owner.role !== 'image') || isAutomaticExtraField(next, target)) {
        return;
      }
    }

    const imageFields = enabled
      ? [...currentImageFields, target]
      : currentImageFields.filter((slot) => slot !== target);
    const nextRoles = { ...next.roles };
    if (imageFields.length === 0) {
      delete nextRoles.image;
    } else if (imageFields.length === 1) {
      nextRoles.image = { field: imageFields[0] };
    } else {
      nextRoles.image = { fields: imageFields };
    }
    next.roles = nextRoles;

    const nextTemplates = { ...(next.templates ?? {}) };
    if (enabled) {
      if (!Object.prototype.hasOwnProperty.call(nextTemplates, target)) {
        nextTemplates[target] = '{image}';
      }
    } else if (nextTemplates[target]?.trim() === '{image}') {
      delete nextTemplates[target];
    }
    if (Object.keys(nextTemplates).length > 0) {
      next.templates = nextTemplates;
    } else {
      delete next.templates;
    }

    customProfile.value = next;
    activeProfileId.value = 'custom';
    persistProfiles();
    void validateActive();
  }

  function copyActiveToCustom(overwrite = false): boolean {
    const base = activeProfile.value;
    if (!base) {
      return false;
    }
    if (customProfile.value && !overwrite) {
      return false;
    }
    customProfile.value = toCustomDraft(base);
    activeProfileId.value = 'custom';
    persistProfiles();
    void validateActive();
    return true;
  }

  function setDuplicatePolicy(policy: AnkiDuplicatePolicy): void {
    const next = toCustomDraft(activeProfile.value);
    next.duplicate = { ...(next.duplicate ?? {}), policy };
    if (policy === 'append') {
      next.append = {
        ...(next.append ?? {}),
        slots: Math.max(getSentenceSlotCount(next), 1),
        preferEmpty: true
      };
    }
    customProfile.value = next;
    activeProfileId.value = 'custom';
    persistProfiles();
    void validateActive();
  }

  function setDuplicateMatchField(field: string): void {
    const next = toCustomDraft(activeProfile.value);
    const duplicate = { ...(next.duplicate ?? { policy: 'skip' as const }) };
    if (field.trim()) {
      duplicate.matchField = field.trim();
    } else {
      delete duplicate.matchField;
    }
    next.duplicate = duplicate;
    customProfile.value = next;
    activeProfileId.value = 'custom';
    persistProfiles();
    void validateActive();
  }

  function setSyncAfterAdd(value: boolean): void {
    syncAfterAdd.value = value;
    persistProfiles();
  }

  function toPayloadExtras(): {
    profile?: AnkiNoteTypeProfile;
    syncAfterAdd?: boolean;
  } {
    return {
      ...(activeProfile.value ? { profile: activeProfile.value } : {}),
      ...(syncAfterAdd.value ? { syncAfterAdd: true } : {})
    };
  }

  restoreProfiles();

  return reactive({
    connectUrl: options.connectUrl,
    deckName: options.deckName,
    noteType: options.noteType,
    builtinProfiles,
    customProfile,
    activeProfileId,
    activeProfile,
    profileOptions,
    fieldRows,
    duplicatePolicy,
    duplicateMatchField,
    catalog,
    decks,
    models,
    fieldNames,
    validation,
    validationError,
    catalogError,
    connectionState,
    imageSlotAligned,
    isLoading,
    syncAfterAdd,
    refresh,
    loadBuiltinProfiles,
    selectProfile,
    handleModelChange,
    handleDeckChange,
    copyActiveToCustom,
    setDuplicatePolicy,
    setDuplicateMatchField,
    updateFieldTemplate,
    setImageFieldRole,
    setSyncAfterAdd,
    toPayloadExtras
  }) as unknown as AnkiProfileSettingsController;
}
