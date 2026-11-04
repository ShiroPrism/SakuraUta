/**
 * 官方 NLP 语种（ja）缺失时的 enrich 跳过（ADR-0054）。
 *
 * 新口径下 ko/zh/en/null 不进入官方 token 流程；`availableLanguages` 只决定 ja
 * 是否 enrich。缺失 ja 时必须：不送分析器、不写 `line_token_cache`、不写/替换
 * `lyric_tokens`，且不把跳过的行计入 `total`。
 *
 * 本文件钉住：
 *   1. ja 缺词典 → 整批跳过；非日语行本来就不进入 enrich；
 *   2. 补 ja 词典后再次 enrich → 只补 ja + 写真实 token 与缓存；
 *   3. 幂等：补齐后再跑一轮 `total = 0`；
 *   4. 现场探测（空词典目录）与显式 availableLanguages 同口径；
 *   5. 非日语路由（ko/zh/en/纯符号）永远不进入分析器 / 缓存 / token。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { StubJpNlpAnalyzer, detectLanguage, type JpNlpAnalyzer, type LanguageCode, type Token } from '@okashi/jp-nlp';
import { SqliteIndexer } from '../src/index.js';

const JA_LINE = '君を想う';
const KO_LINE = '사랑해';
const ZH_LINE = '你好世界';
const EN_LINE = 'hello world';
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

function tokenizePerChar(text: string): Token[] {
  const lang: LanguageCode = detectLanguage(text) ?? 'ja';
  return [...text.trim()].map((char) => ({ surface: char, base: `${char}!`, pos: '名詞', lang }));
}

class PerCharAnalyzer implements JpNlpAnalyzer {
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

function assertNonJapaneseZero(dbPath: string): void {
  for (const line of [KO_LINE, ZH_LINE, EN_LINE, SYMBOL_LINE]) {
    assert.equal(tokenCount(dbPath, line), 0, `${line} 不得生成 token`);
    assert.equal(cacheRowCount(dbPath, line), 0, `${line} 不得写缓存`);
  }
  assert.equal(tokenCountByLang(dbPath, 'ko'), 0);
  assert.equal(tokenCountByLang(dbPath, 'zh'), 0);
  assert.equal(tokenCountByLang(dbPath, 'en'), 0);
}

test('缺 ja 词典：ja 跳过且不写缓存；非日语行不进入 enrich', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await makeIndexer(dir, dbPath, new StubJpNlpAnalyzer()).index();
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 1);
    assertNonJapaneseZero(dbPath);

    const analyzer = new PerCharAnalyzer();
    const skipped = await makeIndexer(dir, dbPath, analyzer, new Set<LanguageCode>(['ko', 'zh', 'en'])).enrichTokens();
    assert.equal(skipped.total, 0, 'ja 缺失时没有任何官方 NLP key 可处理');
    assert.equal(analyzer.analyzed.length, 0, '非日语行不得进入分析器');
    assert.equal(cacheRowCount(dbPath, JA_LINE), 0, '缺词典的 ja 不得写缓存');
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 1, '兜底 token 原地保留');
    assertNonJapaneseZero(dbPath);

    const filled = await makeIndexer(dir, dbPath, analyzer, ALL_LANGUAGES).enrichTokens();
    assert.equal(filled.total, 1, '只有 ja 这一行是 miss');
    assert.equal(filled.enriched, 1);
    assert.equal(analyzer.analyzed.includes(JA_LINE), true);
    assert.equal(analyzer.analyzed.includes(KO_LINE), false);
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 0, '补齐后兜底被替换');
    assert.ok(tokenCount(dbPath, JA_LINE) > 1);
    assert.equal(cacheRowCount(dbPath, JA_LINE), 1);
    assertNonJapaneseZero(dbPath);

    const rerun = await makeIndexer(dir, dbPath, analyzer, ALL_LANGUAGES).enrichTokens();
    assert.equal(rerun.total, 0);
    assert.equal(rerun.enriched, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('缺省现场探测：空词典目录 ⇒ total=0，只保留 ja 阶段一兜底', async () => {
  const { dir, dbPath } = await makeFixture();
  const emptyDictDir = await mkdtemp(path.join(tmpdir(), 'okashi-empty-dicts-'));
  const previousDictDir = process.env.OKASHI_DICT_DIR;
  process.env.OKASHI_DICT_DIR = emptyDictDir;
  try {
    await makeIndexer(dir, dbPath, new StubJpNlpAnalyzer()).index();

    const analyzer = new PerCharAnalyzer();
    const result = await makeIndexer(dir, dbPath, analyzer).enrichTokens();

    assert.equal(result.total, 0, '没有 ja 词典时没有任何官方 NLP key');
    assert.equal(analyzer.analyzed.length, 0, '不得分析任何行');
    assert.equal(cacheRowCount(dbPath, JA_LINE), 0);
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 1);
    assertNonJapaneseZero(dbPath);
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

test('availableLanguages 只影响 ja：空集合也不处理 en / 纯符号', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await makeIndexer(dir, dbPath, new StubJpNlpAnalyzer()).index();

    const analyzer = new PerCharAnalyzer();
    const result = await makeIndexer(dir, dbPath, analyzer, new Set<LanguageCode>()).enrichTokens();

    assert.equal(result.total, 0, '空集合没有 ja，en / 纯符号也不进入官方 NLP');
    assert.equal(analyzer.analyzed.length, 0);
    assertNonJapaneseZero(dbPath);
    assert.equal(cacheRowCount(dbPath, JA_LINE), 0);
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
