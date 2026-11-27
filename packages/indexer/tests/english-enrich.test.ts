/**
 * 英语真分析器 → lyric_tokens 的端到端夹具（ADR-0063）。
 *
 * 不依赖任何 Lindera 词典：英语分析器只需 wink / node-lemmatizer；使用临时曲库，
 * 验证 enrich 写入 lang='en'、rebuild 从 line_token_cache 恢复。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { LinderaAnalyzer, StubNlpAnalyzer, type LanguageCode } from '@okashi/nlp';
import { SqliteIndexer } from '../src/index.js';

async function makeFixture(): Promise<{ dir: string; dbPath: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-english-enrich-'));
  await writeFile(path.join(dir, 'english.mp3'), Buffer.from('dummy-audio-bytes'));
  await writeFile(
    path.join(dir, 'english.lrc'),
    [
      '[00:01.00]I built a home',
      '[00:02.00]angels and children',
      '[00:03.00]The building stands',
      '[00:04.00]She is building a home',
      ''
    ].join('\n'),
    'utf8'
  );
  return { dir, dbPath: path.join(dir, 'okashi.sqlite') };
}

function readTokenBases(dbPath: string, text: string): Array<{ base: string; pos: string; lang: string }> {
  const db = new Database(dbPath);
  try {
    return db
      .prepare(
        `SELECT lt.base_form AS base, lt.pos, lt.lang
         FROM lyric_tokens lt
         JOIN song_lyrics sl ON sl.id = lt.lyric_id
         WHERE sl.original_text = ?
         ORDER BY lt.token_index ASC`
      )
      .all(text) as Array<{ base: string; pos: string; lang: string }>;
  } finally {
    db.close();
  }
}

test('临时曲库：英语 enrich 写入 lang=en，rebuild 从缓存恢复', async () => {
  const { dir, dbPath } = await makeFixture();
  const dictDir = await mkdtemp(path.join(tmpdir(), 'okashi-english-empty-dicts-'));
  try {
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer(),
      availableLanguages: new Set<LanguageCode>(['en'])
    }).index();
    assert.deepEqual(readTokenBases(dbPath, 'I built a home'), [], '阶段一英语行零 token');

    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new LinderaAnalyzer({ dictDir }),
      availableLanguages: new Set<LanguageCode>(['en'])
    }).enrichTokens();

    const built = readTokenBases(dbPath, 'I built a home');
    assert.ok(built.length > 0);
    assert.ok(built.every((token) => token.lang === 'en'));
    assert.equal(built.find((token) => token.base === 'build')?.pos, 'VERB');

    const angels = readTokenBases(dbPath, 'angels and children');
    assert.ok(angels.some((token) => token.base === 'angel'));
    assert.ok(angels.some((token) => token.base === 'child'));
    assert.equal(readTokenBases(dbPath, 'The building stands').find((token) => token.base === 'building')?.pos, 'NOUN');
    assert.equal(readTokenBases(dbPath, 'She is building a home').find((token) => token.base === 'build')?.pos, 'VERB');

    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer(),
      availableLanguages: new Set<LanguageCode>(['en'])
    }).rebuild();

    const rebuilt = readTokenBases(dbPath, 'angels and children');
    assert.ok(
      rebuilt.some((token) => token.base === 'angel'),
      'rebuild 必须从缓存恢复英语 token'
    );
    assert.ok(rebuilt.every((token) => token.lang === 'en'));
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(dictDir, { recursive: true, force: true });
  }
});
