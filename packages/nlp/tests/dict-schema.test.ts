/**
 * 词典字段定位（schema-driven）与词典目录（catalog）测试 —— ADR-0008 / ADR-0020。
 *
 * 最关键的一条是**ipadic 零回归**：schema-driven 解析出来的字段位必须与历史
 * 硬编码常量 `{posStart:0, posEnd:3, baseForm:6, reading:7}` 完全一致。
 * 只要这条不成立，换词典这一个动作就会连带改掉既有索引口径。
 *
 * 真实 ipadic 词典缺失时，依赖它的用例自动跳过（与 lindera.test.ts 同约定）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_JA_DICT_KIND,
  DEFAULT_ZH_DICT_KIND,
  DETAIL_OFFSET,
  JA_TOKENIZER_DICTIONARIES,
  TOKENIZER_DICTIONARIES,
  ZH_TOKENIZER_DICTIONARIES,
  compareSemver,
  dictionaryDownloadUrl,
  findTokenizerDictionary,
  isDictionaryAvailable,
  isJapaneseTokenizerDictionary,
  isKnownTokenizerDictionary,
  isSelectableTokenizerDictionary,
  loadFieldMapping,
  resolveDictDir,
  resolveFieldMapping,
  resolveJaDictKind,
  resolveZhDictKind
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dictDir = resolveDictDir(path.join(__dirname, '..'));
const ipadicPath = path.join(dictDir, 'lindera-ipadic');
const hasIpadic = existsSync(path.join(ipadicPath, 'metadata.json'));

/** 各词典真实的 dictionary_schema.fields（取自官方 metadata.json）。 */
const SCHEMA_FIELDS = {
  ipadic: [
    'surface',
    'left_context_id',
    'right_context_id',
    'cost',
    'part_of_speech',
    'part_of_speech_subcategory_1',
    'part_of_speech_subcategory_2',
    'part_of_speech_subcategory_3',
    'conjugation_form',
    'conjugation_type',
    'base_form',
    'reading',
    'pronunciation'
  ],
  unidic: [
    'surface',
    'left_context_id',
    'right_context_id',
    'cost',
    'part_of_speech',
    'part_of_speech_subcategory_1',
    'part_of_speech_subcategory_2',
    'part_of_speech_subcategory_3',
    'conjugation_type',
    'conjugation_form',
    'reading',
    'lexeme',
    'orthographic_surface_form',
    'phonological_surface_form',
    'orthographic_base_form',
    'phonological_base_form',
    'word_type',
    'initial_mutation_type',
    'initial_mutation_form',
    'final_mutation_type',
    'final_mutation_form'
  ],
  sudachidict: [
    'surface',
    'left_context_id',
    'right_context_id',
    'cost',
    'display_surface',
    'part_of_speech',
    'part_of_speech_subcategory_1',
    'part_of_speech_subcategory_2',
    'part_of_speech_subcategory_3',
    'conjugation_type',
    'conjugation_form',
    'reading',
    'normalized_form',
    'dictionary_form_id',
    'split_mode',
    'split_a',
    'split_b',
    'word_structure',
    'synonym_group_ids'
  ],
  'cc-cedict': [
    'surface',
    'left_context_id',
    'right_context_id',
    'cost',
    'part_of_speech',
    'part_of_speech_subcategory_1',
    'part_of_speech_subcategory_2',
    'part_of_speech_subcategory_3',
    'pinyin',
    'traditional',
    'simplified',
    'definition'
  ],
  jieba: [
    'surface',
    'left_context_id',
    'right_context_id',
    'cost',
    'part_of_speech',
    'chartype',
    'pinyin',
    'traditional',
    'simplified',
    'definition',
    'char_count',
    'first_char',
    'last_char',
    'freq_band'
  ]
} as const;

// ---------------------------------------------------------------------------
// 索引换算与字段定位
// ---------------------------------------------------------------------------

test('DETAIL_OFFSET：details 不含前 4 个结构字段（surface/left/right/cost）', () => {
  assert.equal(DETAIL_OFFSET, 4);
});

test('resolveFieldMapping：ipadic 与历史硬编码常量完全一致（零回归前提）', () => {
  const mapping = resolveFieldMapping([...SCHEMA_FIELDS.ipadic], 'ipadic');
  // 历史常量：IPADIC_FIELD = { posStart: 0, posEnd: 3, baseForm: 6, reading: 7 }
  assert.deepEqual(mapping.posIndexes, [0, 1, 2, 3]);
  assert.equal(mapping.baseIndex, 6);
  assert.equal(mapping.baseFieldName, 'base_form');
  assert.equal(mapping.readingIndex, 7);
});

