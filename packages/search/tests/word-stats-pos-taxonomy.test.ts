/**
 * 播放队列/当前歌曲的词性筛选必须沿用 core 的 `posMatchesWordStatsFilter`：
 * IPADIC 的 `名詞-形容動詞語幹` 与 UniDic / SudachiDict 的 `形状詞-*` 都要进入
 * 实词口径。search 只读 `word_stats_by_song`，不再自拼 LIKE 条件。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SqliteSearchService } from '../src/index.js';
import { createWordStatsDb, insertBySong, insertMeta } from './word-stats-fixtures.js';

test('播放队列：IPADIC 与 UniDic 的 な-形容词都进入实词口径', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-pos-taxonomy-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    const db = createWordStatsDb(dbPath);
    try {
      insertMeta(db);
      insertBySong(db, [
        { songId: 'song-ipadic', baseForm: '綺麗', pos: '名詞-形容動詞語幹', reading: 'きれい', tokenCount: 1 },
        { songId: 'song-ipadic', baseForm: '静か', pos: '名詞-形容動詞語幹', reading: 'しずか', tokenCount: 1 },
        { songId: 'song-ipadic', baseForm: '歌', pos: '名詞-一般', reading: 'うた', tokenCount: 1 },
        { songId: 'song-ipadic', baseForm: '走る', pos: '動詞-自立', reading: 'はしる', tokenCount: 1 },
        { songId: 'song-unidic', baseForm: '大切', pos: '形状詞-一般', reading: 'たいせつ', tokenCount: 1 },
        {
          songId: 'song-unidic',
          baseForm: '瞬間',
          pos: '名詞-普通名詞-副詞可能',
          reading: 'しゅんかん',
          tokenCount: 1
        }
      ]);
    } finally {
      db.close();
    }

    const service = new SqliteSearchService({ dbPath });
    const content = await service.wordStats({ songIds: ['song-ipadic', 'song-unidic'] });
    assert.deepEqual(
      content.entries.map((entry) => entry.word).sort(),
      ['大切', '歌', '瞬間', '綺麗', '走る', '静か'].sort()
    );
    assert.equal(content.totalWords, 6);
    assert.equal(content.totalCount, 6);

    const noun = await service.wordStats({
      songIds: ['song-ipadic', 'song-unidic'],
      posFilter: 'noun'
    });
    assert.deepEqual(noun.entries.map((entry) => entry.word).sort(), ['歌', '瞬間', '綺麗', '静か'].sort());
    assert.ok(!noun.entries.some((entry) => entry.word === '大切'), '形状詞 不属于 noun 口径');

    const verb = await service.wordStats({
      songIds: ['song-ipadic', 'song-unidic'],
      posFilter: 'verb'
    });
    assert.deepEqual(
      verb.entries.map((entry) => entry.word),
      ['走る']
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
