/**
 * Anki 笔记类型 profile 引擎：契约 validator / 内置 5mdld / 匹配 / 只读校验 /
 * 字段组装（注音、ruby、bold、none）/ 去重策略 / 标签 / 同步 / catalog。
 *
 * 环境无关：stub `globalThis.fetch`（AnkiConnect 的 HTTP 面），不触真实 Anki、不切片音频。
 * 真实出卡是手动 E2E（`apps/desktop/tests/manual-anki-e2e.mjs`）。
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateAnkiProfile, getSentenceSlotCount } from '../src/shared/types/ankiProfile.ts';
import {
  appendToExistingNoteByProfile,
  buildFields,
  buildTags,
  findDuplicateByField,
  getAnkiCatalog,
  getBuiltinProfiles,
  matchProfile,
  syncAfterAdd,
  validateProfileAgainstModel
} from '../src/main/services/ankiProfileService.ts';
import { submitAnkiCard } from '../src/main/services/ankiService.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');

const NO_MATCH_WARNING = '未在例句中找到目标词，已出卡但未高亮';
const HTML_WHITESPACE_CLEANUP_SCRIPT = `<script>
  el.innerHTML = el.innerHTML
    .replace(/\\s*\\n\\s*/g, '')
    .replace(/>\\s+</g, '><')
    .replace(/(<[^>]+>)|\\s+/g, (m, tag) => tag || '');
