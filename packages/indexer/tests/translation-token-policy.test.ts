/**
 * 译文行零 token（ADR-0029 §4 / ADR-0033 决策 5）。
 *
 * 现场：双语 LRC 的译文行必须保留在 `song_lyrics`（音频译文读取依赖它），
 * 但绝不能拥有 `lyric_tokens`；阶段一、enrich、增量索引历史清理、远程投影四条路径共用同一判定。
 *
 * 环境无关：临时目录 + 桩分析器，不触碰真实曲库。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { StubJpNlpAnalyzer, type JpNlpAnalyzer, type LanguageCode, type Token } from '@okashi/jp-nlp';
import { SqliteIndexer } from '../src/index.js';

const BILINGUAL_LRC = `[00:10.00]指の混ざり 頬の香り
[00:10.00]指尖的交缠 脸颊的清香
[00:20.00]君を想う
[00:20.00]想着你
`;

const BILINGUAL_LRC_NO_KANA_FIRST = `[00:30.00]漢字正文
[00:30.00]中文翻译
`;

const REMOTE_TLYRIC_LRC = `[00:01.00]沈むように溶けてゆくように
[00:01.00]像沉没般融化
[00:05.00]二人だけの空が広がる夜に
[00:05.00]只有两人的天空延展的夜里
`;

async function makeFixture(lrc = BILINGUAL_LRC): Promise<{ dir: string; dbPath: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-translation-policy-'));
  await writeFile(path.join(dir, 'song1.mp3'), Buffer.from('dummy-audio-bytes'));
  await writeFile(path.join(dir, 'song1.lrc'), lrc, 'utf8');
  return { dir, dbPath: path.join(dir, 'okashi.sqlite') };
}

function makeIndexer(dir: string, dbPath: string, analyzer: JpNlpAnalyzer = new StubJpNlpAnalyzer()): SqliteIndexer {
  return new SqliteIndexer({ dbPath, libraryDir: dir, analyzer });
}

function withDb<T>(dbPath: string, fn: (db: Database.Database) => T): T {
  const db = new Database(dbPath);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function lyricIdByText(db: Database.Database, text: string): number {
  const row = db.prepare('SELECT id FROM song_lyrics WHERE original_text = ? LIMIT 1').get(text) as
    { id: number } | undefined;
  assert.ok(row, `找不到行：${text}`);
  return row.id;
}

function tokenCount(db: Database.Database, lyricId: number): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM lyric_tokens WHERE lyric_id = ?').get(lyricId) as { n: number };
  return Number(row.n);
}

/** 每个字符一个 token，便于断言“正文有 token / 译文零 token”。 */
class CharAnalyzer implements JpNlpAnalyzer {
  async analyze(text: string): Promise<Token[]> {
    return [...text.trim()].map((char) => ({
      surface: char,
      base: char,
      pos: '名詞',
      lang: 'ja' as const
    }));
  }

  async analyzeBatch(texts: string[]): Promise<Token[][]> {
    return texts.map((text) =>
      [...text.trim()].map((char) => ({ surface: char, base: char, pos: '名詞', lang: 'ja' as const }))
    );
  }
}

