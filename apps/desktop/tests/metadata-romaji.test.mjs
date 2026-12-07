/**
 * 歌词元信息面板的逐行数据（ADR-0033）。
 *
 * 罗马音必须按 `lyric_tokens` 的 token 边界整词合并，与左侧分词面板同源；
 * 不得复用 `/api/song-lines` 的逐假名单位罗马音。词元与罗马音出自同一次整首读取。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { readPerTokenDataByTime } from '../src/main/services/metadataRomaji.ts';

async function makeDb() {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-metadata-romaji-'));
  const db = new Database(path.join(dir, 'fixture.sqlite'));
  db.exec(`
    CREATE TABLE song_lyrics (
      id INTEGER PRIMARY KEY,
      song_id TEXT NOT NULL,
      timestamp REAL NOT NULL,
      original_text TEXT NOT NULL,
      end_sec REAL
    );
    CREATE TABLE lyric_tokens (
      lyric_id INTEGER NOT NULL,
      token_index INTEGER NOT NULL,
      surface TEXT NOT NULL,
      reading TEXT,
      base_form TEXT NOT NULL,
      pos TEXT,
      lang TEXT NOT NULL DEFAULT 'ja'
    );
  `);
  return { dir, db };
}

function insertLine(db, songId, id, time, text) {
  db.prepare('INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (?, ?, ?, ?)').run(
    id,
    songId,
    time,
    text
  );
}

function insertToken(
  db,
  lyricId,
  index,
  surface,
  reading,
  pos = '名詞-普通名詞-一般',
  baseForm = surface,
  lang = 'ja'
) {
  db.prepare(
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(lyricId, index, surface, reading, baseForm, pos, lang);
}

/** 「本当のことが わからなくなって」：8 个词元，其中 3 个的词典形与词形不同。 */
function insertSampleLine(db) {
  insertLine(db, 'song/a', 1, 10, '本当のことが わからなくなって');
  insertToken(db, 1, 0, '本当', 'ほんとう');
  insertToken(db, 1, 1, 'の', 'の', '助詞-格助詞');
  insertToken(db, 1, 2, 'こと', 'こと');
  insertToken(db, 1, 3, 'が', 'が', '助詞-格助詞');
  insertToken(db, 1, 4, 'わから', 'わから', '動詞-一般', 'わかる');
  insertToken(db, 1, 5, 'なく', 'なく', '助動詞', 'ない');
  insertToken(db, 1, 6, 'なっ', 'なっ', '動詞-一般', 'なる');
  insertToken(db, 1, 7, 'て', 'て', '助詞-接続助詞');
}

