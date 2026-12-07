/**
 * NLP token 入库策略（ADR-0057，修订 ADR-0054）。
 *
 * 本文件钉住：
 *   - 阶段一只有 ja 行得到临时 / 兜底 token；zh / ko 的真实 token 由 enrich 写入；
 *   - enrich 在对应引擎可用时写 ja / ko / zh / en 的真实 token；null 永不写；
 *   - 中韩行不使用 `tokenizeFallback`（pos='unknown'）——分析为空时跳过，不写缓存；
 *   - 缓存键按语言词典 id 隔离（cc-cedict / jieba / ko-dic），切换中文词典不串缓存；
 *   - upsert 写入口接受 ja / ko / zh / en，拒绝其他语种；
 *   - 重建只跑阶段一，非日语 token 仍由随后的 enrich 补齐。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { buildScopedAudioSongId } from '@okashi/core';
import {
  StubNlpAnalyzer,
  detectLanguage,
  type NlpAnalyzer,
  type LanguageCode,
  type LanguageContext,
  type Token
} from '@okashi/nlp';
import { SqliteIndexer, type IndexRecord } from '../src/index.js';
import { hashLibraryRoot } from '../src/scanner.js';

const JA_LINE = '君を想う';
const KO_LINE = '사랑해';
const ZH_LINE = '你好世界';
const EN_LINE = 'hello world';
const SYMBOL_LINE = '♪♪';
const MIXED_LINE = '君を想う hello';
const HAN_JA_LINE = '金輪際';
const TRANSLATION_LINE = '想着你';

async function makeFixture(): Promise<{ dir: string; dbPath: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-nlp-token-policy-'));
  const songs: Array<[string, string]> = [
    ['ja', `[00:01.00]${JA_LINE}\n`],
    ['ko', `[00:01.00]${KO_LINE}\n`],
    ['zh', `[00:01.00]${ZH_LINE}\n`],
    ['en', `[00:01.00]${EN_LINE}\n`],
    ['symbol', `[00:01.00]${SYMBOL_LINE}\n`],
    ['mixed', `[00:01.00]${MIXED_LINE}\n`],
    ['han-ja', `[00:01.00]君のことが好き\n[00:02.00]${HAN_JA_LINE}\n`],
    ['translation', `[00:01.00]${JA_LINE}\n[00:01.00]${TRANSLATION_LINE}\n`]
  ];
  for (const [name, lrc] of songs) {
    await writeFile(path.join(dir, `${name}.mp3`), Buffer.from('dummy-audio-bytes'));
    await writeFile(path.join(dir, `${name}.lrc`), lrc, 'utf8');
  }
  return { dir, dbPath: path.join(dir, 'okashi.sqlite') };
}

function withDb<T>(dbPath: string, fn: (db: Database.Database) => T): T {
  const db = new Database(dbPath);
  try {
    return fn(db);
  } finally {
    db.close();
  }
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

function tokenBases(dbPath: string, text: string): string[] {
  return withDb(dbPath, (db) =>
    (
      db
        .prepare(
          `SELECT lt.base_form FROM lyric_tokens lt
           JOIN song_lyrics sl ON sl.id = lt.lyric_id
           WHERE sl.original_text = ?
           ORDER BY lt.token_index ASC`
        )
        .all(text) as Array<{ base_form: string }>
    ).map((row) => row.base_form)
  );
}

function tokenCountByLang(dbPath: string, lang: string): number {
  return withDb(dbPath, (db) =>
    Number((db.prepare('SELECT COUNT(*) AS n FROM lyric_tokens WHERE lang = ?').get(lang) as { n: number }).n)
  );
}

function tokenOriginsByLang(dbPath: string, lang: string): string[] {
  return withDb(dbPath, (db) =>
    (
      db
        .prepare(
          `SELECT DISTINCT sl.original_text AS text
           FROM lyric_tokens lt
           JOIN song_lyrics sl ON sl.id = lt.lyric_id
           WHERE lt.lang = ?
           ORDER BY sl.original_text`
        )
        .all(lang) as Array<{ text: string }>
    ).map((row) => row.text)
  );
}

function unknownPosTokenCount(dbPath: string, text: string): number {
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

function cacheRowCount(dbPath: string, text: string): number {
  return withDb(dbPath, (db) =>
    Number(
      (db.prepare('SELECT COUNT(*) AS n FROM line_token_cache WHERE text_key LIKE ?').get(`%${text}`) as { n: number })
        .n
    )
  );
}

function cacheKeys(dbPath: string, text: string): string[] {
  return withDb(dbPath, (db) =>
    (
      db
        .prepare('SELECT text_key FROM line_token_cache WHERE text_key LIKE ? ORDER BY text_key')
        .all(`%${text}`) as Array<{ text_key: string }>
    ).map((row) => row.text_key)
  );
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
      pos: lang === 'en' ? 'NOUN' : '名詞',
      lang
    }));
  }
}

/** 模拟引擎异常 / 兜底输出：全部 pos=unknown 且无读音。 */
class UnknownPosAnalyzer implements NlpAnalyzer {
  readonly analyzed: string[] = [];

