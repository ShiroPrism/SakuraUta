/**
 * 中文与韩语学习/搜索能力测试（ADR-0082）：
 * 1. 韩语双向原型召回（만나다 ↔ 만났습니다 / 만난，사랑하다 ↔ 사랑했어요）
 * 2. 中韩虚词召回隔离（的 / 습니다 不走 isRecallContentPos）
 * 3. 中韩 wordStats 查询：zh 保留拼音与 A-Z 首字；ko 清空 reading 并按 14 辅音聚合
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { isRecallContentPos } from '@okashi/core';
import { buildSearchCandidates, LinderaAnalyzer, resolveDictDir, SEARCH_CANDIDATE_PRESETS } from '@okashi/nlp';
import { SqliteSearchService } from '../src/index.js';
import { createWordStatsDb, insertBySong, insertLibrary, insertMeta, insertTotals } from './word-stats-fixtures.js';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, '..', '..', '..');
const dictDir = resolveDictDir(repoRoot);
const hasKoDic = existsSync(path.join(dictDir, 'lindera-ko-dic'));
const hasJieba = existsSync(path.join(dictDir, 'lindera-jieba'));

test('韩语词形与实词词性召回过滤', () => {
  assert.equal(isRecallContentPos('v'), true);
  assert.equal(isRecallContentPos('uj'), false);
  assert.equal(isRecallContentPos('VV'), true);
  assert.equal(isRecallContentPos('NNG'), true);
  assert.equal(isRecallContentPos('EF'), false);
  assert.equal(isRecallContentPos('JKS'), false);
});

test('韩语双向词汇召回：만나다 ↔ 만났습니다 / 만난，사랑하다 ↔ 사랑했어요', { skip: !hasKoDic }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-ko-recall-'));
  const dbPath = path.join(dir, 'search.sqlite');
  try {
    const analyzer = new LinderaAnalyzer({ dictDir });
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE song_lyrics (
        id INTEGER PRIMARY KEY,
        song_id TEXT NOT NULL,
        timestamp REAL NOT NULL,
        original_text TEXT NOT NULL,
        media_kind TEXT NOT NULL DEFAULT 'audio'
      );
      CREATE TABLE lyric_tokens (
        lyric_id INTEGER NOT NULL,
        token_index INTEGER NOT NULL,
        surface TEXT NOT NULL,
        reading TEXT,
        base_form TEXT NOT NULL,
        pos TEXT,
        lang TEXT NOT NULL DEFAULT 'ja',
        PRIMARY KEY (lyric_id, token_index)
      );
    `);

    const insertLyric = db.prepare(
      'INSERT INTO song_lyrics (id, song_id, timestamp, original_text, media_kind) VALUES (?, ?, ?, ?, ?)'
    );
    const insertToken = db.prepare(
      'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );

    const lines: Array<[number, string, string]> = [
      [1, 'song-mannat', '만났습니다'],
      [2, 'song-mannan', '널 만난 순간'],
      [3, 'song-sarang', '사랑했어요']
    ];
    for (const [id, songId, text] of lines) {
      insertLyric.run(id, songId, 1, text, 'audio');
      const tokens = await analyzer.analyze(text);
      tokens.forEach((token, idx) => {
        insertToken.run(
          id,
          idx,
          token.surface,
          token.reading ?? null,
          token.base,
          token.pos ?? null,
          token.lang ?? 'ko'
        );
      });
    }
    db.close();

    const service = new SqliteSearchService({ dbPath });

    const meetQuery = await buildSearchCandidates('만나다', analyzer);
    const meetHits = await service.searchAny(meetQuery.candidates, {
      primaryTerm: meetQuery.primaryTerm,
      primaryBaseForms: meetQuery.primaryBaseForms,
      primaryReadings: meetQuery.primaryReadings
    });
    assert.deepEqual(meetHits.map((hit) => hit.songId).sort(), ['song-mannan', 'song-mannat']);

    const inflectedQuery = await buildSearchCandidates('만났습니다', analyzer);
    const inflectedHits = await service.searchAny(inflectedQuery.candidates, {
      primaryTerm: inflectedQuery.primaryTerm,
      primaryBaseForms: inflectedQuery.primaryBaseForms,
      primaryReadings: inflectedQuery.primaryReadings
    });
    assert.deepEqual(inflectedHits.map((hit) => hit.songId).sort(), ['song-mannan', 'song-mannat']);

    const loveQuery = await buildSearchCandidates('사랑하다', analyzer);
    const loveHits = await service.searchAny(loveQuery.candidates, {
      primaryTerm: loveQuery.primaryTerm,
      primaryBaseForms: loveQuery.primaryBaseForms,
      primaryReadings: loveQuery.primaryReadings
    });
    assert.deepEqual(
      loveHits.map((hit) => hit.songId),
      ['song-sarang']
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('中文分词召回与分词词表', { skip: !hasJieba }, async () => {
  const analyzer = new LinderaAnalyzer({ dictDir, chineseDictKind: 'jieba' });
  const result = await buildSearchCandidates(
    '快乐的街',
    { analyze: (text) => analyzer.analyze(text) },
    SEARCH_CANDIDATE_PRESETS.desktop
  );
  assert.ok(result.candidates.includes('快乐'));
  assert.ok(result.candidates.includes('街'));
  assert.ok(!result.candidates.includes('的'), '助词 的 不应污染召回候选');

  if (hasKoDic) {
    const koResult = await buildSearchCandidates(
      '만났습니다',
      { analyze: (text) => analyzer.analyze(text) },
      SEARCH_CANDIDATE_PRESETS.desktop
    );
    assert.ok(koResult.candidates.includes('만나다'));
    assert.ok(!koResult.candidates.includes('습니다'), '终结词尾 습니다 不应污染召回候选');
  }
});

test('wordStats：支持 zh 与 ko 查询并隔离四语数据', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-word-stats-zhko-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    const db = createWordStatsDb(dbPath);
    try {
      insertMeta(db);
      insertLibrary(db, [
        {
          lang: 'zh',
          posFilter: 'content',
          baseForm: '快乐',
          pos: 'a',
          reading: 'kuài lè',
          initial: 'K',
          songCount: 2,
          tokenCount: 3
        },
        {
          lang: 'ko',
          posFilter: 'content',
          baseForm: '사랑하다',
          pos: 'VV',
          reading: '',
          initial: 'ㅅ',
          songCount: 1,
          tokenCount: 2
        }
      ]);
      insertTotals(db, [
        { lang: 'zh', posFilter: 'content', initial: '', totalSongs: 2, totalCount: 3, totalWords: 1 },
        { lang: 'zh', posFilter: 'content', initial: 'K', totalSongs: 2, totalCount: 3, totalWords: 1 },
        { lang: 'ko', posFilter: 'content', initial: '', totalSongs: 1, totalCount: 2, totalWords: 1 },
        { lang: 'ko', posFilter: 'content', initial: 'ㅅ', totalSongs: 1, totalCount: 2, totalWords: 1 }
      ]);
      insertBySong(db, [
        { songId: 'song-zh', lang: 'zh', baseForm: '快乐', pos: 'a', reading: 'kuài lè', tokenCount: 2 },
        { songId: 'song-ko', lang: 'ko', baseForm: '사랑하다', pos: 'VV', reading: '사랑하다', tokenCount: 2 }
      ]);
    } finally {
      db.close();
    }

    const service = new SqliteSearchService({ dbPath });
    const zhStats = await service.wordStats({ lang: 'zh', initial: 'K' });
    assert.deepEqual(zhStats.entries, [
      { lang: 'zh', word: '快乐', reading: 'kuài lè', pos: 'a', songCount: 2, tokenCount: 3 }
    ]);

    const koStats = await service.wordStats({ lang: 'ko', initial: 'ㅅ' });
    assert.deepEqual(koStats.entries, [
      { lang: 'ko', word: '사랑하다', reading: '', pos: 'VV', songCount: 1, tokenCount: 2 }
    ]);

    const koBySong = await service.wordStats({ lang: 'ko', songIds: ['song-ko'] });
    assert.deepEqual(koBySong.entries, [
      { lang: 'ko', word: '사랑하다', reading: '', pos: 'VV', songCount: 1, tokenCount: 2 }
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