test('元信息罗马音按词合并，与左侧分词面板同源', async () => {
  const { dir, db } = await makeDb();
  try {
    insertSampleLine(db);

    const data = readPerTokenDataByTime(db, 'song/a');
    const line = data['10.000'];
    assert.equal(line.romajiText, 'hontou no koto ga wakara naku na te');
    assert.notEqual(line.romajiText, 'ho n to u no ko to ga wa ka ra na ku na t te');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('同一行返回同源词元：surface/base/reading/pos/romaji', async () => {
  const { dir, db } = await makeDb();
  try {
    insertSampleLine(db);

    const tokens = readPerTokenDataByTime(db, 'song/a')['10.000'].tokens;
    assert.equal(tokens.length, 8);
    assert.equal(tokens[0].surface, '本当');
    assert.equal(tokens[0].base, '本当');
    assert.equal(tokens[0].reading, 'ほんとう');
    assert.equal(tokens[0].pos, '名詞-普通名詞-一般');
    assert.equal(tokens[0].romaji, 'hontou');
    // 词典形与词形不同的词元取 base_form，不回落 surface
    assert.equal(tokens[4].surface, 'わから');
    assert.equal(tokens[4].base, 'わかる');
    assert.equal(tokens[4].pos, '動詞-一般');
    assert.equal(tokens[4].romaji, 'wakara');
    // 词形学习面带出引擎语种；日语 token 仍保留 lang='ja'
    assert.equal(tokens[0].lang, 'ja');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('没有读音的词元不带单词罗马音，句级串退到词形', async () => {
  const { dir, db } = await makeDb();
  try {
    insertLine(db, 'song/a', 4, 40, 'Yeah そう');
    insertToken(db, 4, 0, 'Yeah', null, '感動詞-一般');
    insertToken(db, 4, 1, 'そう', 'そう', '副詞');

    const line = readPerTokenDataByTime(db, 'song/a')['40.000'];
    const [latin, japanese] = line.tokens;
    assert.equal(latin.reading, undefined);
    assert.equal(latin.romaji, undefined);
    assert.equal(japanese.romaji, 'sou');
    assert.equal(line.romajiText, 'Yeah sou');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('无 reading 的纯假名未知词（如特殊片假名）仍生成单词罗马音', async () => {
  const { dir, db } = await makeDb();
  try {
    insertLine(db, 'song/a', 8, 80, 'Yeah ライライラヴィンギュ');
    insertToken(db, 8, 0, 'Yeah', null, '感動詞-一般');
    insertToken(db, 8, 1, 'ライライラヴィンギュ', null, '名詞-一般');

    const line = readPerTokenDataByTime(db, 'song/a')['80.000'];
    const [latin, katakana] = line.tokens;
    assert.equal(latin.romaji, undefined);
    assert.equal(katakana.reading, undefined);
    assert.equal(katakana.romaji, 'rairairavyingyu');
    assert.equal(line.romajiText, 'Yeah rairairavyingyu');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('没有 token 的行不产生条目，不退回逐假名口径', async () => {
  const { dir, db } = await makeDb();
  try {
    insertLine(db, 'song/a', 2, 20, '歌を歌う');
    const data = readPerTokenDataByTime(db, 'song/a');
    assert.deepEqual(data, {});
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('unknown 残渣 token 不参与，避免拼出子串垃圾', async () => {
  const { dir, db } = await makeDb();
  try {
    insertLine(db, 'song/a', 3, 30, '君を想う');
    insertToken(db, 3, 0, '君', 'きみ');
    insertToken(db, 3, 1, 'を', 'を', '助詞-格助詞');
    insertToken(db, 3, 2, '想う', 'おもう');
    insertToken(db, 3, 3, '想', 'そう', 'unknown');

    const line = readPerTokenDataByTime(db, 'song/a')['30.000'];
    assert.equal(line.romajiText, 'kimi wo omou');
    assert.deepEqual(
      line.tokens.map((token) => token.surface),
      ['君', 'を', '想う']
    );
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('中韩 token 进入完整学习面：中文保留拼音不生成罗马音，韩语生成修订版罗马字（ADR-0082）', async () => {
  const { dir, db } = await makeDb();
  try {
    insertLine(db, 'song/zh', 5, 50, '你好世界');
    insertToken(db, 5, 0, '你', 'nǐ', 'r', '你', 'zh');
    insertToken(db, 5, 1, '好', 'hǎo', 'a', '好', 'zh');

    const zhLine = readPerTokenDataByTime(db, 'song/zh')['50.000'];
    assert.equal(zhLine.romajiText, undefined, '中文不得把拼音再复制为罗马音');
    assert.deepEqual(
      zhLine.tokens.map((t) => [t.surface, t.reading, t.romaji, t.lang]),
      [
        ['你', 'nǐ', undefined, 'zh'],
        ['好', 'hǎo', undefined, 'zh']
      ]
    );

    insertLine(db, 'song/ko', 6, 60, '사랑해');
    insertToken(db, 6, 0, '사랑해', null, 'VV', '사랑하다', 'ko');
    const koLine = readPerTokenDataByTime(db, 'song/ko')['60.000'];
    assert.equal(koLine.romajiText, 'saranghae');
    assert.deepEqual(
      koLine.tokens.map((t) => [t.surface, t.base, t.reading, t.romaji, t.lang]),
      [['사랑해', '사랑하다', undefined, 'saranghae', 'ko']]
    );
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('英语 token 进入词形学习面，但不生成日语罗马音（ADR-0064）', async () => {
  const { dir, db } = await makeDb();
  try {
    insertLine(db, 'song/en', 6, 60, 'It sounds like angels');
    insertToken(db, 6, 0, 'It', null, 'PRON', 'it', 'en');
    insertToken(db, 6, 1, 'sounds', null, 'VERB', 'sound', 'en');
    insertToken(db, 6, 2, 'angels', null, 'NOUN', 'angel', 'en');

    const line = readPerTokenDataByTime(db, 'song/en')['60.000'];
    assert.equal(line.romajiText, undefined, '英语行不得生成日语罗马音');
    assert.deepEqual(
      line.tokens.map((token) => [token.surface, token.lang]),
      [
        ['It', 'en'],
        ['sounds', 'en'],
        ['angels', 'en']
      ]
    );
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('混合行返回 ja / en token，句级罗马音只取 ja token', async () => {
  const { dir, db } = await makeDb();
  try {
    insertLine(db, 'song/mixed', 7, 70, 'ありがとう thank you');
    insertToken(db, 7, 0, 'ありがとう', 'ありがとう', '感動詞', 'ありがとう', 'ja');
    insertToken(db, 7, 1, 'thank', null, 'VERB', 'thank', 'en');
    insertToken(db, 7, 2, 'you', null, 'PRON', 'you', 'en');

    const line = readPerTokenDataByTime(db, 'song/mixed')['70.000'];
    assert.deepEqual(
      line.tokens.map((token) => [token.surface, token.lang, token.reading, token.romaji]),
      [
        ['ありがとう', 'ja', 'ありがとう', 'arigatou'],
        ['thank', 'en', undefined, undefined],
        ['you', 'en', undefined, undefined]
      ]
    );
    assert.equal(line.romajiText, 'arigatou', 'en token 不得污染日语句级罗马音');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
