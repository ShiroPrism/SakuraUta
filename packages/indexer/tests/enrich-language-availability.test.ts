/**
 * 词典缺失时的 enrich 跳过（R3 / ADR-0052）。
 *
 * 现场：安装包不再内置词典后，某语言（ja/ko/zh）的词典可能根本不存在。
 * enrich 一旦把 `tokenizeFallback` 的兜底结果写进 `line_token_cache`，这行就再也洗不掉
 * —— `rebuild` **不清**该表，下载词典后仍会命中坏缓存。所以跳过必须发生在写缓存之前，
 * 且必须发生在 `total` 之前（进度分母不含被跳过的行）。
 *
 * 本文件钉住五条语义：
 *   1. 词典不可用的语言：不送分析器、不写 `line_token_cache`、不写/替换 `lyric_tokens`；
 *   2. 词典型补齐后再次 enrich：写入真实 token 与缓存行（此前跳过的行被补上）；
 *   3. 幂等：补齐后的一轮跑完，再跑一轮 `total = 0`；
 *   4. `en`（正则 tokenizer）与 `route === null`（纯符号行）不依赖词典，行为不变；
 *   5. `total` 只统计真正会处理的 key。
 *
 * 环境无关：临时目录夹具 + 注入 `availableLanguages`，不读写真实语料 / 词典目录。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { StubJpNlpAnalyzer, detectLanguage, type JpNlpAnalyzer, type LanguageCode, type Token } from '@okashi/jp-nlp';
import { SqliteIndexer } from '../src/index.js';

/** 每首歌一行，路由互不相同（行级路由由 detectLanguage 决定，见 ADR-0010）。 */
const JA_LINE = '君を想う';
const KO_LINE = '사랑해';
const ZH_LINE = '你好世界';
const EN_LINE = 'hello world';
/** 纯符号行：一条音节符号都不含歌词文字 → route === null。 */
const SYMBOL_LINE = '♪♪';

const ALL_LANGUAGES: ReadonlySet<LanguageCode> = new Set<LanguageCode>(['ja', 'ko', 'zh', 'en']);

async function makeFixture(): Promise<{ dir: string; dbPath: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-enrich-language-'));
  const songs: Array<[string, string]> = [
    ['ja', JA_LINE],
    ['ko', KO_LINE],
    ['zh', ZH_LINE],
    ['en', EN_LINE],
    ['symbol', SYMBOL_LINE]
  ];
  for (const [name, line] of songs) {
    await writeFile(path.join(dir, `${name}.mp3`), Buffer.from('dummy-audio-bytes'));
    await writeFile(path.join(dir, `${name}.lrc`), `[00:01.00]${line}\n`, 'utf8');
  }
  return { dir, dbPath: path.join(dir, 'okashi.sqlite') };
}

function makeIndexer(
  dir: string,
  dbPath: string,
  analyzer: JpNlpAnalyzer,
  availableLanguages?: ReadonlySet<LanguageCode>
): SqliteIndexer {
  return new SqliteIndexer({ dbPath, libraryDir: dir, analyzer, availableLanguages });
}

function withDb<T>(dbPath: string, fn: (db: Database.Database) => T): T {
  const db = new Database(dbPath);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

/** 每字符一个 token，base 带 `!` 后缀：与阶段一兜底 token（base = 原样、pos = unknown）可区分。 */
function tokenizePerChar(text: string): Token[] {
  const lang: LanguageCode = detectLanguage(text) ?? 'ja';
  return [...text.trim()].map((char) => ({ surface: char, base: `${char}!`, pos: '名詞', lang }));
}

class PerCharAnalyzer implements JpNlpAnalyzer {
  /** 送进分析器的全部文本（断言「被跳过的行根本没分析」）。 */
  readonly analyzed: string[] = [];

  async analyze(text: string): Promise<Token[]> {
    this.analyzed.push(text);
    return tokenizePerChar(text);
  }

  async analyzeBatch(texts: string[]): Promise<Token[][]> {
    this.analyzed.push(...texts);
    return texts.map((text) => tokenizePerChar(text));
  }
}

function cacheRowCount(dbPath: string, text: string): number {
  return withDb(dbPath, (db) =>
    Number(
      (
        db.prepare('SELECT COUNT(*) AS n FROM line_token_cache WHERE text_key LIKE ?').get(`%${text}`) as {
          n: number;
        }
      ).n
    )
  );
}

function tokenCount(dbPath: string, text: string): number {
  return withDb(dbPath, (db) =>
    Number(
      (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM lyric_tokens lt
               JOIN song_lyrics sl ON sl.id = lt.lyric_id
               WHERE sl.original_text = ?`
          )
          .get(text) as { n: number }
      ).n
    )
  );
}

/** 该行剩余的阶段一兜底 token 数（pos = unknown）。 */
function fallbackTokenCount(dbPath: string, text: string): number {
  return withDb(dbPath, (db) =>
    Number(
      (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM lyric_tokens lt
               JOIN song_lyrics sl ON sl.id = lt.lyric_id
               WHERE sl.original_text = ? AND lt.pos = 'unknown'`
          )
          .get(text) as { n: number }
      ).n
    )
  );
}

