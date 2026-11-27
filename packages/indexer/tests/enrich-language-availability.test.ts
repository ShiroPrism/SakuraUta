/**
 * enrich 的语言可用性（ADR-0057，修订 ADR-0054）。
 *
 * 每个语言独立判断：ja 缺失不阻塞 zh / ko，反之亦然；不可用语言的行
 * **不分析、不写缓存、不写 token**，且不计入 `total`。en 恒可用（无词典资产）；
 * 纯符号行不进入 enrich。
 *
 * 本文件钉住：
 *   1. ja 缺词典但 zh / ko 可用 → 只补 zh / ko，ja 兜底原地保留；
 *   2. 补 ja 词典后再次 enrich → 只补 ja，zh / ko 命中缓存；
 *   3. 幂等：全部补齐后再跑一轮 `total = 0`；
 *   4. 现场探测（空词典目录）与显式 availableLanguages 同口径；
 *   5. 只含 zh 的可用集合只处理 zh，不碰 ja / ko。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  StubNlpAnalyzer,
  detectLanguage,
  type NlpAnalyzer,
  type LanguageCode,
  type LanguageContext,
  type Token
} from '@okashi/nlp';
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
  analyzer: NlpAnalyzer,
  availableLanguages?: ReadonlySet<LanguageCode>
): SqliteIndexer {
  return new SqliteIndexer({
    dbPath,
    audioDirs: [dir],
    analyzer,
    zhDictKind: 'cc-cedict',
    availableLanguages
  });
}

function withDb<T>(dbPath: string, fn: (db: Database.Database) => T): T {
  const db = new Database(dbPath);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

/** 按行路由返回 token；prefix 用于区分不同词典的产出。 */
class LangAwareAnalyzer implements NlpAnalyzer {
  readonly analyzed: string[] = [];

  constructor(private readonly prefix = '') {}

  async analyze(text: string, context?: LanguageContext): Promise<Token[]> {
    this.analyzed.push(text);
    return this.tokenize(text, context);
  }

  async analyzeBatch(texts: string[], contexts?: Array<LanguageContext | null>): Promise<Token[][]> {
    this.analyzed.push(...texts);
    return texts.map((text, index) => this.tokenize(text, contexts?.[index] ?? undefined));
  }

  private tokenize(text: string, context?: LanguageContext): Token[] {
    const lang: LanguageCode = detectLanguage(text, context) ?? 'ja';
    return [...text.trim()].map((char) => ({
      surface: char,
      base: `${this.prefix}${char}`,
      pos: '名詞',
      lang
    }));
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

test('缺 ja 但 zh / ko 可用：ja 跳过，zh / ko 照常 enrich', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await makeIndexer(dir, dbPath, new StubNlpAnalyzer()).index();
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 1);

    const analyzer = new LangAwareAnalyzer();
    const first = await makeIndexer(dir, dbPath, analyzer, new Set<LanguageCode>(['ko', 'zh', 'en'])).enrichTokens();
    assert.equal(first.total, 3, '处理 ko + zh + en 三条 key');
    assert.equal(first.enriched, 3);
    assert.equal(analyzer.analyzed.includes(JA_LINE), false, 'ja 缺词典不得进入分析器');
    assert.equal(analyzer.analyzed.includes(KO_LINE), true);
    assert.equal(analyzer.analyzed.includes(ZH_LINE), true);
    assert.equal(analyzer.analyzed.includes(EN_LINE), true);
    assert.equal(cacheRowCount(dbPath, JA_LINE), 0, '缺词典的 ja 不得写缓存');
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 1, 'ja 兜底原地保留');
    assert.ok(tokenCount(dbPath, KO_LINE) > 0, 'ko 行有真实 token');
    assert.ok(tokenCount(dbPath, ZH_LINE) > 0, 'zh 行有真实 token');
    assert.ok(tokenCount(dbPath, EN_LINE) > 0, 'en 恒可用，正常写 token');
    assert.equal(tokenCount(dbPath, SYMBOL_LINE), 0);
    assert.ok(tokenCountByLang(dbPath, 'en') > 0);

