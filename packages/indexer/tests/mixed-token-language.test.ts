/**
 * Token 级混合语种写路径（prd AC1/AC3）。
 *
 * 夹具用临时曲库 + 真实 Lindera 词典：验证 lyric_tokens 的 lang 是词元自身语言、
 * line_token_cache 键带混合路由版本与英语分析器版本、旧整行 ja 缓存不会回灌、
 * 重复 rebuild 幂等。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  ENGLISH_TOKENIZER_ENGINE_ID,
  LinderaAnalyzer,
  StubNlpAnalyzer,
  resolveDictDir,
  type LanguageCode
} from '@okashi/nlp';
import { SqliteIndexer } from '../src/index.js';

const JA_MIXED_LINE = 'ありがとう thank you';
const JA_LATIN_TAIL = 'I am a venusだ';
const JA_MID_LATIN = '君は I love you って言った';
const ZH_MIXED_LINE = '你好 world';
const KO_MIXED_LINE = '사랑해 baby';
const EN_LINE = 'I built a home';
const SYMBOL_LINE = '♪♪';

const dictDir = resolveDictDir();
const hasIpadic = existsSync(path.join(dictDir, 'lindera-ipadic'));
const hasJieba = existsSync(path.join(dictDir, 'lindera-jieba'));
const hasCcCedict = existsSync(path.join(dictDir, 'lindera-cc-cedict'));
const hasKoDic = existsSync(path.join(dictDir, 'lindera-ko-dic'));
const hasAllDicts = hasIpadic && (hasJieba || hasCcCedict) && hasKoDic;

interface TokenRow {
  surface: string;
  base: string;
  pos: string | null;
  reading: string | null;
  lang: string;
}

async function makeFixture(): Promise<{ dir: string; dbPath: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-mixed-token-language-'));
  const songs: Array<[string, string]> = [
    [
      'ja-mixed',
      [
        `[00:01.00]${JA_MIXED_LINE}`,
        `[00:02.00]${JA_LATIN_TAIL}`,
        `[00:03.00]${JA_MID_LATIN}`,
        '[00:04.00]愛してる',
        ''
      ].join('\n')
    ],
    ['zh-mixed', `[00:01.00]${ZH_MIXED_LINE}\n`],
    ['ko-mixed', `[00:01.00]${KO_MIXED_LINE}\n`],
    ['en', `[00:01.00]${EN_LINE}\n`],
    ['symbol', `[00:01.00]${SYMBOL_LINE}\n`]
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

function readTokens(dbPath: string, text: string): TokenRow[] {
  return withDb(
    dbPath,
    (db) =>
      db
        .prepare(
          `SELECT lt.surface, lt.base_form AS base, lt.pos, lt.reading, lt.lang
         FROM lyric_tokens lt
         JOIN song_lyrics sl ON sl.id = lt.lyric_id
         WHERE sl.original_text = ?
         ORDER BY lt.token_index ASC`
        )
        .all(text) as TokenRow[]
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

function legacyKeyFor(key: string): string {
  const marker = ':v11-zhko:';
  const markerIndex = key.indexOf(marker);
  assert.ok(markerIndex > 0, `missing mixed routing marker: ${key}`);
  const prefix = key.slice(0, markerIndex);
  const [dictKind, route, , ...textParts] = key.slice(markerIndex + marker.length).split(':');
  return `${prefix}:${dictKind}:${route}:${textParts.join(':')}`;
}

function snapshot(dbPath: string): unknown[] {
  return withDb(dbPath, (db) => db.prepare('SELECT * FROM lyric_tokens ORDER BY lyric_id, token_index').all());
}

test(
  '混合行写入 ja+en token，line_token_cache 键包含混合路由与英语分析器版本',
  { skip: !hasAllDicts && 'missing lindera dictionaries' },
  async () => {
    const { dir, dbPath } = await makeFixture();
    try {
      await new SqliteIndexer({
        dbPath,
        audioDirs: [dir],
        analyzer: new StubNlpAnalyzer(),
        availableLanguages: new Set<LanguageCode>(['ja', 'ko', 'zh', 'en'])
      }).index();

      // 阶段一兜底已按脚本给拉丁段标 en（pos=unknown），但不会写缓存。
      assert.deepEqual(
        readTokens(dbPath, JA_MIXED_LINE).map((token) => [token.surface, token.lang, token.pos]),
        [
          ['ありがとう', 'ja', 'unknown'],
          ['thank', 'en', 'unknown'],
          ['you', 'en', 'unknown']
        ]
      );
      assert.deepEqual(cacheKeys(dbPath, JA_MIXED_LINE), []);

      await new SqliteIndexer({
        dbPath,
        audioDirs: [dir],
        analyzer: new LinderaAnalyzer({ dictDir }),
        availableLanguages: new Set<LanguageCode>(['ja', 'ko', 'zh', 'en'])
      }).enrichTokens();

      assert.deepEqual(
        readTokens(dbPath, JA_MIXED_LINE).map((token) => [token.surface, token.lang, token.pos, token.reading]),
        [
          ['ありがとう', 'ja', '感動詞', 'ありがとう'],
          ['thank', 'en', 'VERB', null],
          ['you', 'en', 'PRON', null]
        ]
      );

      assert.deepEqual(
        readTokens(dbPath, JA_LATIN_TAIL).map((token) => [token.surface, token.lang, token.pos]),
        [
          ['I', 'en', 'PRON'],
          ['am', 'en', 'AUX'],
          ['a', 'en', 'DET'],
          ['venus', 'en', 'NOUN'],
          ['だ', 'ja', '助動詞']
        ]
      );

      const midLatin = readTokens(dbPath, JA_MID_LATIN);
      assert.deepEqual(
        midLatin.filter((token) => token.lang === 'en').map((token) => token.surface),
        ['I', 'love', 'you']
      );
      assert.ok(midLatin.some((token) => token.surface === '言っ' && token.lang === 'ja'));

      const zh = readTokens(dbPath, ZH_MIXED_LINE);
      assert.ok(zh.filter((token) => token.lang === 'zh').length > 0);
      assert.deepEqual(
        zh.filter((token) => token.lang === 'en').map((token) => token.surface),
        ['world']
      );

      const ko = readTokens(dbPath, KO_MIXED_LINE);
      assert.deepEqual(
        ko.filter((token) => token.lang === 'ko').map((token) => ({ surface: token.surface, base: token.base })),
        [{ surface: '사랑해', base: '사랑하다' }]
      );
      assert.deepEqual(
        ko.filter((token) => token.lang === 'en').map((token) => token.surface),
        ['baby']
      );

      assert.ok(readTokens(dbPath, EN_LINE).every((token) => token.lang === 'en'));
      assert.deepEqual(readTokens(dbPath, SYMBOL_LINE), []);

      for (const line of [JA_MIXED_LINE, JA_LATIN_TAIL, JA_MID_LATIN, ZH_MIXED_LINE, KO_MIXED_LINE]) {
        const keys = cacheKeys(dbPath, line);
        assert.equal(keys.length, 1, `${line} should have one cache row`);
        assert.ok(keys[0].includes('v11-zhko:'), `mixed routing version missing: ${keys[0]}`);
        assert.ok(keys[0].includes(ENGLISH_TOKENIZER_ENGINE_ID), `english engine id missing: ${keys[0]}`);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
);

test('旧整行 ja 缓存不命中；重复 rebuild 幂等', { skip: !hasAllDicts && 'missing lindera dictionaries' }, async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer(),
      availableLanguages: new Set<LanguageCode>(['ja', 'en'])
    }).index();
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new LinderaAnalyzer({ dictDir }),
      availableLanguages: new Set<LanguageCode>(['ja', 'en'])
    }).enrichTokens();

    const [key] = cacheKeys(dbPath, JA_MIXED_LINE);
    assert.ok(key, 'enriched mixed line must have a cache row');
    const legacyKey = legacyKeyFor(key);
    assert.notEqual(legacyKey, key);

    withDb(dbPath, (db) => {
      db.prepare('DELETE FROM line_token_cache WHERE text_key = ?').run(key);
      db.prepare('INSERT INTO line_token_cache (text_key, tokens_json, updated_at) VALUES (?, ?, ?)').run(
        legacyKey,
        JSON.stringify([
          { surface: 'ありがとう', base: 'ありがとう', pos: '感動詞', reading: 'ありがとう', lang: 'ja' },
          { surface: 'LEGACY', base: 'LEGACY', pos: '名詞', lang: 'ja' }
        ]),
        Date.now()
      );
    });

    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer(),
      availableLanguages: new Set<LanguageCode>(['ja', 'en'])
    }).rebuild();

    const rebuilt = readTokens(dbPath, JA_MIXED_LINE);
    assert.equal(
      rebuilt.some((token) => token.surface === 'LEGACY'),
      false,
      '旧整行 ja 缓存不得灌回'
    );
    assert.ok(
      rebuilt.some((token) => token.lang === 'en'),
      '未命中新 key 时阶段一按混合分段产出 en 兜底'
    );
    assert.equal(
      readTokens(dbPath, EN_LINE).some((token) => token.lang !== 'en'),
      false
    );

    const first = snapshot(dbPath);
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer(),
      availableLanguages: new Set<LanguageCode>(['ja', 'en'])
    }).rebuild();
    assert.deepEqual(snapshot(dbPath), first, '重复 rebuild 必须幂等');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