function tokenCountByLang(dbPath: string, lang: string): number {
  return withDb(dbPath, (db) =>
    Number((db.prepare('SELECT COUNT(*) AS n FROM lyric_tokens WHERE lang = ?').get(lang) as { n: number }).n)
  );
}

test('缺 ko 词典：韩文行不分析、不写缓存、不写 token，且 total 不含跳过行', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await makeIndexer(dir, dbPath, new StubJpNlpAnalyzer()).index();

    const analyzer = new PerCharAnalyzer();
    const result = await makeIndexer(dir, dbPath, analyzer, new Set<LanguageCode>(['ja', 'zh', 'en'])).enrichTokens();

    // 5 个 key，跳过韩文这 1 个 → 分母 4（进度条不得把跳过的行算进去）。
    assert.equal(result.total, 4, 'total 必须排除被跳过的 key');
    assert.equal(result.enriched, 4);
    assert.equal(result.failed, 0);

    assert.equal(analyzer.analyzed.includes(KO_LINE), false, '词典不可用的行不得送进分析器');
    assert.ok(analyzer.analyzed.includes(JA_LINE), '可用的语言照常分析');
    assert.ok(analyzer.analyzed.includes(ZH_LINE), '可用的语言照常分析');

    assert.equal(cacheRowCount(dbPath, KO_LINE), 0, '跳过的行不得写 line_token_cache');
    assert.equal(tokenCount(dbPath, KO_LINE), 0, '跳过的行不得写 lyric_tokens');

    // 其余语言照常富化：阶段一兜底 token 被真实 token 替换。
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 0);
    assert.ok(tokenCount(dbPath, JA_LINE) > 0);
    assert.equal(cacheRowCount(dbPath, JA_LINE), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('补齐 ko 词典后再次 enrich：写入真实 ko token 与缓存行；随后一轮 total = 0', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await makeIndexer(dir, dbPath, new StubJpNlpAnalyzer()).index();

    const analyzer = new PerCharAnalyzer();
    // 第一轮：缺 ko。
    await makeIndexer(dir, dbPath, analyzer, new Set<LanguageCode>(['ja', 'zh', 'en'])).enrichTokens();
    assert.equal(cacheRowCount(dbPath, KO_LINE), 0);
    assert.equal(tokenCount(dbPath, KO_LINE), 0);

    // 第二轮：ko 词典就位 → 只补韩文这一行。
    const filled = await makeIndexer(dir, dbPath, analyzer, ALL_LANGUAGES).enrichTokens();
    assert.equal(filled.total, 1, '只有此前被跳过的韩文行仍是 miss');
    assert.equal(filled.enriched, 1);

    assert.equal(cacheRowCount(dbPath, KO_LINE), 1, '补齐后写入缓存行');
    assert.ok(tokenCount(dbPath, KO_LINE) > 0, '补齐后写入真实 token');
    assert.equal(fallbackTokenCount(dbPath, KO_LINE), 0, '写入的是分析器 token，不是兜底');
    assert.ok(tokenCountByLang(dbPath, 'ko') > 0, 'token 的 lang 应为 ko');

    // 第三轮：缓存全命中 → 幂等。
    const rerun = await makeIndexer(dir, dbPath, analyzer, ALL_LANGUAGES).enrichTokens();
    assert.equal(rerun.total, 0);
    assert.equal(rerun.enriched, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('缺 ja 词典：日文行同样跳过（保持阶段一兜底、不写缓存），补齐后替换为真实 token', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await makeIndexer(dir, dbPath, new StubJpNlpAnalyzer()).index();
    // 阶段一：兜底 token（整 chunk 单 token，pos = unknown），且不写缓存。
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 1);

    const analyzer = new PerCharAnalyzer();
    const skipped = await makeIndexer(dir, dbPath, analyzer, new Set<LanguageCode>(['ko', 'zh', 'en'])).enrichTokens();
    assert.equal(skipped.total, 4, 'ko/zh/en/纯符号 4 个 key 入选，日语被跳过');
    assert.equal(analyzer.analyzed.includes(JA_LINE), false);
    assert.equal(cacheRowCount(dbPath, JA_LINE), 0, '跳过的行不得写缓存');
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 1, '跳过的行既不写也不删：兜底 token 原地保留');

    const filled = await makeIndexer(dir, dbPath, analyzer, ALL_LANGUAGES).enrichTokens();
    assert.equal(filled.total, 1);
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 0, '补齐后兜底 token 被替换');
    assert.ok(tokenCount(dbPath, JA_LINE) > 1);
    assert.equal(cacheRowCount(dbPath, JA_LINE), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('缺省（未注入）时按 dictDir + jaDictKind 现场探测：空词典目录 ⇒ CJK 全部跳过', async () => {
  const { dir, dbPath } = await makeFixture();
  const emptyDictDir = await mkdtemp(path.join(tmpdir(), 'okashi-empty-dicts-'));
  const previousDictDir = process.env.OKASHI_DICT_DIR;
  process.env.OKASHI_DICT_DIR = emptyDictDir;
  try {
    await makeIndexer(dir, dbPath, new StubJpNlpAnalyzer()).index();

    const analyzer = new PerCharAnalyzer();
    // 不传 availableLanguages：走 inspectInstalledLanguages 现场探测（生产路径的接线）。
    const result = await makeIndexer(dir, dbPath, analyzer).enrichTokens();

    assert.equal(result.total, 2, '空词典目录 = 只有 en 与纯符号行可处理');
    for (const line of [JA_LINE, KO_LINE, ZH_LINE]) {
      assert.equal(analyzer.analyzed.includes(line), false, `${line} 不应被分析`);
      assert.equal(cacheRowCount(dbPath, line), 0, `${line} 不得被写进缓存`);
    }
    assert.equal(cacheRowCount(dbPath, EN_LINE), 1, 'en 不受词典可用性影响');
  } finally {
    if (previousDictDir === undefined) {
      delete process.env.OKASHI_DICT_DIR;
    } else {
      process.env.OKASHI_DICT_DIR = previousDictDir;
    }
    await rm(emptyDictDir, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  }
});

test('en 与 route === null（纯符号行）不受 availableLanguages 约束', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await makeIndexer(dir, dbPath, new StubJpNlpAnalyzer()).index();

    const analyzer = new PerCharAnalyzer();
    // 空集合：一门词典都没有（全新安装的第一形态），但 en / 纯符号仍必须照常处理。
    const result = await makeIndexer(dir, dbPath, analyzer, new Set<LanguageCode>()).enrichTokens();

    assert.equal(result.total, 2, '只有 en 行与纯符号行进入本轮');
    assert.equal(result.enriched, 2);
    assert.ok(analyzer.analyzed.includes(EN_LINE));
    assert.ok(analyzer.analyzed.includes(SYMBOL_LINE));

    assert.equal(cacheRowCount(dbPath, EN_LINE), 1, 'en 不依赖词典，缓存照写');
    assert.equal(cacheRowCount(dbPath, SYMBOL_LINE), 1, 'route === null 保持现行为，缓存照写');
    assert.ok(tokenCount(dbPath, EN_LINE) > 0);
    assert.equal(fallbackTokenCount(dbPath, EN_LINE), 0, 'en 行同样被真实 token 替换');

    // 词典不可用的三语仍然全部跳过。
    for (const line of [JA_LINE, KO_LINE, ZH_LINE]) {
      assert.equal(cacheRowCount(dbPath, line), 0, `${line} 不得被写进缓存`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