    const second = await makeIndexer(dir, dbPath, analyzer, ALL_LANGUAGES).enrichTokens();
    assert.equal(second.total, 1, '只剩 ja 这一行是 miss；zh / ko 命中缓存');
    assert.equal(second.enriched, 1);
    assert.equal(analyzer.analyzed.includes(JA_LINE), true);
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 0, '补齐后 ja 兜底被替换');
    assert.ok(tokenCount(dbPath, JA_LINE) > 1);
    assert.equal(cacheRowCount(dbPath, JA_LINE), 1);
    assert.equal(cacheRowCount(dbPath, KO_LINE), 1);
    assert.equal(cacheRowCount(dbPath, ZH_LINE), 1);
    assert.equal(cacheRowCount(dbPath, EN_LINE), 1);

    const rerun = await makeIndexer(dir, dbPath, analyzer, ALL_LANGUAGES).enrichTokens();
    assert.equal(rerun.total, 0);
    assert.equal(rerun.enriched, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('缺省现场探测：空词典目录仍处理 en，其它语言保留 ja 阶段一兜底', async () => {
  const { dir, dbPath } = await makeFixture();
  const emptyDictDir = await mkdtemp(path.join(tmpdir(), 'okashi-empty-dicts-'));
  const previousDictDir = process.env.OKASHI_DICT_DIR;
  process.env.OKASHI_DICT_DIR = emptyDictDir;
  try {
    await makeIndexer(dir, dbPath, new StubNlpAnalyzer()).index();

    const analyzer = new LangAwareAnalyzer();
    const result = await makeIndexer(dir, dbPath, analyzer).enrichTokens();

    assert.equal(result.total, 1, '没有 ja / ko / zh 词典时只剩 en');
    assert.deepEqual(analyzer.analyzed, [EN_LINE], '只分析英语行');
    assert.equal(cacheRowCount(dbPath, JA_LINE), 0);
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 1);
    assert.equal(tokenCount(dbPath, KO_LINE), 0);
    assert.equal(tokenCount(dbPath, ZH_LINE), 0);
    assert.ok(tokenCount(dbPath, EN_LINE) > 0, 'en 无词典依赖，始终可分析');
    assert.equal(tokenCount(dbPath, SYMBOL_LINE), 0);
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

test('availableLanguages 按语言独立：空集合不处理任何行，只含 zh 时只处理 zh', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await makeIndexer(dir, dbPath, new StubNlpAnalyzer()).index();

    const emptyAnalyzer = new LangAwareAnalyzer();
    const empty = await makeIndexer(dir, dbPath, emptyAnalyzer, new Set<LanguageCode>()).enrichTokens();
    assert.equal(empty.total, 0, '空集合没有任何可用语言');
    assert.equal(emptyAnalyzer.analyzed.length, 0);
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 1);
    assert.equal(tokenCount(dbPath, ZH_LINE), 0);
    assert.equal(tokenCount(dbPath, KO_LINE), 0);

    const zhAnalyzer = new LangAwareAnalyzer('Z');
    const zhOnly = await makeIndexer(dir, dbPath, zhAnalyzer, new Set<LanguageCode>(['zh'])).enrichTokens();
    assert.equal(zhOnly.total, 1, '只处理 zh 一行');
    assert.equal(zhOnly.enriched, 1);
    assert.equal(zhAnalyzer.analyzed.includes(ZH_LINE), true);
    assert.equal(zhAnalyzer.analyzed.includes(JA_LINE), false, 'ja 不可用时不分析');
    assert.equal(zhAnalyzer.analyzed.includes(KO_LINE), false, 'ko 不可用时不分析');
    assert.ok(tokenCount(dbPath, ZH_LINE) > 0);
    assert.equal(fallbackTokenCount(dbPath, JA_LINE), 1, 'ja 仍未 enrich');
    assert.equal(tokenCount(dbPath, KO_LINE), 0);
    assert.equal(cacheRowCount(dbPath, ZH_LINE), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