test('resolveFieldMapping：ipadic-neologd 与 ipadic 逐字段相同', () => {
  // neologd 的 schema 与 ipadic 完全相同（实测），故定位结果必须一致。
  const ipadic = resolveFieldMapping([...SCHEMA_FIELDS.ipadic], 'ipadic');
  const neologd = resolveFieldMapping([...SCHEMA_FIELDS.ipadic], 'ipadic-neologd');
  assert.deepEqual(neologd.posIndexes, ipadic.posIndexes);
  assert.equal(neologd.baseIndex, ipadic.baseIndex);
  assert.equal(neologd.readingIndex, ipadic.readingIndex);
});

test('resolveFieldMapping：unidic 的 base/reading 与 ipadic 不同（错用会整体互换）', () => {
  const mapping = resolveFieldMapping([...SCHEMA_FIELDS.unidic], 'unidic');
  assert.deepEqual(mapping.posIndexes, [0, 1, 2, 3]);
  // 词典形取 orthographic_base_form（不是 lexeme —— 后者实测为 `バッグ-bag` 这类脏值）
  assert.equal(mapping.baseFieldName, 'orthographic_base_form');
  assert.equal(mapping.baseIndex, 10);
  assert.equal(mapping.readingIndex, 6);
  // 与 ipadic 的差异正是「必须按 schema 定位」的证据
  assert.notEqual(mapping.baseIndex, 6);
  assert.notEqual(mapping.readingIndex, 7);
});

test('resolveFieldMapping：sudachidict 退到 normalized_form，且词性区间整体后移一位', () => {
  const mapping = resolveFieldMapping([...SCHEMA_FIELDS.sudachidict], 'sudachidict');
  // display_surface 占了 details[0]，故词性从 details[1] 起
  assert.deepEqual(mapping.posIndexes, [1, 2, 3, 4]);
  assert.equal(mapping.baseFieldName, 'normalized_form');
  assert.equal(mapping.baseIndex, 8);
  assert.equal(mapping.readingIndex, 7);
});

test('resolveFieldMapping：cc-cedict 的 base=simplified、reading=pinyin', () => {
  const mapping = resolveFieldMapping([...SCHEMA_FIELDS['cc-cedict']], 'cc-cedict');
  assert.deepEqual(mapping.posIndexes, [0, 1, 2, 3]);
  assert.equal(mapping.baseFieldName, 'simplified');
  assert.equal(mapping.baseIndex, 6);
  assert.equal(mapping.readingIndex, 4);
});

test('resolveFieldMapping：jieba 单级词性，base=simplified、reading=pinyin', () => {
  const mapping = resolveFieldMapping([...SCHEMA_FIELDS.jieba], 'jieba');
  assert.deepEqual(mapping.posIndexes, [0]);
  assert.equal(mapping.baseFieldName, 'simplified');
  assert.equal(mapping.baseIndex, 4);
  assert.equal(mapping.readingIndex, 2);
});

test('resolveFieldMapping：字段缺失时返回 undefined 而不是猜一个位置', () => {
  // fields: part_of_speech@4 → details 0；reading@5 → details 1；无任何 base_form 候选
  const noBase = resolveFieldMapping([
    'surface',
    'left_context_id',
    'right_context_id',
    'cost',
    'part_of_speech',
    'reading'
  ]);
  assert.equal(noBase.baseIndex, undefined);
  assert.equal(noBase.baseFieldName, undefined);
  assert.equal(noBase.readingIndex, 1);
  assert.deepEqual(noBase.posIndexes, [0]);
});

// ---------------------------------------------------------------------------
// metadata.json 读取与失败路径
// ---------------------------------------------------------------------------

test('loadFieldMapping：读取真实 ipadic 的 metadata.json 得到与硬编码一致的结果', { skip: !hasIpadic }, () => {
  const mapping = loadFieldMapping(ipadicPath);
  assert.equal(mapping.dictionaryName, 'ipadic');
  assert.deepEqual(mapping.posIndexes, [0, 1, 2, 3]);
  assert.equal(mapping.baseIndex, 6);
  assert.equal(mapping.readingIndex, 7);
});