test('阶段一：双语 LRC 保留译文行，但译文行零 token', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await makeIndexer(dir, dbPath).index();

    withDb(dbPath, (db) => {
      const japanese = lyricIdByText(db, '指の混ざり 頬の香り');
      const chinese = lyricIdByText(db, '指尖的交缠 脸颊的清香');
      assert.ok(tokenCount(db, japanese) > 0, '正文行必须有 token');
      assert.equal(tokenCount(db, chinese), 0, '译文行必须零 token');
      assert.equal(
        (db.prepare('SELECT COUNT(*) AS n FROM song_lyrics').get() as { n: number }).n,
        4,
        '译文行仍保留在 song_lyrics'
      );
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('全无假名组：首条判为正文（历史 token 保留），后续译文零 token', async () => {
  const { dir, dbPath } = await makeFixture(BILINGUAL_LRC_NO_KANA_FIRST);
  try {
    await makeIndexer(dir, dbPath).index();

    // 新口径下 zh 行不生成 token；模拟旧版 enrich 曾给两行都写过 token，
    // index() 收尾的历史清理仍必须只删第 2 条（译文），保留第 1 条（正文）。
    withDb(dbPath, (db) => {
      const insert = db.prepare(
        'INSERT INTO lyric_tokens (lyric_id, token_index, surface, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?)'
      );
      insert.run(lyricIdByText(db, '漢字正文'), 0, '漢', '漢', '名詞', 'zh');
      insert.run(lyricIdByText(db, '中文翻译'), 0, '中', '中', '名詞', 'zh');
    });

    await makeIndexer(dir, dbPath).index();

    withDb(dbPath, (db) => {
      assert.ok(tokenCount(db, lyricIdByText(db, '漢字正文')) > 0, '无假名组首条必须保留为正文');
      assert.equal(tokenCount(db, lyricIdByText(db, '中文翻译')), 0, '无假名组后续行判为译文');
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('enrichTokens：清掉译文行历史 token，正文 token 不变，重复执行幂等', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();

    // 模拟旧版 enrich 已给译文行写入 token 的坏数据。
    withDb(dbPath, (db) => {
      const chinese = lyricIdByText(db, '指尖的交缠 脸颊的清香');
      db.prepare(
        'INSERT INTO lyric_tokens (lyric_id, token_index, surface, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(chinese, 0, '的', '的', '接尾辞', 'ja');
    });
    assert.equal(
      withDb(dbPath, (db) => tokenCount(db, lyricIdByText(db, '指尖的交缠 脸颊的清香'))),
      1
    );

    // availableLanguages 显式全开：本用例验的是译文行清理口径，不依赖本机词典目录
    // （缺省时 enrich 现场探测词典，CI 无词典会整行跳过 —— 见 enrich-language-availability）。
    const enricher = new SqliteIndexer({
      dbPath,
      libraryDir: dir,
      analyzer: new CharAnalyzer(),
      availableLanguages: new Set<LanguageCode>(['ja', 'ko', 'zh', 'en'])
    });
    await enricher.enrichTokens();

    withDb(dbPath, (db) => {
      assert.ok(tokenCount(db, lyricIdByText(db, '指の混ざり 頬の香り')) > 0, '正文 token 保留');
      assert.equal(tokenCount(db, lyricIdByText(db, '指尖的交缠 脸颊的清香')), 0, '译文 token 被清空');
    });

    await enricher.enrichTokens();
    withDb(dbPath, (db) => {
      assert.equal(tokenCount(db, lyricIdByText(db, '指尖的交缠 脸颊的清香')), 0, '重复 enrich 不复活译文 token');
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('增量索引：LRC mtime 未变也清理旧译文 token，只删 token 不删行', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await makeIndexer(dir, dbPath).index();

    const beforeRows = withDb(
      dbPath,
      (db) => (db.prepare('SELECT COUNT(*) AS n FROM song_lyrics').get() as { n: number }).n
    );
    withDb(dbPath, (db) => {
      const chinese = lyricIdByText(db, '指尖的交缠 脸颊的清香');
      db.prepare(
        'INSERT INTO lyric_tokens (lyric_id, token_index, surface, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(chinese, 0, '的', '的', '接尾辞', 'ja');
    });

    // 不修改 LRC，index() 会跳过该歌曲；收尾清理仍必须执行。
    await makeIndexer(dir, dbPath).index();

    withDb(dbPath, (db) => {
      assert.equal(tokenCount(db, lyricIdByText(db, '指尖的交缠 脸颊的清香')), 0, '历史译文 token 被清理');
      assert.ok(tokenCount(db, lyricIdByText(db, '君を想う')) > 0, '正文 token 不受影响');
      assert.equal(
        (db.prepare('SELECT COUNT(*) AS n FROM song_lyrics').get() as { n: number }).n,
        beforeRows,
        '只删 token，不删行'
      );
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('远程投影：tlyric 合并后的译文行零 token，正文行可搜', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    const indexer = makeIndexer(dir, dbPath);
    const songId = await indexer.upsertRemoteTrack({
      provider: 'netease',
      externalId: 'tlyric-1',
      title: '夜に駆ける',
      artists: ['YOASOBI'],
      lyricState: 'ok',
      lyricLrc: REMOTE_TLYRIC_LRC
    });
    assert.equal(await indexer.projectRemoteTrack(songId), true);

    withDb(dbPath, (db) => {
      const rows = db
        .prepare('SELECT id, original_text FROM song_lyrics WHERE song_id = ? ORDER BY id')
        .all(songId) as Array<{
        id: number;
        original_text: string;
      }>;
      assert.equal(rows.length, 4, '译文行仍保留');
      for (const row of rows) {
        const expected = row.original_text.includes('沈む') || row.original_text.includes('二人') ? true : false;
        assert.equal(tokenCount(db, row.id) > 0, expected, `${row.original_text} token 归属错误`);
      }
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('共享 original_text：只清译文 lyric_id，正文同名行的 token 保留', async () => {
  const { dir, dbPath } = await makeFixture();
  const sharedText = '君の名は';
  try {
    // 第二个条目有同样文本但同时间戳只有一条（正文），与 song1 的译文行共享 original_text。
    await writeFile(path.join(dir, 'song2.mp3'), Buffer.from('dummy-audio-bytes'));
    await writeFile(path.join(dir, 'song2.lrc'), `[00:10.00]${sharedText}\n`, 'utf8');
    // song1 的同时间戳正文 + 同名译文（两行同文；无假名前两条 → 首条正文、第二条译文）。
    await writeFile(path.join(dir, 'song1.lrc'), `[00:10.00]${sharedText}\n[00:10.00]${sharedText}\n`, 'utf8');

    await makeIndexer(dir, dbPath).index();

    withDb(dbPath, (db) => {
      const rows = db
        .prepare('SELECT id, song_id FROM song_lyrics WHERE original_text = ? ORDER BY song_id, id')
        .all(sharedText) as Array<{ id: number; song_id: string }>;
      assert.equal(rows.length, 3, 'song1 两行 + song2 一行');

      const song2 = rows.find((row) => row.song_id.includes('song2'));
      const song1 = rows.filter((row) => row.song_id.includes('song1'));
      assert.ok(song2 && song1.length === 2);
      assert.ok(tokenCount(db, song2.id) > 0, 'song2 的正文同名行必须保留 token');
      assert.ok(tokenCount(db, song1[0].id) > 0, 'song1 组首条正文必须保留 token');
      assert.equal(tokenCount(db, song1[1].id), 0, 'song1 组第二条译文零 token');
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('含假名的中文译文：第 2 条仍零 token（网易云真实形态）', async () => {
  const { dir, dbPath } = await makeFixture();
  const japanese = '希代の鬼才の素敵なこの大・天・才！';
  const chinese = '绝代的鬼才的极好的我这个大・天・才！Get on!';
  try {
    await writeFile(path.join(dir, 'song1.lrc'), `[00:45.482]${japanese}\n[00:45.482]${chinese}\n`, 'utf8');
    await makeIndexer(dir, dbPath).index();

    withDb(dbPath, (db) => {
      const japaneseId = lyricIdByText(db, japanese);
      const chineseId = lyricIdByText(db, chinese);
      assert.ok(tokenCount(db, japaneseId) > 0, '日文正文必须保留 token');
      assert.equal(tokenCount(db, chineseId), 0, '中文译文含 の/この 也不得获得 token');
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