  async analyze(text: string, context?: LanguageContext): Promise<Token[]> {
    this.analyzed.push(text);
    return [this.tokenize(text, context)];
  }

  async analyzeBatch(texts: string[], contexts?: Array<LanguageContext | null>): Promise<Token[][]> {
    this.analyzed.push(...texts);
    return texts.map((text, index) => [this.tokenize(text, contexts?.[index] ?? undefined)]);
  }

  private tokenize(text: string, context?: LanguageContext): Token {
    const lang: LanguageCode = detectLanguage(text, context) ?? 'ja';
    return { surface: text.trim(), base: text.trim(), pos: 'unknown', lang };
  }
}

/** cc-cedict 的正常形态：POS 字段为 *（映射为 unknown），但带拼音读音。 */
class UnknownPosWithReadingAnalyzer implements NlpAnalyzer {
  async analyze(text: string): Promise<Token[]> {
    return this.tokenize(text);
  }

  async analyzeBatch(texts: string[]): Promise<Token[][]> {
    return texts.map((text) => this.tokenize(text));
  }

  private tokenize(text: string): Token[] {
    return [{ surface: text.trim(), base: text.trim(), pos: 'unknown', reading: 'ni3 hao3', lang: 'zh' }];
  }
}

test('阶段一：只有 ja 行生成临时 token，非日语行零 token / 零缓存', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() }).index();

    assert.ok(tokenCount(dbPath, JA_LINE) > 0, '日语正文行必须有 token');
    assert.ok(tokenCount(dbPath, MIXED_LINE) > 0, '含假名的日拉混排行按 ja 生成 token');
    assert.ok(tokenCount(dbPath, HAN_JA_LINE) > 0, '日语歌中的纯汉字行按 songPrimary 走 ja');

    for (const line of [KO_LINE, ZH_LINE, EN_LINE, SYMBOL_LINE, TRANSLATION_LINE]) {
      assert.equal(tokenCount(dbPath, line), 0, `${line} 阶段一必须零 token`);
      assert.equal(cacheRowCount(dbPath, line), 0, `${line} 阶段一不得写缓存`);
    }
    assert.equal(tokenCountByLang(dbPath, 'ko'), 0);
    assert.equal(tokenCountByLang(dbPath, 'zh'), 0);
    assert.deepEqual(
      tokenOriginsByLang(dbPath, 'en'),
      [MIXED_LINE],
      '阶段一只有 ja 混排行的拉丁段带 en；纯英语行仍零 token'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('enrich：引擎可用时写 ja / ko / zh / en 真实 token，符号不写', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() }).index();

    const analyzer = new LangAwareAnalyzer();
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer,
      zhDictKind: 'cc-cedict',
      availableLanguages: new Set<LanguageCode>(['ja', 'ko', 'zh', 'en'])
    }).enrichTokens();

    assert.ok(tokenCountByLang(dbPath, 'ja') > 0, 'ja 行有真实 token');
    assert.ok(tokenCountByLang(dbPath, 'ko') > 0, 'ko 行有真实 token');
    assert.ok(tokenCountByLang(dbPath, 'zh') > 0, 'zh 行有真实 token');
    assert.ok(tokenCountByLang(dbPath, 'en') > 0, 'en 行写真实 token');
    assert.ok(tokenCount(dbPath, EN_LINE) > 0);
    assert.equal(tokenCount(dbPath, SYMBOL_LINE), 0);
    assert.equal(tokenCount(dbPath, TRANSLATION_LINE), 0);
    assert.equal(unknownPosTokenCount(dbPath, ZH_LINE), 0, 'zh 行不得写兜底 token');
    assert.equal(unknownPosTokenCount(dbPath, KO_LINE), 0, 'ko 行不得写兜底 token');
    assert.equal(cacheRowCount(dbPath, ZH_LINE), 1);
    assert.equal(cacheRowCount(dbPath, KO_LINE), 1);
    assert.equal(cacheRowCount(dbPath, EN_LINE), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('enrich：只有 ja 可用时，zh / ko 行不进入分析器、零 token', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() }).index();

    const analyzer = new LangAwareAnalyzer();
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer,
      availableLanguages: new Set<LanguageCode>(['ja'])
    }).enrichTokens();

    assert.ok(analyzer.analyzed.includes(JA_LINE), 'ja 行照常 enrich');
    assert.equal(analyzer.analyzed.includes(KO_LINE), false, 'ko 不可用时不分析');
    assert.equal(analyzer.analyzed.includes(ZH_LINE), false, 'zh 不可用时不分析');
    assert.ok(tokenCount(dbPath, JA_LINE) > 0);
    assert.equal(tokenCountByLang(dbPath, 'ko'), 0);
    assert.equal(tokenCountByLang(dbPath, 'zh'), 0);
    assert.equal(tokenCountByLang(dbPath, 'en'), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('enrich：中韩行只拿到兜底 token 时跳过，不写缓存、不写 token', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() }).index();

    const analyzer = new UnknownPosAnalyzer();
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer,
      zhDictKind: 'cc-cedict',
      availableLanguages: new Set<LanguageCode>(['zh'])
    }).enrichTokens();

    assert.equal(analyzer.analyzed.includes(ZH_LINE), true, 'zh 行确实送入了分析器');
    assert.equal(tokenCount(dbPath, ZH_LINE), 0, '兜底输出不得写入 token');
    assert.equal(cacheRowCount(dbPath, ZH_LINE), 0, '兜底输出不得写缓存');
    assert.equal(tokenCountByLang(dbPath, 'zh'), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('enrich：英语行只拿到兜底 token 时同样跳过，不让 unknown 污染索引', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() }).index();

    const analyzer = new UnknownPosAnalyzer();
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer,
      availableLanguages: new Set<LanguageCode>(['en'])
    }).enrichTokens();

    assert.equal(analyzer.analyzed.includes(EN_LINE), true, 'en 行确实送入了分析器');
    assert.equal(tokenCount(dbPath, EN_LINE), 0, '兜底输出不得写入 token');
    assert.equal(cacheRowCount(dbPath, EN_LINE), 0, '兜底输出不得写缓存');
    assert.deepEqual(
      tokenOriginsByLang(dbPath, 'en'),
      [MIXED_LINE],
      '纯英语行不得写 token；混排 ja 行的阶段一 en 兜底不属本用例范围'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('enrich：POS unknown 但有读音的真实中文 token 仍写入（cc-cedict 常见）', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() }).index();

    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new UnknownPosWithReadingAnalyzer(),
      zhDictKind: 'cc-cedict',
      availableLanguages: new Set<LanguageCode>(['zh'])
    }).enrichTokens();

    assert.equal(tokenCount(dbPath, ZH_LINE), 1, '带拼音的中文 token 必须入库');
    assert.equal(unknownPosTokenCount(dbPath, ZH_LINE), 1, 'POS unknown 是 cc-cedict 的正常形态');
    assert.equal(cacheRowCount(dbPath, ZH_LINE), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('缓存键隔离：cc-cedict 与 jieba 不共用中文行缓存', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() }).index();

    const ccAnalyzer = new LangAwareAnalyzer('C');
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: ccAnalyzer,
      zhDictKind: 'cc-cedict',
      availableLanguages: new Set<LanguageCode>(['zh'])
    }).enrichTokens();
    assert.equal(ccAnalyzer.analyzed.includes(ZH_LINE), true);
    assert.ok(tokenBases(dbPath, ZH_LINE).includes('C你'));
    assert.equal(cacheRowCount(dbPath, ZH_LINE), 1);

    const jiebaAnalyzer = new LangAwareAnalyzer('J');
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: jiebaAnalyzer,
      zhDictKind: 'jieba',
      availableLanguages: new Set<LanguageCode>(['zh'])
    }).enrichTokens();
    assert.equal(jiebaAnalyzer.analyzed.includes(ZH_LINE), true, '换词典后必须重新分析，而不是命中旧缓存');
    assert.ok(tokenBases(dbPath, ZH_LINE).includes('J你'));
    assert.equal(tokenBases(dbPath, ZH_LINE).includes('C你'), false, '旧词典 token 必须被替换');
    assert.equal(cacheRowCount(dbPath, ZH_LINE), 2, '两套词典各有一条缓存');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('英语缓存键使用独立 engine id，不借用日语词典 id', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() }).index();
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new LangAwareAnalyzer(),
      availableLanguages: new Set<LanguageCode>(['en'])
    }).enrichTokens();

    const keys = cacheKeys(dbPath, EN_LINE);
    assert.equal(keys.length, 1);
    assert.ok(keys[0].includes('v11-zhko:'), `混合路由版本必须进 key：${keys[0]}`);
    assert.ok(keys[0].includes(`wink-en-v1:en:wink-en-v1:${EN_LINE}`), `unexpected key: ${keys[0]}`);
    assert.equal(keys[0].includes('ipadic'), false, '英语缓存不得回落日语词典 id');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('upsert 写入口接受 ja / ko / zh / en，拒绝未知语种', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    const indexer = new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() });
    const records: IndexRecord[] = [
      { songId: 'manual', lineIndex: 0, time: 1, base: '', surface: '', rawText: 'manual line' },
      {
        songId: 'manual',
        lineIndex: 0,
        time: 1,
        tokenIndex: 0,
        base: '사',
        surface: '사',
        rawText: 'manual line',
        pos: '名詞',
        lang: 'ko'
      },
      {
        songId: 'manual',
        lineIndex: 0,
        time: 1,
        tokenIndex: 1,
        base: '君',
        surface: '君',
        rawText: 'manual line',
        pos: '名詞',
        lang: 'ja'
      },
      {
        songId: 'manual',
        lineIndex: 0,
        time: 1,
        tokenIndex: 2,
        base: '你',
        surface: '你',
        rawText: 'manual line',
        pos: '名詞',
        lang: 'zh'
      },
      {
        songId: 'manual',
        lineIndex: 0,
        time: 1,
        tokenIndex: 3,
        base: 'hello',
        surface: 'hello',
        rawText: 'manual line',
        pos: '名詞',
        lang: 'en'
      },
      {
        songId: 'manual',
        lineIndex: 0,
        time: 1,
        tokenIndex: 4,
        base: 'boom',
        surface: 'boom',
        rawText: 'manual line',
        pos: 'NOUN',
        lang: 'xx'
      }
    ];
    await indexer.upsert(records);

    withDb(dbPath, (db) => {
      const rows = db
        .prepare(
          `SELECT lt.lang, lt.base_form FROM lyric_tokens lt
           JOIN song_lyrics sl ON sl.id = lt.lyric_id
           WHERE sl.original_text = 'manual line'
           ORDER BY lt.token_index ASC`
        )
        .all() as Array<{ lang: string; base_form: string }>;
      assert.deepEqual(
        rows,
        [
          { lang: 'ko', base_form: '사' },
          { lang: 'ja', base_form: '君' },
          { lang: 'zh', base_form: '你' },
          { lang: 'en', base_form: 'hello' }
        ],
        '只允许 ja / ko / zh / en token 落库'
      );
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('远程投影：阶段一仍只给 ja 行临时 token，中韩由 enrich 补齐', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    const indexer = new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() });
    const songId = await indexer.upsertRemoteTrack({
      provider: 'netease',
      externalId: 'nlp-policy-remote',
      title: 't',
      artists: ['a'],
      lyricState: 'ok',
      lyricLrc: `[00:01.00]${KO_LINE}\n[00:02.00]${JA_LINE}\n`
    });
    assert.equal(await indexer.projectRemoteTrack(songId), true);
    assert.equal(tokenCount(dbPath, KO_LINE), 0, '远程非日语行阶段一零 token');
    assert.ok(tokenCount(dbPath, JA_LINE) > 0, '远程日语行有 token');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('rebuild：阶段一仍只生成 ja 临时 token，未命中的 ko / en 不会伪造 token', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    const indexer = new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() });
    await indexer.index();
    withDb(dbPath, (db) => {
      db.prepare('INSERT INTO line_token_cache (text_key, tokens_json, updated_at) VALUES (?, ?, ?)').run(
        `test:ko:${KO_LINE}`,
        JSON.stringify([{ surface: '사', base: '사', pos: '名詞', lang: 'ko' }]),
        Date.now()
      );
    });

    await new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() }).rebuild();

    assert.ok(tokenCount(dbPath, JA_LINE) > 0, 'rebuild 后 ja 正文仍有临时 token');
    assert.ok(tokenCount(dbPath, HAN_JA_LINE) > 0, 'rebuild 后纯汉字日语行仍走 ja');
    for (const line of [KO_LINE, ZH_LINE, EN_LINE, SYMBOL_LINE, TRANSLATION_LINE]) {
      assert.equal(tokenCount(dbPath, line), 0, `${line} 在 rebuild 后必须零 token`);
    }
    assert.equal(cacheRowCount(dbPath, KO_LINE), 1, '旧缓存行保留但不被读取');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('rebuild：阶段一从缓存恢复 zh / ko / en 的真实 token（不依赖 enrich 重跑）', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() }).index();

    // 先让 enrich 产出真实 zh / ko / en token 并写缓存。
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new LangAwareAnalyzer(),
      zhDictKind: 'cc-cedict',
      availableLanguages: new Set<LanguageCode>(['ja', 'ko', 'zh', 'en'])
    }).enrichTokens();
    assert.ok(tokenCount(dbPath, ZH_LINE) > 0, 'enrich 后 zh 行有 token');
    assert.ok(tokenCount(dbPath, KO_LINE) > 0, 'enrich 后 ko 行有 token');
    assert.ok(tokenCountByLang(dbPath, 'zh') > 0);
    assert.ok(tokenCountByLang(dbPath, 'ko') > 0);
    assert.ok(tokenCountByLang(dbPath, 'en') > 0);

    // rebuild 只跑阶段一：必须从缓存恢复中韩 token，而不是把它们丢掉等 enrich。
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer(),
      zhDictKind: 'cc-cedict'
    }).rebuild();

    assert.ok(tokenCount(dbPath, ZH_LINE) > 0, 'rebuild 后 zh 行必须从缓存恢复 token');
    assert.ok(tokenCount(dbPath, KO_LINE) > 0, 'rebuild 后 ko 行必须从缓存恢复 token');
    assert.ok(tokenCountByLang(dbPath, 'zh') > 0);
    assert.ok(tokenCountByLang(dbPath, 'ko') > 0);
    assert.ok(tokenCountByLang(dbPath, 'en') > 0, 'rebuild 后 en 行必须从缓存恢复 token');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('英日双语歌带中文译文时不被稀释：纯汉字行按 ja 分词，且不与中文歌同名行串写', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-ja-primary-isolation-'));
  const dbPath = path.join(dir, 'okashi.sqlite');
  try {
    // 日语歌：3 行含假名 + 4 行纯英语 + 1 行纯汉字「絶対」，且每行带同时间戳中文译文（全表假名占比 3/16 = 0.1875 < 0.3，但正文 CJK 占比 3/4 = 0.75）
    const jaLrc = [
      '[00:01.00]一度きりの人生',
      '[00:01.00]只有一次的人生',
      '[00:02.00]後悔したくない',
      '[00:02.00]不想后悔',
      '[00:03.00]光の中へ',
      '[00:03.00]向着光中',
      '[00:04.00]Dancin in the moonlight',
      '[00:04.00]在月光下起舞',
      '[00:05.00]Shine all night long',
      '[00:05.00]整夜闪耀',
      '[00:06.00]Feel the beat now',
      '[00:06.00]感受节拍',
      '[00:07.00]Never look back',
      '[00:07.00]永不回头',
      '[00:08.00]絶対',
      '[00:08.00]绝对'
    ].join('\n');
    // 中文歌：同样包含纯汉字行「絶対」
    const zhLrc = ['[00:01.00]你好世界', '[00:02.00]今天天气不错', '[00:03.00]一起去散步', '[00:04.00]絶対'].join('\n');

    await writeFile(path.join(dir, 'ja-bilingual.mp3'), Buffer.from('dummy-audio-bytes'));
    await writeFile(path.join(dir, 'ja-bilingual.lrc'), `${jaLrc}\n`, 'utf8');
    await writeFile(path.join(dir, 'zh-shared.mp3'), Buffer.from('dummy-audio-bytes'));
    await writeFile(path.join(dir, 'zh-shared.lrc'), `${zhLrc}\n`, 'utf8');

    await new SqliteIndexer({ dbPath, audioDirs: [dir], analyzer: new StubNlpAnalyzer() }).index();

    const h = hashLibraryRoot(dir);
    const jaSongId = buildScopedAudioSongId(h, 'ja-bilingual');
    const zhSongId = buildScopedAudioSongId(h, 'zh-shared');

    // 阶段一：日语歌里的「絶対」必须走 ja，不得因为译文或英语行被判成 zh（零 token）
    withDb(dbPath, (db) => {
      const jaLangs = db
        .prepare(
          `SELECT DISTINCT lt.lang FROM lyric_tokens lt
           JOIN song_lyrics sl ON sl.id = lt.lyric_id
           WHERE sl.song_id = ? AND sl.original_text = '絶対'`
        )
        .all(jaSongId) as Array<{ lang: string }>;
      assert.deepEqual(jaLangs, [{ lang: 'ja' }], '阶段一日语歌纯汉字行必须生成 ja 兜底 token');
    });

    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new LangAwareAnalyzer(),
      zhDictKind: 'jieba',
      availableLanguages: new Set<LanguageCode>(['ja', 'zh', 'en'])
    }).enrichTokens();

    // 阶段二富化后：日语歌的「絶対」保持 lang='ja'，中文歌的「絶対」保持 lang='zh'，互不覆盖
    withDb(dbPath, (db) => {
      const jaLangs = db
        .prepare(
          `SELECT DISTINCT lt.lang FROM lyric_tokens lt
           JOIN song_lyrics sl ON sl.id = lt.lyric_id
           WHERE sl.song_id = ? AND sl.original_text = '絶対'`
        )
        .all(jaSongId) as Array<{ lang: string }>;
      const zhLangs = db
        .prepare(
          `SELECT DISTINCT lt.lang FROM lyric_tokens lt
           JOIN song_lyrics sl ON sl.id = lt.lyric_id
           WHERE sl.song_id = ? AND sl.original_text = '絶対'`
        )
        .all(zhSongId) as Array<{ lang: string }>;
      assert.deepEqual(jaLangs, [{ lang: 'ja' }], '富化后日语歌「絶対」必须是 ja');
      assert.deepEqual(zhLangs, [{ lang: 'zh' }], '富化后中文歌「絶対」必须是 zh，不能被日语歌串写');
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