test('loadFieldMapping：metadata.json 缺失时明确报错（不静默回退硬编码）', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-dict-nometa-'));
  try {
    assert.throws(() => loadFieldMapping(dir), /词典元数据缺失/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadFieldMapping：JSON 非法与字段缺失都明确报错', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-dict-badmeta-'));
  try {
    writeFileSync(path.join(dir, 'metadata.json'), '{ not json', 'utf8');
    assert.throws(() => loadFieldMapping(dir), /不是合法 JSON/);

    writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ name: 'x' }), 'utf8');
    assert.throws(() => loadFieldMapping(dir), /缺少 dictionary_schema\.fields/);

    writeFileSync(
      path.join(dir, 'metadata.json'),
      JSON.stringify({ name: 'x', dictionary_schema: { fields: ['surface', 'left_context_id'] } }),
      'utf8'
    );
    assert.throws(() => loadFieldMapping(dir), /字段数异常/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadFieldMapping：目录存在但 metadata.json 为目录时也报错而非崩溃', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-dict-metadir-'));
  try {
    mkdirSync(path.join(dir, 'metadata.json'));
    assert.throws(() => loadFieldMapping(dir), /词典元数据缺失/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 词典目录（catalog）
// ---------------------------------------------------------------------------

test('catalog：七套官方词典齐备（ja 4 / zh 2 / ko 1），默认值正确', () => {
  assert.equal(TOKENIZER_DICTIONARIES.length, 7);
  assert.deepEqual(
    JA_TOKENIZER_DICTIONARIES.map((spec) => spec.id),
    ['ipadic', 'ipadic-neologd', 'unidic', 'sudachidict']
  );
  assert.deepEqual(
    ZH_TOKENIZER_DICTIONARIES.map((spec) => spec.id),
    ['jieba', 'cc-cedict']
  );
  assert.deepEqual(
    TOKENIZER_DICTIONARIES.map((spec) => spec.id),
    ['ipadic', 'ipadic-neologd', 'unidic', 'sudachidict', 'jieba', 'cc-cedict', 'ko-dic']
  );
  assert.deepEqual(
    TOKENIZER_DICTIONARIES.map((spec) => spec.label),
    ['IPADIC', 'IPADIC NEologd', 'UniDic', 'SudachiDict', 'Jieba', 'CC-CEDICT', 'ko-dic']
  );
  assert.equal(DEFAULT_JA_DICT_KIND, 'ipadic');
  assert.equal(DEFAULT_ZH_DICT_KIND, 'jieba');
  assert.equal(JA_TOKENIZER_DICTIONARIES[0].id, DEFAULT_JA_DICT_KIND);
  assert.equal(ZH_TOKENIZER_DICTIONARIES[0].id, DEFAULT_ZH_DICT_KIND);
});

test('catalog：下载地址按官方模板拼装（tag 带 v，资产名不带 v）', () => {
  assert.equal(
    dictionaryDownloadUrl('unidic', '5.0.1'),
    'https://github.com/lindera/lindera/releases/download/v5.0.1/lindera-unidic-5.0.1.zip'
  );
  assert.equal(
    dictionaryDownloadUrl('ipadic-neologd', '5.0.1'),
    'https://github.com/lindera/lindera/releases/download/v5.0.1/lindera-ipadic-neologd-5.0.1.zip'
  );
});

test('catalog：sudachidict 要求绑定 ≥ 6.0.0，在 5.x 下不可用', () => {
  const sudachi = findTokenizerDictionary('sudachidict');
  assert.ok(sudachi);
  assert.equal(sudachi!.minBindingVersion, '6.0.0');
  // 上游：预构建资产只随 v6.0.0 起发布（npm 包自 v6.0.0 改名 lindera）
  assert.equal(isDictionaryAvailable(sudachi!, '5.0.1'), false);
  assert.equal(isDictionaryAvailable(sudachi!, '5.3.0'), false);
  assert.equal(isDictionaryAvailable(sudachi!, '6.0.0'), true);
  assert.equal(isDictionaryAvailable(sudachi!, '6.2.0'), true);
  // 反向：其余三套在 5.0.1 下都可用
  for (const id of ['ipadic', 'ipadic-neologd', 'unidic']) {
    assert.equal(isDictionaryAvailable(findTokenizerDictionary(id)!, '5.0.1'), true, `${id} 应可用`);
  }
});

test('catalog：jieba 要求绑定 ≥ 6.2.0，cc-cedict / ko-dic 在 5.x 下可用', () => {
  const jieba = findTokenizerDictionary('jieba');
  assert.ok(jieba);
  assert.equal(jieba!.language, 'zh');
  assert.equal(jieba!.configurable, true);
  assert.equal(jieba!.approxSizeBytes, 15430427);
  assert.equal(jieba!.sha256, 'c262a28cb3a3e8ae5f20c5624df6928d95221ddf3775e7dbc9466a336e0988eb');
  assert.equal(isDictionaryAvailable(jieba!, '6.0.0'), false);
  assert.equal(isDictionaryAvailable(jieba!, '6.2.0'), true);
  for (const id of ['cc-cedict', 'ko-dic']) {
    assert.equal(isDictionaryAvailable(findTokenizerDictionary(id)!, '5.0.1'), true, `${id} 应可用`);
  }
});

test('compareSemver：按数字段比较，长度不等时补 0', () => {
  assert.equal(compareSemver('5.0.1', '5.0.1'), 0);
  assert.equal(compareSemver('5.0.1', '6.0.0'), -1);
  assert.equal(compareSemver('5.3.0', '5.0.1'), 1);
  assert.equal(compareSemver('5.0', '5.0.0'), 0);
  assert.equal(compareSemver('5.10.0', '5.9.0'), 1);
});

// ---------------------------------------------------------------------------
// 选择的优先级解析（纯函数）
// ---------------------------------------------------------------------------

test('resolveJaDictKind：优先级 显式 > 环境变量 > 设置文件 > 默认', () => {
  assert.equal(
    resolveJaDictKind({ explicit: 'unidic', env: { OKASHI_TOKENIZER_DICT_JA: 'ipadic' }, settings: { ja: 'ipadic' } }),
    'unidic'
  );
  assert.equal(
    resolveJaDictKind({ env: { OKASHI_TOKENIZER_DICT_JA: 'unidic' }, settings: { ja: 'ipadic' } }),
    'unidic'
  );
  assert.equal(resolveJaDictKind({ settings: { ja: 'ipadic-neologd' } }), 'ipadic-neologd');
  assert.equal(resolveJaDictKind({}), DEFAULT_JA_DICT_KIND);
  assert.equal(resolveJaDictKind(), DEFAULT_JA_DICT_KIND);
});

test('resolveJaDictKind：未知或空白选择一律回落默认（旧环境行为不变）', () => {
  assert.equal(resolveJaDictKind({ explicit: 'klingon' }), DEFAULT_JA_DICT_KIND);
  assert.equal(resolveJaDictKind({ explicit: '  ' }), DEFAULT_JA_DICT_KIND);
  assert.equal(resolveJaDictKind({ settings: { ja: 'ko-dic' } }), DEFAULT_JA_DICT_KIND);
  assert.equal(resolveJaDictKind({ settings: { ja: 'cc-cedict' } }), DEFAULT_JA_DICT_KIND);
  assert.equal(resolveJaDictKind({ env: { OKASHI_TOKENIZER_DICT_JA: '' } }), DEFAULT_JA_DICT_KIND);
});

test('resolveZhDictKind：优先级 显式 > 环境变量 > 设置文件 > 默认', () => {
  assert.equal(
    resolveZhDictKind({
      explicit: 'jieba',
      env: { OKASHI_TOKENIZER_DICT_ZH: 'cc-cedict' },
      settings: { zh: 'cc-cedict' }
    }),
    'jieba'
  );
  assert.equal(
    resolveZhDictKind({ env: { OKASHI_TOKENIZER_DICT_ZH: 'jieba' }, settings: { zh: 'cc-cedict' } }),
    'jieba'
  );
  assert.equal(resolveZhDictKind({ settings: { zh: 'jieba' } }), 'jieba');
  assert.equal(resolveZhDictKind({ settings: { effectiveZh: 'jieba' }, prefer: 'effective' }), 'jieba');
  assert.equal(resolveZhDictKind({}), DEFAULT_ZH_DICT_KIND);
  assert.equal(resolveZhDictKind(), DEFAULT_ZH_DICT_KIND);
});

test('resolveZhDictKind：未知 / 日语 / 空白选择一律回落默认', () => {
  assert.equal(resolveZhDictKind({ explicit: 'ipadic' }), DEFAULT_ZH_DICT_KIND);
  assert.equal(resolveZhDictKind({ explicit: 'klingon' }), DEFAULT_ZH_DICT_KIND);
  assert.equal(resolveZhDictKind({ settings: { zh: 'ko-dic' } }), DEFAULT_ZH_DICT_KIND);
  assert.equal(resolveZhDictKind({ env: { OKASHI_TOKENIZER_DICT_ZH: '' } }), DEFAULT_ZH_DICT_KIND);
});

test('isSelectableTokenizerDictionary / isJapaneseTokenizerDictionary：区分可选范围', () => {
  assert.equal(isSelectableTokenizerDictionary('ipadic'), true);
  assert.equal(isSelectableTokenizerDictionary('unidic'), true);
  assert.equal(isSelectableTokenizerDictionary('cc-cedict'), true);
  assert.equal(isSelectableTokenizerDictionary('jieba'), true);
  assert.equal(isSelectableTokenizerDictionary('ko-dic'), false);
  assert.equal(isJapaneseTokenizerDictionary('ipadic'), true);
  assert.equal(isJapaneseTokenizerDictionary('cc-cedict'), false);
  assert.equal(isKnownTokenizerDictionary('jieba'), true);
  assert.equal(isKnownTokenizerDictionary('klingon'), false);
});
