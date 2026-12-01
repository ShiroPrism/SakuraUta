/**
 * 字段映射等价性：schema-driven 映射对 **ipadic** 必须与历史硬编码常量逐字段一致。
 *
 * 这是本任务最重要的回归保证——「换词典」这个动作不得顺带改掉既有索引口径。
 * 单元测试（dict-schema.test.ts）只验证了**索引**相等；这里进一步用真实引擎输出
 * 验证**结果**相等：对同一批回归词，按 schema 定位取出的 base/reading 必须与
 * 按历史硬编码常量取出的完全一致。
 *
 * 同时带一个反向用例：在 unidic 上两者**必须不同**，否则本测试就是同义反复。
 * unidic 未下载时该用例自动跳过（它可由设置页下载后自动生效）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveDictDir, resolveFieldMapping } from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const nlpRequire = createRequire(path.resolve(__dirname, '..', 'package.json'));
const lindera = await import(pathToFileURL(nlpRequire.resolve('lindera')).href);

const dictDir = resolveDictDir(path.join(__dirname, '..'));

/** 历史硬编码常量（改造前 `lindera-analyzer.ts` 的 IPADIC_FIELD）。 */
const LEGACY_IPADIC_FIELD = { posStart: 0, posEnd: 3, baseForm: 6, reading: 7 };

const REGRESSION_LINES = [
  '可愛い かわいい',
  '痛い',
  '押し寄せる',
  '仕込む',
  '騙す だます',
  '悲しみの向こう側へ走ってゆけ',
  '関西国際空港限定トートバッグ',
  '食べた 押し寄せる 騙す 可愛い',
  '( ) ♪ ー 々 、 。 ！'
];

function loadSchemaFields(dictPath: string): string[] {
  const raw = JSON.parse(readFileSync(path.join(dictPath, 'metadata.json'), 'utf8'));
  return raw.dictionary_schema.fields as string[];
}

function clean(value: string | undefined): string | undefined {
  return !value || value === '*' ? undefined : value;
}

/** 按历史硬编码常量取值（模拟改造前的行为）。 */
function legacyValues(details: string[]) {
  return {
    base: clean(details[LEGACY_IPADIC_FIELD.baseForm]),
    reading: clean(details[LEGACY_IPADIC_FIELD.reading]),
    pos:
      details
        .slice(LEGACY_IPADIC_FIELD.posStart, LEGACY_IPADIC_FIELD.posEnd + 1)
        .filter((part) => part && part !== '*')
        .join('-') || 'unknown'
  };
}

/** 按 schema 定位取值（改造后的行为）。 */
function schemaValues(details: string[], mapping: ReturnType<typeof resolveFieldMapping>) {
  return {
    base: mapping.baseIndex === undefined ? undefined : clean(details[mapping.baseIndex]),
    reading: mapping.readingIndex === undefined ? undefined : clean(details[mapping.readingIndex]),
    pos:
      mapping.posIndexes
        .map((index) => details[index])
        .filter((part) => part && part !== '*')
        .join('-') || 'unknown'
  };
}

function collectTokens(dictPath: string): Array<{ surface: string; details: string[] }> {
  const dictionary = lindera.loadDictionary(dictPath);
  const tokenizer = new lindera.Tokenizer(dictionary, lindera.Mode.Normal);
  const out: Array<{ surface: string; details: string[] }> = [];
  for (const line of REGRESSION_LINES) {
    for (const token of tokenizer.tokenize(line)) {
      out.push({ surface: token.surface, details: token.details });
    }
  }
  return out;
}

const ipadicPath = path.join(dictDir, 'lindera-ipadic');
const unidicPath = path.join(dictDir, 'lindera-unidic');
const hasIpadic = existsSync(path.join(ipadicPath, 'metadata.json'));
const hasUnidic = existsSync(path.join(unidicPath, 'metadata.json'));

test('ipadic：schema-driven 取值与历史硬编码常量逐 token 完全一致', { skip: !hasIpadic }, () => {
  const mapping = resolveFieldMapping(loadSchemaFields(ipadicPath), 'ipadic');
  assert.equal(mapping.baseIndex, LEGACY_IPADIC_FIELD.baseForm);
  assert.equal(mapping.readingIndex, LEGACY_IPADIC_FIELD.reading);

  const tokens = collectTokens(ipadicPath);
  // IPADIC 会保留复合词（如「関西国際空港」为 1 个 token），故语料 token 数约 30 上下；
  // 这里只做下界保护，避免语料被误删到失去意义。
  assert.ok(tokens.length >= 25, `回归语料 token 数异常：${tokens.length}`);

  let withBase = 0;
  let withReading = 0;
  for (const token of tokens) {
    const legacy = legacyValues(token.details);
    const actual = schemaValues(token.details, mapping);
    assert.deepEqual(actual, legacy, `token 「${token.surface}」的映射结果与硬编码不一致`);
    if (legacy.base) withBase += 1;
    if (legacy.reading) withReading += 1;
  }
  // 防止语料退化成"全是 * 所以相等"的同义反复
  assert.ok(withBase >= 10, `有 base 的 token 太少（${withBase}），用例失去意义`);
  assert.ok(withReading >= 10, `有 reading 的 token 太少（${withReading}），用例失去意义`);
});

test('unidic：schema-driven 与历史硬编码**必须不同**（否则本测试是同义反复）', { skip: !hasUnidic }, () => {
  const mapping = resolveFieldMapping(loadSchemaFields(unidicPath), 'unidic');
  const tokens = collectTokens(unidicPath);

  let differences = 0;
  for (const token of tokens) {
    const legacy = legacyValues(token.details);
    const actual = schemaValues(token.details, mapping);
    if (actual.base !== legacy.base || actual.reading !== legacy.reading) {
      differences += 1;
    }
  }
  assert.ok(
    differences > 10,
    `unidic 上应当出现大量差异（实测 base 与 reading 会整体互换），实际只有 ${differences} 处`
  );
});