</script>`;

// ── 夹具 ──────────────────────────────────────────────────────────────────

const EGGROLLS_MODEL = 'eggrolls-JLPT10k-v3.5';

/** 36 字段形状（与真实卡组一致；`omit` 用来构造字段不全的模型）。 */
function eggrollsFields({ omit = [] } = {}) {
  const fields = [
    'NoteID',
    'VocabKanji',
    'VocabPitch',
    'VocabPoS',
    'VocabFurigana',
    'VocabDefSC',
    'VocabDefTC',
    'VocabPlus',
    'VocabAudio'
  ];
  for (const slot of [1, 2, 3, 4]) {
    fields.push(
      `SentType${slot}`,
      `SentKanji${slot}`,
      `SentFurigana${slot}`,
      `SentDefSC${slot}`,
      `SentDefTC${slot}`,
      `SentAudio${slot}`
    );
  }
  fields.push('Order', 'Alt1', 'Alt2');
  return fields.filter((field) => !omit.includes(field));
}

const GENERIC_FIELDS = ['Word', 'WordReading', 'Sentence', 'SentenceReading', 'Translation', 'SentenceAudio'];

function genericProfile(overrides = {}) {
  return {
    schemaVersion: 1,
    kind: 'anki-note-type-profile',
    id: 'generic-single',
    displayName: 'Generic single-slot',
    match: { modelName: '^Generic$', requiredFields: ['Word', 'Sentence'] },
    defaultDeck: 'Generic',
    roles: {
      word: { field: 'Word' },
      wordReading: { field: 'WordReading' },
      sentence: { field: 'Sentence' },
      sentenceReading: { field: 'SentenceReading' },
      sentenceTranslation: { field: 'Translation' },
      sentenceAudio: { field: 'SentenceAudio' }
    },
    highlight: { target: 'sentence', syntax: 'bold', wrap: 'b', allOccurrences: true },
    append: { slots: 1, preferEmpty: true },
    duplicate: { policy: 'skip' },
    tags: { fixed: ['okashi'] },
    ...overrides
  };
}

const SENTENCE_TOKENS = [
  { surface: '私', base: '私', reading: 'ワタシ' },
  { surface: 'は', base: 'は' },
  { surface: '茄子', base: '茄子', reading: 'ナス' },
  { surface: 'が', base: 'が' },
  { surface: '好き', base: '好き', reading: 'スキ' },
  { surface: 'だ', base: 'だ' },
  { surface: '。', base: '。' }
];

function fieldData(overrides = {}) {
  return {
    baseForm: '茄子',
    reading: 'なす',
    selectedLines: [
      {
        time: 1,
        rawText: '私は 茄子が好きだ。',
        translationText: '我喜欢茄子',
        tokens: SENTENCE_TOKENS
      }
    ],
    audioFilename: 'okashi_x.mp3',
    ...overrides
  };
}

function ankiPayload(overrides = {}) {
  return {
    baseForm: '茄子',
    reading: 'なす',
    songId: 'song-1',
    selectedLines: [
      {
        time: 1,
        rawText: '私は 茄子が好きだ。',
        translationText: '我喜欢茄子',
        tokens: SENTENCE_TOKENS
      }
    ],
    deckName: 'Generic',
    noteType: 'Generic',
    ankiConnectUrl: 'http://anki-profile-test',
    audioFilePath: 'F:/music/not-there.flac',
    audioStartSec: 1,
    audioEndSec: 2,
    songVolumeGain: 0.5,
    ...overrides
  };
}

/** 5mdld 正面模板在浏览器 `el.innerHTML` 上执行的 `.SentDef` 空白清洗。 */
function normalizeFiveMdldSentDef(html) {
  return html
    .replace(/\s*\n\s*/g, '')
    .replace(/>\s+</g, '><')
    .replace(/(<[^>]+>)|\s+/g, (_match, tag) => tag || '');
}

function visibleFiveMdldText(html) {
  return normalizeFiveMdldSentDef(html)
    .replaceAll('&nbsp;', ' ')
    .replaceAll('<wbr>', '')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

/**
 * AnkiConnect stub（与 A 的测试同一模式）：按 action 分派并记录调用。
 * 默认的模板 / 卡片字段 / 样式都是「干净」的，避免校验用例互相污染。
 */
function stubAnkiConnect({ models = {}, handlers = {} } = {}) {
  const calls = [];
  const fieldNamesOf = (modelName) => models[modelName]?.fieldNames ?? [];
  const responses = {
    deckNames: () => ['Default'],
    modelNames: () => Object.keys(models),
    modelFieldNames: ({ modelName }) => fieldNamesOf(modelName),
    modelFieldsOnTemplates: ({ modelName }) => ({
      'Card 1': [fieldNamesOf(modelName), fieldNamesOf(modelName)]
    }),
    modelTemplates: () => ({ 'Card 1': { Front: '', Back: '' } }),
    modelStyling: () => ({ css: '' }),
    findNotes: () => [],
    notesInfo: () => [],
    addNote: () => 1001,
    updateNoteFields: () => null,
    storeMediaFile: ({ filename }) => filename,
    deleteMediaFile: () => null,
    sync: () => null,
    ...handlers
  };

  globalThis.fetch = async (url, init) => {
    const request = JSON.parse(init.body);
    calls.push({ url, action: request.action, params: request.params ?? {} });
    const stub = responses[request.action];
    if (!stub) {
      throw new Error(`未预期的 AnkiConnect action: ${request.action}`);
    }
    return { ok: true, json: async () => ({ result: stub(request.params ?? {}), error: null }) };
  };

  return { calls, responses };
}

const actions = (calls) => calls.map((call) => call.action);

afterEach(() => {
  delete globalThis.fetch;
});

// ── 1. Validator ─────────────────────────────────────────────────────────

test('内置 5mdld profile 通过 TS validator', () => {
  const builtin = getBuiltinProfiles()[0];
  const validated = validateAnkiProfile(builtin);
  assert.equal(validated.ok, true, validated.ok ? '' : validated.errors.join('; '));
});

test('通用单槽 profile（Word/Sentence/Translation/SentenceAudio）同样合法', () => {
  const fixture = genericProfile();
  const validated = validateAnkiProfile(fixture);
  assert.equal(validated.ok, true, validated.ok ? '' : validated.errors.join('; '));
});

test('非法 profile：未知 schemaVersion / 缺必填角色 / 缺 id / 未知角色 / field+fields 并存 / 非法策略', () => {
  const base = genericProfile();

  const cases = [
    ['未知版本', { ...base, schemaVersion: 2 }],
    ['kind 错误', { ...base, kind: 'something-else' }],
    ['缺 id', { ...base, id: '' }],
    ['缺 displayName', { ...base, displayName: '' }],
    ['缺 word', { ...base, roles: { sentence: { field: 'Sentence' } } }],
    ['缺 sentence', { ...base, roles: { word: { field: 'Word' } } }],
    ['未知角色', { ...base, roles: { ...base.roles, vocab: { field: 'X' } } }],
    ['角色 field+fields 并存', { ...base, roles: { ...base.roles, word: { field: 'Word', fields: ['Word'] } } }],
    ['角色空字段名', { ...base, roles: { ...base.roles, word: { field: '  ' } } }],
    ['非法 highlight.target', { ...base, highlight: { ...base.highlight, target: 'word' } }],
    ['非法 highlight.syntax', { ...base, highlight: { ...base.highlight, syntax: 'magic' } }],
    ['非法 duplicate.policy', { ...base, duplicate: { policy: 'merge' } }],
    ['未知顶层字段', { ...base, extra: true }],
    ['未知 match 字段', { ...base, match: { ...base.match, extra: 'x' } }],
    ['未知角色字段', { ...base, roles: { ...base.roles, word: { field: 'Word', extra: 'x' } } }],
    ['requiredFields 空数组', { ...base, match: { requiredFields: [] } }],
    ['角色 fields 空数组', { ...base, roles: { ...base.roles, word: { fields: [] } } }],
    ['append.slots 非整数', { ...base, append: { slots: 1.5 } }]
  ];

  for (const [label, profile] of cases) {
    const validated = validateAnkiProfile(profile);
    assert.equal(validated.ok, false, `${label} 应被 TS validator 拒绝`);
  }
});

test('槽位一致性：TS validator 拒绝', () => {
  const mismatched = { ...genericProfile(), append: { slots: 3, preferEmpty: true } };
  const validated = validateAnkiProfile(mismatched);
  assert.equal(validated.ok, false);
  assert.match(validated.errors.join('; '), /append\.slots/);
});

test('match.modelName 必须是合法正则：TS validator 拒绝', () => {
  const broken = genericProfile({ match: { modelName: '^(unclosed', requiredFields: ['Word'] } });
  const validated = validateAnkiProfile(broken);
  assert.equal(validated.ok, false);
  assert.match(validated.errors.join('; '), /正则/);
});

// ── 2. 内置 5mdld profile ─────────────────────────────────────────────────

test('内置 5mdld profile：默认牌组 / 字段形状 / 4 槽 / 注音高亮 / append / duplicate / tags', () => {
  const [profile] = getBuiltinProfiles();

  assert.equal(profile.id, 'eggrolls-jlpt10k-v3');
  assert.equal(profile.defaultDeck, 'eggrolls-JLPT10k-v3');
  assert.match(profile.match.modelName, /\\\.\\d\+/, '名称正则允许版本后缀');
  for (const field of ['VocabKanji', 'SentKanji1', 'SentFurigana1', 'SentAudio1', 'SentDefSC1', 'VocabDefSC']) {
    assert.equal(profile.match.requiredFields.includes(field), true, `requiredFields 缺 ${field}`);
  }
  assert.deepEqual(profile.roles.word, { field: 'VocabKanji' });
  assert.deepEqual(profile.roles.wordReading, { field: 'VocabFurigana' });
  for (const role of ['sentence', 'sentenceReading', 'sentenceTranslation', 'sentenceAudio']) {
    assert.equal(profile.roles[role].fields.length, 4, `${role} 应有 4 个槽位`);
  }
  assert.deepEqual(profile.roles.sentence.fields, ['SentKanji1', 'SentKanji2', 'SentKanji3', 'SentKanji4']);
  assert.deepEqual(profile.roles.sentenceReading.fields, [
    'SentFurigana1',
    'SentFurigana2',
    'SentFurigana3',
    'SentFurigana4'
  ]);
  assert.deepEqual(profile.highlight, {
    target: 'sentenceReading',
    syntax: 'anki-furigana',
    wrap: 'b',
    allOccurrences: true
  });
  assert.deepEqual(profile.append, { slots: 4, preferEmpty: true });
  assert.deepEqual(profile.duplicate, { policy: 'append', matchField: 'VocabKanji', scope: 'deck' });
  assert.deepEqual(profile.tags, { fixed: ['okashi'] });
  assert.equal(getSentenceSlotCount(profile), 4);
});

test('生产代码不调用 createModel / updateModelTemplates / updateModelStyling', async () => {
  const sources = await Promise.all(
    [
      'apps/desktop/src/main/services/ankiService.ts',
      'apps/desktop/src/main/services/ankiProfileService.ts',
      'apps/desktop/src/main/services/ankiConnectClient.ts'
    ].map((file) => readFile(path.join(REPO, file), 'utf-8'))
  );

  for (const source of sources) {
    assert.doesNotMatch(
      source,
      /['"](?:createModel|updateModelTemplates|updateModelStyling)['"]/,
      '不得把模型写接口作为 action 调用'
    );
  }
});

// ── 3. 匹配 ──────────────────────────────────────────────────────────────

test('matchProfile：字段形状是判据，名称只影响排序', () => {
  const [byName] = [matchProfile(EGGROLLS_MODEL, eggrollsFields())];
  assert.equal(byName.id, 'eggrolls-jlpt10k-v3');

  const renamed = matchProfile('Author fork v9', eggrollsFields());
  assert.equal(renamed?.id, 'eggrolls-jlpt10k-v3', '字段完整时名字不匹配也仍可识别');
});

test('matchProfile：缺 requiredFields 的模型不匹配', () => {
  assert.equal(matchProfile(EGGROLLS_MODEL, eggrollsFields({ omit: ['SentDefSC1'] })), null);
  assert.equal(matchProfile('Basic', ['Front', 'Back']), null);
});

test('内置 profile registry：全部返回且 language 只是元数据，不参与匹配', () => {
  const builtins = getBuiltinProfiles();
  assert.equal(
    builtins.some((profile) => profile.id === 'eggrolls-jlpt10k-v3'),
    true
  );

  const englishProfile = genericProfile({
    id: 'english-generic',
    displayName: 'English generic',
    language: 'en',
    match: { modelName: '^Generic$', requiredFields: ['Word', 'Sentence'] }
  });
  const matched = matchProfile('Generic', GENERIC_FIELDS, [englishProfile, ...builtins]);
  assert.equal(matched?.id, 'english-generic');
});

test('多内置 profile：同名冲突时按字段与名称排序，5mdld 仍能匹配', () => {
  const englishProfile = genericProfile({
    id: 'english-generic',
    displayName: 'English generic',
    language: 'en',
    match: { modelName: '^Author fork v9$', requiredFields: ['Word', 'Sentence'] }
  });
  const profiles = [englishProfile, ...getBuiltinProfiles()];

  assert.equal(matchProfile('Author fork v9', GENERIC_FIELDS, profiles)?.id, 'english-generic');
  assert.equal(matchProfile(EGGROLLS_MODEL, eggrollsFields(), profiles)?.id, 'eggrolls-jlpt10k-v3');
});

test('英语通用 profile：Word = lemma、Sentence 高亮 surface、Reading 为空', () => {
  const profile = {
    ...genericProfile(),
    roles: {
      word: { field: 'Word' },
      wordReading: { field: 'WordReading' },
      sentence: { field: 'Sentence' },
      sentenceTranslation: { field: 'Translation' },
      sentenceAudio: { field: 'SentenceAudio' }
    },
    highlight: { target: 'sentence', syntax: 'bold', wrap: 'b' }
  };
  const built = buildFields(profile, {
    baseForm: 'build',
    reading: '',
    selectedLines: [
      {
        time: 1,
        rawText: 'I built it yesterday.',
        tokens: [
          { surface: 'I', base: 'I' },
          { surface: 'built', base: 'build' },
          { surface: 'it', base: 'it' },
          { surface: 'yesterday', base: 'yesterday' }
        ]
      }
    ],
    fieldNames: ['Word', 'WordReading', 'Sentence', 'Translation', 'SentenceAudio']
  });

  assert.equal(built.fields.Word, 'build');
  assert.equal(built.fields.WordReading, '');
  assert.match(built.fields.Sentence, /<b>built<\/b>/);
  assert.equal(built.matched, true);
});

// ── 4. 只读校验 ──────────────────────────────────────────────────────────

test('校验：字段全部存在 → ok，resolvedFields 带角色映射', async () => {
  stubAnkiConnect({ models: { [EGGROLLS_MODEL]: { fieldNames: eggrollsFields() } } });

  const result = await validateProfileAgainstModel('http://anki-validate-ok', getBuiltinProfiles()[0], EGGROLLS_MODEL);

  assert.equal(result.ok, true, result.warnings.join('; '));
  assert.deepEqual(result.unresolvedRoles, []);
  assert.deepEqual(result.resolvedFields.word, ['VocabKanji']);
  assert.deepEqual(result.resolvedFields.sentence, ['SentKanji1', 'SentKanji2', 'SentKanji3', 'SentKanji4']);
  assert.equal(result.templateCapabilities, undefined);
});

test('校验：实时模板会清理 innerHTML 文本空白时返回能力', async () => {
  stubAnkiConnect({
    models: { [EGGROLLS_MODEL]: { fieldNames: eggrollsFields() } },
    handlers: {
      modelTemplates: () => ({
        'Card 1': { Front: `<div class="SentDef"></div>${HTML_WHITESPACE_CLEANUP_SCRIPT}`, Back: '' }
      })
    }
  });

  const result = await validateProfileAgainstModel(
    'http://anki-validate-whitespace',
    getBuiltinProfiles()[0],
    EGGROLLS_MODEL
  );

  assert.equal(result.ok, true, result.warnings.join('; '));
  assert.deepEqual(result.templateCapabilities, { stripsHtmlTextWhitespace: true });
});

test('校验：模型不存在 → ok:false，所有角色未解决', async () => {
  stubAnkiConnect({ models: { Other: { fieldNames: ['Front'] } } });

  const result = await validateProfileAgainstModel('http://anki-validate-missing', getBuiltinProfiles()[0], 'Nope');

  assert.equal(result.ok, false);
  assert.match(result.warnings.join('; '), /找不到笔记类型「Nope」/);
  assert.equal(result.unresolvedRoles.includes('word'), true);
});

test('校验：必填角色缺字段 → ok:false；可选角色缺字段 → warning 但仍可写', async () => {
  const profile = getBuiltinProfiles()[0];

  stubAnkiConnect({
    models: { [EGGROLLS_MODEL]: { fieldNames: eggrollsFields() } }
  });
  const optionalMissing = {
    ...profile,
    roles: {
      ...profile.roles,
      wordReading: { field: 'GhostReading' }
    }
  };
  const optional = await validateProfileAgainstModel('http://anki-validate-optional', optionalMissing, EGGROLLS_MODEL);
  assert.equal(optional.ok, true, optional.warnings.join('; '));
  assert.equal(optional.unresolvedRoles.includes('wordReading'), true);
  assert.match(optional.warnings.join('; '), /GhostReading/);

  const requiredMissing = { ...profile, roles: { ...profile.roles, word: { field: 'GhostWord' } } };
  const required = await validateProfileAgainstModel('http://anki-validate-required', requiredMissing, EGGROLLS_MODEL);
  assert.equal(required.ok, false);
  assert.equal(required.unresolvedRoles.includes('word'), true);
});

test('校验：字段不在任何模板上 → warning（写了也看不到）', async () => {
  stubAnkiConnect({
    models: { [EGGROLLS_MODEL]: { fieldNames: eggrollsFields() } },
    handlers: {
      modelFieldsOnTemplates: () => ({ 'Card 1': [['VocabKanji'], ['VocabKanji']] })
    }
  });

  const result = await validateProfileAgainstModel(
    'http://anki-validate-not-on-template',
    getBuiltinProfiles()[0],
    EGGROLLS_MODEL
  );

  assert.equal(result.ok, true, result.warnings.join('; '));
  assert.match(result.warnings.join('; '), /不在任何卡片模板上/);
});

test('校验：{{text:}} 剥 HTML → warning；{{cloze:}} → 明确不支持（ok:false）', async () => {
  const profile = getBuiltinProfiles()[0];

  stubAnkiConnect({
    models: { [EGGROLLS_MODEL]: { fieldNames: eggrollsFields() } },
    handlers: {
      modelTemplates: () => ({
        'Card 1': { Front: '{{text:SentKanji1}}', Back: '{{furigana:SentFurigana1}}' }
      })
    }
  });
  const text = await validateProfileAgainstModel('http://anki-validate-text', profile, EGGROLLS_MODEL);
  assert.equal(text.ok, true, text.warnings.join('; '));
  assert.match(text.warnings.join('; '), /\{\{text:\.\.\.\}\}/);
  assert.match(text.warnings.join('; '), /SentKanji1/);

  stubAnkiConnect({
    models: { [EGGROLLS_MODEL]: { fieldNames: eggrollsFields() } },
    handlers: { modelTemplates: () => ({ 'Card 1': { Front: '{{cloze:VocabKanji}}' } }) }
  });
  const cloze = await validateProfileAgainstModel('http://anki-validate-cloze', profile, EGGROLLS_MODEL);
  assert.equal(cloze.ok, false);
  assert.match(cloze.warnings.join('; '), /cloze/);
});

test('校验：CSS 重置 <b>/<strong> → 只 warning，不改 CSS', async () => {
  stubAnkiConnect({
    models: { [EGGROLLS_MODEL]: { fieldNames: eggrollsFields() } },
    handlers: {
      modelStyling: () => ({ css: '.card b, .card strong { font-weight: inherit; }' })
    }
  });

  const result = await validateProfileAgainstModel('http://anki-validate-css', getBuiltinProfiles()[0], EGGROLLS_MODEL);

  assert.equal(result.ok, true, result.warnings.join('; '));
  assert.match(result.warnings.join('; '), /CSS/);
});

test('校验：卡组自己给 <b> 上了颜色时不报 CSS 警告（5mdld 的真实形态）', async () => {
  stubAnkiConnect({
    models: { [EGGROLLS_MODEL]: { fieldNames: eggrollsFields() } },
    handlers: {
      modelStyling: () => ({
        css: [
          '.SentFurigana b, .SentFurigana strong { color: var(--fg-highlight-orange); }',
          '.card b, .card strong { font-weight: inherit; }'
        ].join('\n')
      })
    }
  });

  const result = await validateProfileAgainstModel(
    'http://anki-validate-css-styled',
    getBuiltinProfiles()[0],
    EGGROLLS_MODEL
  );

  assert.equal(result.ok, true, result.warnings.join('; '));
  assert.doesNotMatch(result.warnings.join('; '), /CSS/);
});

test('校验：append.slots 与槽位数量不一致 → warning，append 策略下 ok:false', async () => {
  const profile = { ...getBuiltinProfiles()[0], append: { slots: 3 } };
  stubAnkiConnect({ models: { [EGGROLLS_MODEL]: { fieldNames: eggrollsFields() } } });

  const result = await validateProfileAgainstModel('http://anki-validate-slots', profile, EGGROLLS_MODEL);

  assert.equal(result.ok, false);
  assert.match(result.warnings.join('; '), /append\.slots（3）/);
});

// ── 5. 字段组装 ──────────────────────────────────────────────────────────

test('5mdld 组装：纯文本例句 + 注音高亮 + 词性 / NoteID / 空释义 + 音频', () => {
  const built = buildFields(getBuiltinProfiles()[0], {
    ...fieldData({ pos: '名詞' }),
    fieldNames: eggrollsFields()
  });

  assert.equal(built.fields.VocabKanji, '茄子');
  assert.equal(built.fields.VocabFurigana, 'なす');
  assert.equal(built.fields.VocabPoS, '名詞');
  assert.equal(built.fields.VocabDefSC, '');
  assert.match(built.fields.NoteID, /^\d+$/);
  assert.equal(built.fields.SentKanji1, '私は 茄子が好きだ。');
  assert.equal(built.fields.SentFurigana1, '私[わたし]は <b>茄子[なす]</b>が 好き[すき]だ。');
  assert.equal(built.fields.SentDefSC1, '我喜欢茄子');
  assert.equal(built.fields.SentAudio1, '[sound:okashi_x.mp3]');
  assert.equal(built.fields.SentKanji2, '');
  assert.equal(built.fields.SentFurigana4, '');
  assert.deepEqual(built.warnings, []);
  assert.equal(built.sentenceSlots, 4);
});

test('5mdld 组装：单词释义写入独立字段并安全转义换行', () => {
  const built = buildFields(getBuiltinProfiles()[0], {
    ...fieldData({ definition: '第一义项 <b>x</b>\n第二义项 & y' }),
    fieldNames: eggrollsFields()
  });

  assert.equal(built.fields.VocabDefSC, '第一义项 &lt;b&gt;x&lt;/b&gt;<br>第二义项 &amp; y');
});

test('逐句模式字段：歌词、译文、词条与读音按 HTML 实体转义', () => {
  const built = buildFields(getBuiltinProfiles()[0], {
    ...fieldData({
      baseForm: 'A&B',
      reading: 'R<1',
      selectedLines: [
        {
          time: 1,
          rawText: 'I <b>love</b> & you',
          translationText: '<i>爱</i> & 你'
        }
      ]
    }),
    fieldNames: eggrollsFields()
  });

  assert.equal(built.fields.VocabKanji, 'A&amp;B');
  assert.equal(built.fields.VocabFurigana, 'R&lt;1');
  assert.equal(built.fields.SentKanji1, 'I &lt;b&gt;love&lt;/b&gt; &amp; you');
  assert.equal(built.fields.SentDefSC1, '&lt;i&gt;爱&lt;/i&gt; &amp; 你');
});

test('5mdld 组装：英文译文经模板空白清洗后仍完整保留词间空格', () => {
  const rawText = 'かき鳴らせ 光のファズで';
  const tokens = [
    { surface: 'かき鳴らせ', base: 'かき鳴らせ', reading: 'カキナラセ' },
    { surface: '光', base: '光', reading: 'ヒカリ' },
    { surface: 'の', base: 'の' },
    { surface: 'ファズ', base: 'ファズ' },
    { surface: 'で', base: 'で' }
  ];

  for (const translationText of ['Strum it loud with a fuzz of light', 'I want to make the thunder roar']) {
    const built = buildFields(getBuiltinProfiles()[0], {
      ...fieldData({
        baseForm: '光',
        selectedLines: [{ time: 39.66, rawText, translationText, tokens }],
        templateCapabilities: { stripsHtmlTextWhitespace: true }
      }),
      fieldNames: eggrollsFields()
    });
    const encoded = translationText.replaceAll(' ', '&nbsp;<wbr>');

    assert.equal(built.fields.SentKanji1, rawText);
    assert.match(built.fields.SentFurigana1, /<b>光\[ひかり\]<\/b>/);
    assert.equal(built.fields.SentDefSC1, encoded);
    assert.equal(normalizeFiveMdldSentDef(built.fields.SentDefSC1), encoded);
    assert.equal(visibleFiveMdldText(built.fields.SentDefSC1), translationText);
  }
});

test('5mdld 组装：英文词间空格被保护，日文注音分隔空格仍为 ASCII 且日文例句不变', () => {
  const built = buildFields(getBuiltinProfiles()[0], {
    ...fieldData({
      baseForm: '光',
      reading: 'ひかり',
      templateCapabilities: { stripsHtmlTextWhitespace: true },
      selectedLines: [
        {
          time: 1,
          rawText: 'I love 光 today',
          tokens: [
            { surface: 'I', base: 'I' },
            { surface: 'love', base: 'love' },
            { surface: '光', base: '光', reading: 'ヒカリ' },
            { surface: 'today', base: 'today' }
          ]
        }
      ]
    }),
    fieldNames: eggrollsFields()
  });
  const japanese = buildFields(getBuiltinProfiles()[0], {
    ...fieldData({ templateCapabilities: { stripsHtmlTextWhitespace: true } }),
    fieldNames: eggrollsFields()
  });

  assert.equal(built.fields.SentKanji1, 'I&nbsp;<wbr>love&nbsp;<wbr>光&nbsp;<wbr>today');
  assert.equal(built.fields.SentFurigana1, 'I&nbsp;<wbr>love&nbsp;<wbr> <b>光[ひかり]</b>&nbsp;<wbr>today');
  assert.equal(japanese.fields.SentFurigana1, '私[わたし]は <b>茄子[なす]</b>が 好き[すき]だ。');
});

test('5mdld 组装：标点与引号之间的英文空格在原文、读法和译文中均可显示', () => {
  const result = buildFields(
    getBuiltinProfiles()[0],
    fieldData({
      baseForm: 'hello',
      templateCapabilities: { stripsHtmlTextWhitespace: true },
      selectedLines: [
        {
          time: 1,
          rawText: 'He said,',
          translationText: 'He said,',
          tokens: [
            { surface: 'He', base: 'he' },
            { surface: 'said', base: 'say' },
            { surface: ',', base: ',' }
          ]
        },
        {
          time: 2,
          rawText: '"hello"',
          translationText: '"hello"',
          tokens: [
            { surface: '"', base: '"' },
            { surface: 'hello', base: 'hello' },
            { surface: '"', base: '"' }
          ]
        }
      ]
    })
  );

  assert.equal(result.fields.SentKanji1, 'He&nbsp;<wbr>said,;&nbsp;<wbr>&quot;hello&quot;');
  assert.equal(visibleFiveMdldText(result.fields.SentKanji1), 'He said,; "hello"');
  assert.equal(result.fields.SentFurigana1, 'He&nbsp;<wbr>said,;&nbsp;<wbr>&quot;<b>hello</b>&quot;');
  assert.equal(visibleFiveMdldText(result.fields.SentFurigana1), 'He said,; "<b>hello</b>"');
  assert.equal(visibleFiveMdldText(result.fields.SentDefSC1), 'He said,; "hello"');
});

test('通用 profile：多行英文的默认字段与模板字段保留空格、标点和高亮', () => {
  const selectedLines = [
    {
      time: 1,
      rawText: 'I kept the door',
      translationText: 'Keep the door',
      tokens: [
        { surface: 'I', base: 'I' },
        { surface: 'kept', base: 'keep' },
        { surface: 'the', base: 'the' },
        { surface: 'door', base: 'door' }
      ]
    },
    {
      time: 2,
      rawText: 'open, for your echo!',
      translationText: 'open, for your echo!',
      tokens: [
        { surface: 'open', base: 'open' },
        { surface: ',', base: ',' },
        { surface: 'for', base: 'for' },
        { surface: 'your', base: 'your' },
        { surface: 'echo', base: 'echo' },
        { surface: '!', base: '!' }
      ]
    }
  ];
  const data = {
    ...fieldData({ baseForm: 'echo', reading: '', selectedLines }),
    fieldNames: GENERIC_FIELDS
  };
  const templateProfile = genericProfile({
    templates: {
      Sentence: '{sentenceFurigana}',
      SentenceReading: '{sentence}',
      Translation: 'Meaning: {translation}'
    }
  });

  const defaults = buildFields(genericProfile(), data);
  const templated = buildFields(templateProfile, data);

  assert.equal(defaults.fields.Sentence, 'I kept the door; open, for your <b>echo</b>!');
  assert.equal(defaults.fields.SentenceReading, 'I kept the door; open, for your echo!');
  assert.equal(defaults.fields.Translation, 'Keep the door; open, for your echo!');
  assert.equal(templated.fields.Sentence, defaults.fields.Sentence);
  assert.equal(templated.fields.SentenceReading, defaults.fields.SentenceReading);
  assert.equal(templated.fields.Translation, 'Meaning: Keep the door; open, for your echo!');
  assert.equal(templated.fields.Translation.includes('&nbsp;'), false, '普通 profile 不编码 HTML 空白');
});

test('多行原文与译文以 `; ` 分隔：日文行间保留分号与空格，空白清洗后仍可见', () => {
  const built = buildFields(getBuiltinProfiles()[0], {
    ...fieldData({
      templateCapabilities: { stripsHtmlTextWhitespace: true },
      selectedLines: [
        { time: 1, rawText: '泣いたり', translationText: 'Strum it loud' },
        { time: 2, rawText: '笑ったり', translationText: 'with a fuzz of light' }
      ]
    }),
    fieldNames: eggrollsFields()
  });

  assert.equal(built.fields.SentKanji1, '泣いたり;&nbsp;<wbr>笑ったり');
  assert.equal(visibleFiveMdldText(built.fields.SentKanji1), '泣いたり; 笑ったり');
  assert.equal(built.fields.SentFurigana1, '泣いたり;&nbsp;<wbr>笑ったり');
  assert.equal(visibleFiveMdldText(built.fields.SentFurigana1), '泣いたり; 笑ったり');
  assert.equal(
    built.fields.SentDefSC1,
    'Strum&nbsp;<wbr>it&nbsp;<wbr>loud;&nbsp;<wbr>with&nbsp;<wbr>a&nbsp;<wbr>fuzz&nbsp;<wbr>of&nbsp;<wbr>light'
  );
  assert.equal(visibleFiveMdldText(built.fields.SentDefSC1), 'Strum it loud; with a fuzz of light');
});

test('5mdld 组装：多行日文例句的 `; ` 在注音与空白清洗后仍保留', () => {
  const selectedLines = [
    {
      time: 1,
      rawText: '泣いたり',
      translationText: 'Strum it loud',
      tokens: [{ surface: '泣いたり', base: '泣く', reading: 'ナイタリ' }]
    },
    {
      time: 2,
      rawText: '笑ったり',
      translationText: 'with a fuzz of light',
      tokens: [{ surface: '笑ったり', base: '笑う', reading: 'ワラッタリ' }]
    }
  ];
  const built = buildFields(getBuiltinProfiles()[0], {
    ...fieldData({
      baseForm: '笑う',
      reading: 'わらう',
      templateCapabilities: { stripsHtmlTextWhitespace: true },
      selectedLines
    }),
    fieldNames: eggrollsFields()
  });

  assert.equal(built.fields.SentKanji1, '泣いたり;&nbsp;<wbr>笑ったり');
  assert.equal(built.fields.SentFurigana1, '泣いたり[ないたり];&nbsp;<wbr> <b>笑ったり[わらったり]</b>');
  assert.equal(
    normalizeFiveMdldSentDef(built.fields.SentFurigana1),
    '泣いたり[ないたり];&nbsp;<wbr><b>笑ったり[わらったり]</b>'
  );
  assert.equal(visibleFiveMdldText(built.fields.SentFurigana1), '泣いたり[ないたり]; <b>笑ったり[わらったり]</b>');
  assert.equal(visibleFiveMdldText(built.fields.SentDefSC1), 'Strum it loud; with a fuzz of light');
});

test('多行日文例句与译文：不启用空白编码时仍以 `; ` 分隔且日语注音分隔不变', () => {
  const built = buildFields(getBuiltinProfiles()[0], {
    ...fieldData({
      baseForm: '笑う',
      reading: 'わらう',
      selectedLines: [
        {
          time: 1,
          rawText: '泣いたり',
          translationText: '泣いたりする',
          tokens: [{ surface: '泣いたり', base: '泣く', reading: 'ナイタリ' }]
        },
        {
          time: 2,
          rawText: '笑ったり',
          translationText: '笑ったりする',
          tokens: [{ surface: '笑ったり', base: '笑う', reading: 'ワラッタリ' }]
        }
      ]
    }),
    fieldNames: eggrollsFields()
  });

  assert.equal(built.fields.SentKanji1, '泣いたり; 笑ったり');
  assert.equal(built.fields.SentFurigana1, '泣いたり[ないたり]; <b>笑ったり[わらったり]</b>');
  assert.equal(built.fields.SentDefSC1, '泣いたりする; 笑ったりする');
});

test('多行日文译文：空白清洗后仍保留 `; ` 空格', () => {
  const built = buildFields(getBuiltinProfiles()[0], {
    ...fieldData({
      templateCapabilities: { stripsHtmlTextWhitespace: true },
      selectedLines: [
        { time: 1, rawText: '泣いたり', translationText: '泣いたりする' },
        { time: 2, rawText: '笑ったり', translationText: '笑ったりする' }
      ]
    }),
    fieldNames: eggrollsFields()
  });

  assert.equal(built.fields.SentDefSC1, '泣いたりする;&nbsp;<wbr>笑ったりする');
  assert.equal(visibleFiveMdldText(built.fields.SentDefSC1), '泣いたりする; 笑ったりする');
});

test('段落模式不受行分隔符影响：使用段落快照并按旧口径保留源 token', () => {
  const built = buildFields(getBuiltinProfiles()[0], {
    ...fieldData({
      baseForm: '猫',
      reading: 'ねこ',
      templateCapabilities: { stripsHtmlTextWhitespace: true },
      selectedLines: [
        {
          time: 1,
          rawText: '私は',
          tokens: [
            { surface: '私', base: '私', reading: 'ワタシ' },
            { surface: 'は', base: 'は' }
          ]
        },
        {
          time: 2,
          rawText: '猫が好きだ。',
          tokens: [
            { surface: '猫', base: '猫', reading: 'ネコ' },
            { surface: 'が', base: 'が' },
            { surface: '好き', base: '好き', reading: 'スキ' },
            { surface: 'だ', base: 'だ' },
            { surface: '。', base: '。' }
          ]
        }
      ],
      paragraphDraft: {
        blockId: 'b_01',
        text: '私は猫が好きだ。',
        translation: '我喜欢猫。'
      }
    }),
    fieldNames: eggrollsFields()
  });

  assert.equal(built.fields.SentKanji1, '私は猫が好きだ。');
  assert.equal(built.fields.SentFurigana1, '私[わたし]は <b>猫[ねこ]</b>が 好き[すき]だ。');
  assert.equal(built.fields.SentDefSC1, '我喜欢猫。');
  assert.equal(built.warnings.includes(NO_MATCH_WARNING), false);
});

test('5mdld 组装：只写实时模型存在的字段（不写未知字段）', () => {
  const fieldNames = ['VocabKanji', 'SentKanji1', 'SentFurigana1', 'SentDefSC1', 'SentAudio1'];
  const built = buildFields(getBuiltinProfiles()[0], {
    ...fieldData({ pos: '名詞' }),
    fieldNames
  });

  for (const field of Object.keys(built.fields)) {
    assert.equal(fieldNames.includes(field), true, `${field} 不在模型字段里`);
  }
  assert.equal('NoteID' in built.fields, false);
  assert.equal('VocabPoS' in built.fields, false);
});

test('5mdld 组装：追加槽位只填目标槽（其余留空，由 pickSlotFields 过滤）', () => {
  const built = buildFields(getBuiltinProfiles()[0], {
    ...fieldData(),
    fieldNames: eggrollsFields(),
    slotIndex: 2
  });

  assert.equal(built.fields.SentKanji1, '');
  assert.equal(built.fields.SentKanji3, '私は 茄子が好きだ。');
  assert.match(built.fields.SentFurigana3, /^私\[わたし\]は <b>茄子\[なす\]<\/b>/);
  assert.equal(built.fields.SentDefSC3, '我喜欢茄子');
  assert.equal(built.fields.SentAudio3, '[sound:okashi_x.mp3]');
});

test('通用单槽 + bold：目标词进 sentence，读法字段保持纯文本', () => {
  const built = buildFields(genericProfile(), {
    ...fieldData(),
    fieldNames: GENERIC_FIELDS
  });

  assert.equal(built.fields.Word, '茄子');
  assert.equal(built.fields.WordReading, 'なす');
  assert.equal(built.fields.Sentence, '私は <b>茄子</b>が好きだ。');
  assert.equal(built.fields.SentenceReading, '私は 茄子が好きだ。');
  assert.equal(built.fields.Translation, '我喜欢茄子');
  assert.equal(built.fields.SentenceAudio, '[sound:okashi_x.mp3]');
  assert.deepEqual(built.warnings, []);
});

test('通用单槽 + html-ruby：读法用 <ruby>，目标词用 <b> 包住', () => {
  const profile = genericProfile({
    highlight: { target: 'sentenceReading', syntax: 'html-ruby', wrap: 'b', allOccurrences: true }
  });
  const built = buildFields(profile, { ...fieldData(), fieldNames: GENERIC_FIELDS });

  assert.equal(built.fields.Sentence, '私は 茄子が好きだ。', 'sentence 始终写纯文本');
  assert.equal(
    built.fields.SentenceReading,
    '<ruby>私<rt>わたし</rt></ruby>は <b><ruby>茄子<rt>なす</rt></ruby></b>が<ruby>好き<rt>すき</rt></ruby>だ。'
  );
});

test('通用单槽 + none：不加任何标签，也不报未命中警告', () => {
  const profile = genericProfile({
    highlight: { target: 'sentenceReading', syntax: 'none', wrap: 'none' }
  });
  const built = buildFields(profile, { ...fieldData(), fieldNames: GENERIC_FIELDS });

  assert.equal(built.fields.Sentence, '私は 茄子が好きだ。');
  assert.equal(built.fields.SentenceReading, '私は 茄子が好きだ。');
  assert.deepEqual(built.warnings, []);
});

test('目标词未命中：仍然组装，但带「未高亮」警告', () => {
  const built = buildFields(getBuiltinProfiles()[0], {
    ...fieldData({ baseForm: 'トマト' }),
    fieldNames: eggrollsFields()
  });

  assert.equal(built.fields.SentFurigana1, '私[わたし]は 茄子[なす]が 好き[すき]だ。');
  assert.deepEqual(built.warnings, [NO_MATCH_WARNING]);
});

// ── 6. 去重 / 追加 / 标签 / 同步 ─────────────────────────────────────────

test('findDuplicateByField：query 按 scope 拼接，返回首个同词笔记字段', async () => {
  const { calls } = stubAnkiConnect({
    models: { Generic: { fieldNames: GENERIC_FIELDS } },
    handlers: {
      findNotes: () => [55],
      notesInfo: () => [{ noteId: 55, fields: { Sentence: { value: '既存' } } }]
    }
  });

  const found = await findDuplicateByField('http://anki-dupe-generic', 'Generic', 'Generic', 'Word', '茄子');
  assert.deepEqual(found, { noteId: 55, fields: { Sentence: '既存' } });
  assert.equal(
    calls.find((call) => call.action === 'findNotes').params.query,
    'deck:"Generic" note:"Generic" Word:"茄子"'
  );

  await findDuplicateByField('http://anki-dupe-collection', 'Generic', 'Generic', 'Word', '茄子', 'collection');
  const queries = calls.filter((call) => call.action === 'findNotes').map((call) => call.params.query);
  assert.equal(queries.at(-1), 'note:"Generic" Word:"茄子"');
});

test('appendToExistingNoteByProfile：通用单槽写四字段；槽满报错', async () => {
  const profile = genericProfile();
  let updated = null;
  stubAnkiConnect({
    models: { Generic: { fieldNames: GENERIC_FIELDS } },
    handlers: {
      notesInfo: () => [{ noteId: 9, fields: { Sentence: { value: '' } } }],
      updateNoteFields: ({ note }) => ((updated = note), null)
    }
  });

  await appendToExistingNoteByProfile(
    'http://anki-append-generic',
    9,
    profile,
    fieldData({ fieldNames: GENERIC_FIELDS })
  );

  assert.deepEqual(updated, {
    id: 9,
    fields: {
      Sentence: '私は <b>茄子</b>が好きだ。',
      SentenceReading: '私は 茄子が好きだ。',
      Translation: '我喜欢茄子',
      SentenceAudio: '[sound:okashi_x.mp3]'
    }
  });

  stubAnkiConnect({
    models: { Generic: { fieldNames: GENERIC_FIELDS } },
    handlers: {
      notesInfo: () => [{ noteId: 9, fields: { Sentence: { value: '既存' } } }]
    }
  });
  await assert.rejects(
    () =>
      appendToExistingNoteByProfile(
        'http://anki-append-generic-full',
        9,
        profile,
        fieldData({ fieldNames: GENERIC_FIELDS })
      ),
    /1 个例句槽已满/
  );
});

test('5mdld 追加：多行英文例句与译文写入目标槽并保留词间空格和标点', async () => {
  let updated = null;
  stubAnkiConnect({
    models: { [EGGROLLS_MODEL]: { fieldNames: eggrollsFields() } },
    handlers: {
      modelTemplates: () => ({ 'Card 1': { Front: HTML_WHITESPACE_CLEANUP_SCRIPT, Back: '' } }),
      notesInfo: () => [{ noteId: 7, modelName: EGGROLLS_MODEL, fields: { SentKanji1: { value: '既存例句' } } }],
      updateNoteFields: ({ note }) => ((updated = note), null)
    }
  });

  const warnings = await appendToExistingNoteByProfile(
    'http://anki-append-five-mdld',
    7,
    getBuiltinProfiles()[0],
    fieldData({
      baseForm: 'echo',
      reading: '',
      audioFilename: 'okashi_echo.mp3',
      fieldNames: eggrollsFields(),
      selectedLines: [
        {
          time: 1,
          rawText: 'I kept the door',
          translationText: 'Keep the door',
          tokens: [
            { surface: 'I', base: 'I' },
            { surface: 'kept', base: 'keep' },
            { surface: 'the', base: 'the' },
            { surface: 'door', base: 'door' }
          ]
        },
        {
          time: 2,
          rawText: 'open, for your echo!',
          translationText: 'open, for your echo!',
          tokens: [
            { surface: 'open', base: 'open' },
            { surface: ',', base: ',' },
            { surface: 'for', base: 'for' },
            { surface: 'your', base: 'your' },
            { surface: 'echo', base: 'echo' },
            { surface: '!', base: '!' }
          ]
        }
      ]
    })
  );

  assert.deepEqual(updated, {
    id: 7,
    fields: {
      SentKanji2:
        'I&nbsp;<wbr>kept&nbsp;<wbr>the&nbsp;<wbr>door;&nbsp;<wbr>open,&nbsp;<wbr>for&nbsp;<wbr>your&nbsp;<wbr>echo!',
      SentFurigana2:
        'I&nbsp;<wbr>kept&nbsp;<wbr>the&nbsp;<wbr>door;&nbsp;<wbr>open,&nbsp;<wbr>for&nbsp;<wbr>your&nbsp;<wbr><b>echo</b>!',
      SentDefSC2: 'Keep&nbsp;<wbr>the&nbsp;<wbr>door;&nbsp;<wbr>open,&nbsp;<wbr>for&nbsp;<wbr>your&nbsp;<wbr>echo!',
      SentAudio2: '[sound:okashi_echo.mp3]'
    }
  });
  assert.deepEqual(warnings, []);
});

test('标签：固定 okashi（过滤空串 / 去重）', () => {
  const profile = getBuiltinProfiles()[0];
  assert.deepEqual(buildTags(profile), ['okashi']);

  const messy = { ...profile, tags: { fixed: [' okashi ', '', 'okashi', 'JLPT'] } };
  assert.deepEqual(buildTags(messy), ['okashi', 'JLPT']);

  const noTags = { ...profile, tags: undefined };
  assert.deepEqual(buildTags(noTags), ['okashi']);
});

test('同步：失败只返回 warning 文案（不回滚卡片）；成功返回 null', async () => {
  stubAnkiConnect({
    handlers: {
      sync: () => {
        throw new Error('sync boom');
      }
    }
  });
  const warning = await syncAfterAdd('http://anki-sync-fail');
  assert.match(warning, /同步 Anki 失败/);
  assert.match(warning, /sync boom/);

  stubAnkiConnect({});
  assert.equal(await syncAfterAdd('http://anki-sync-ok'), null);
});

// ── 7. 提交策略 ──────────────────────────────────────────────────────────

test('提交 + skip：已存在同词 → status:skipped，且没有媒体 / 写卡调用', async () => {
  const { calls } = stubAnkiConnect({
    models: { Generic: { fieldNames: GENERIC_FIELDS } },
    handlers: {
      findNotes: () => [55],
      notesInfo: () => [{ noteId: 55, fields: { Sentence: { value: '既存' } } }]
    }
  });

  const result = await submitAnkiCard(
    ankiPayload({
      profile: genericProfile({ duplicate: { policy: 'skip' } }),
      ankiConnectUrl: 'http://anki-submit-skip'
    })
  );

  assert.equal(result.status, 'skipped');
  assert.equal(result.noteId, 55);
  assert.match(result.message, /已存在同词笔记/);
  assert.deepEqual(
    actions(calls).filter((action) => ['storeMediaFile', 'addNote', 'updateNoteFields'].includes(action)),
    []
  );
});

test('提交 + allow：不做去重查询；allowDuplicate 交给 Anki', async () => {
  const { calls } = stubAnkiConnect({ models: { Generic: { fieldNames: GENERIC_FIELDS } } });

  const result = await submitAnkiCard(
    ankiPayload({
      profile: genericProfile({ duplicate: { policy: 'allow' } }),
      ankiConnectUrl: 'http://anki-submit-allow'
    })
  );

  // 音频路径是假的 → 切片阶段失败；但去重查询必须已经跳过。
  assert.equal(result.status, 'error');
  assert.match(result.message, /音频文件不可访问/);
  assert.equal(actions(calls).includes('findNotes'), false);
  assert.equal(actions(calls).includes('storeMediaFile'), false);
});

test('提交：profile 与实时模型不一致（缺必填字段）→ status:error，媒体没写', async () => {
  const { calls } = stubAnkiConnect({
    models: { Generic: { fieldNames: GENERIC_FIELDS.filter((field) => field !== 'Sentence') } }
  });

  const result = await submitAnkiCard(
    ankiPayload({ profile: genericProfile(), ankiConnectUrl: 'http://anki-submit-missing-field' })
  );

  assert.equal(result.status, 'error');
  assert.match(result.message, /校验未通过/);
  assert.match(result.message, /sentence/);
  assert.equal(actions(calls).includes('storeMediaFile'), false);
});

test('提交：profile 契约非法 → status:error（不触模型 / 媒体）', async () => {
  const { calls } = stubAnkiConnect({ models: { Generic: { fieldNames: GENERIC_FIELDS } } });

  const result = await submitAnkiCard(
    ankiPayload({
      profile: genericProfile({ duplicate: { policy: 'merge' } }),
      ankiConnectUrl: 'http://anki-submit-bad-profile'
    })
  );

  assert.equal(result.status, 'error');
  assert.match(result.message, /字段映射配置无效/);
  assert.equal(actions(calls).includes('modelNames'), false);
  assert.equal(actions(calls).includes('storeMediaFile'), false);
});

test('提交：显式 profile 但笔记类型为空 / 不存在 → 可行动错误', async () => {
  stubAnkiConnect({ models: { Generic: { fieldNames: GENERIC_FIELDS } } });
  const empty = await submitAnkiCard(
    ankiPayload({ profile: genericProfile(), noteType: '   ', ankiConnectUrl: 'http://anki-submit-empty-note-type' })
  );
  assert.equal(empty.status, 'error');
  assert.match(empty.message, /未指定笔记类型/);

  stubAnkiConnect({ models: { Generic: { fieldNames: GENERIC_FIELDS } } });
  const missing = await submitAnkiCard(
    ankiPayload({
      profile: genericProfile(),
      noteType: 'NoSuchModel',
      ankiConnectUrl: 'http://anki-submit-missing-model'
    })
  );
  assert.equal(missing.status, 'error');
  assert.match(missing.message, /找不到笔记类型「NoSuchModel」/);
});

// ── 8. catalog ───────────────────────────────────────────────────────────

test('catalog：牌组 + 笔记类型 + 字段 + 命中的内置 profile', async () => {
  stubAnkiConnect({
    models: {
      [EGGROLLS_MODEL]: { fieldNames: eggrollsFields() },
      Basic: { fieldNames: ['Front', 'Back'] }
    },
    handlers: { deckNames: () => ['Zeta', 'Alpha'] }
  });

  const catalog = await getAnkiCatalog('http://anki-catalog');

  assert.deepEqual(catalog.decks, ['Alpha', 'Zeta']);
  const eggrolls = catalog.models.find((model) => model.name === EGGROLLS_MODEL);
  assert.equal(eggrolls.matchedProfileId, 'eggrolls-jlpt10k-v3');
  assert.deepEqual(eggrolls.fieldNames, eggrollsFields());
  const basic = catalog.models.find((model) => model.name === 'Basic');
  assert.ok(basic);
  assert.equal('matchedProfileId' in basic, false);
});
