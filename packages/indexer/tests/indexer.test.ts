import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsPromises from 'node:fs/promises';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { SqliteIndexer, scanSongFiles } from '../src/index.js';
import { StubNlpAnalyzer, type NlpAnalyzer, type LanguageCode, type Token } from '@okashi/nlp';

const LRC_TWO_LINES = `[00:01.00]最初の行
[00:02.50]二番目の行
`;

const LRC_THREE_LINES = `[00:01.00]最初の行
[00:02.50]二番目の行
[00:04.00]三番目の行
`;

async function makeLibrary(): Promise<{ dir: string; dbPath: string; textPath: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-indexer-test-'));
  await writeFile(path.join(dir, 'song1.mp3'), Buffer.from('dummy-audio-bytes'));
  const textPath = path.join(dir, 'song1.lrc');
  await writeFile(textPath, LRC_TWO_LINES, 'utf8');
  // 无配对音频的歌词文件：扫描层应忽略（当前语义，见 audit F 清单「无音频不入库」）。
  await writeFile(path.join(dir, 'orphan.lrc'), '[00:01.00]孤立\n', 'utf8');
  return { dir, dbPath: path.join(dir, 'test.sqlite'), textPath };
}

function makeIndexer(dir: string, dbPath: string): SqliteIndexer {
  return new SqliteIndexer({
    dbPath,
    audioDirs: [dir],
    analyzer: new StubNlpAnalyzer()
  });
}

function readDuration(dbPath: string, songId: string): number | undefined {
  const db = new Database(dbPath);
  try {
    const row = db.prepare('SELECT duration_sec FROM song_state WHERE song_id = ?').get(songId) as
      { duration_sec: number | null } | undefined;
    return row ? Number(row.duration_sec ?? 0) : undefined;
  } finally {
    db.close();
  }
}

function countRows(dbPath: string, table: string): number {
  const db = new Database(dbPath);
  try {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
    return Number(row.n);
  } finally {
    db.close();
  }
}

function readFirstSeenAt(dbPath: string, songId: string): number | undefined {
  const db = new Database(dbPath);
  try {
    const row = db.prepare('SELECT first_seen_at FROM song_state WHERE song_id = ?').get(songId) as
      { first_seen_at: number | null } | undefined;
    return row ? Number(row.first_seen_at ?? 0) : undefined;
  } finally {
    db.close();
  }
}

test('scanSongFiles 只收录音频+LRC 配对', async () => {
  const { dir } = await makeLibrary();
  try {
    const songs = await scanSongFiles({ audioDirs: [dir], lyricsDirs: [dir] });
    assert.equal(songs.length, 1);
    assert.ok(songs[0].songId.includes('song1'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('index 建库：行级与 token 级数据入库，duration 初始为 0', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    const summary = await makeIndexer(dir, dbPath).index();
    assert.equal(summary.scannedSongs, 1);
    assert.equal(summary.indexedSongs, 1);
    assert.equal(countRows(dbPath, 'song_lyrics'), 2);
    assert.ok(countRows(dbPath, 'lyric_tokens') >= 2);
    const songId = (await scanSongFiles({ audioDirs: [dir], lyricsDirs: [dir] }))[0].songId;
    assert.equal(readDuration(dbPath, songId), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('rebuild 保留已有歌曲时长（ADR-0011 Phase 1 回归）', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    const songId = (await scanSongFiles({ audioDirs: [dir], lyricsDirs: [dir] }))[0].songId;

    // 模拟 backfill / PUT /api/song-duration 写入的时长缓存（ADR-0004）。
    const db = new Database(dbPath);
    db.prepare('UPDATE song_state SET duration_sec = ? WHERE song_id = ?').run(213.5, songId);
    db.close();

    await indexer.rebuild();

    assert.equal(readDuration(dbPath, songId), 213.5, 'rebuild 不得清零歌曲时长');
    assert.equal(countRows(dbPath, 'song_lyrics'), 2, '歌词行应完整重建');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('「默认排序」键 first_seen_at：首次入库写入、重新 upsert 不改写、rebuild 保留（0.43.0）', async () => {
  const { dir, dbPath, textPath } = await makeLibrary();
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    const songId = (await scanSongFiles({ audioDirs: [dir], lyricsDirs: [dir] }))[0].songId;

    const first = readFirstSeenAt(dbPath, songId);
    assert.ok(first !== undefined && first > 0, '首次入库应写入 >0 的时间戳');

    // 停在过去：若后续 upsert / rebuild 改写了它，断言会立刻抓到（而不是靠"恰好没变"）。
    const db = new Database(dbPath);
    db.prepare('UPDATE song_state SET first_seen_at = ? WHERE song_id = ?').run(111, songId);
    db.close();

    // 改歌词（长度与内容都变）强制走一次「变更 → ON CONFLICT upsert」分支。
    await writeFile(textPath, LRC_THREE_LINES, 'utf8');
    await indexer.index();
    assert.equal(readFirstSeenAt(dbPath, songId), 111, '变更后重新 upsert 不得改写首次入库时间');

    await indexer.rebuild();
    assert.equal(readFirstSeenAt(dbPath, songId), 111, 'rebuild 不得重置首次入库时间');
    assert.equal(countRows(dbPath, 'song_lyrics'), 3, 'rebuild 应完整重建歌词行');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('index 增量：仅 LRC 变更时保留时长；歌词内容更新生效', async () => {
  const { dir, dbPath, textPath } = await makeLibrary();
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    const songId = (await scanSongFiles({ audioDirs: [dir], lyricsDirs: [dir] }))[0].songId;

    const db = new Database(dbPath);
    db.prepare('UPDATE song_state SET duration_sec = ? WHERE song_id = ?').run(180, songId);
    db.close();

    await writeFile(textPath, LRC_THREE_LINES, 'utf8');
    const summary = await indexer.index();

    assert.equal(summary.indexedSongs, 1, 'LRC mtime 变化应触发重索引');
    assert.equal(readDuration(dbPath, songId), 180, '音频未变时不得清零时长');
    assert.equal(countRows(dbPath, 'song_lyrics'), 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('index 增量：删除文件后记录随之移除', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    assert.equal(countRows(dbPath, 'song_state'), 1);

    await rm(path.join(dir, 'song1.mp3'));
    await rm(path.join(dir, 'song1.lrc'));
    const summary = await indexer.index();

    assert.equal(summary.removedSongs, 1);
    assert.equal(countRows(dbPath, 'song_state'), 0);
    assert.equal(countRows(dbPath, 'song_lyrics'), 0);
    assert.equal(countRows(dbPath, 'lyric_tokens'), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('index 增量：audio size 变化（mtime 不变）触发重索引（ADR-0016）', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();

    // 改写音频内容（size 变化）但用 utimes 钉回原 mtime，
    // 模拟 FAT32 秒级 mtime 粒度下漏检的场景。
    const mediaPath = path.join(dir, 'song1.mp3');
    const before = await fsPromises.stat(mediaPath);
    await writeFile(mediaPath, Buffer.alloc(64, 1));
    await fsPromises.utimes(mediaPath, before.atime, before.mtime);

    const summary = await indexer.index();
    assert.equal(summary.indexedSongs, 1, 'size 变化应触发重索引');
    assert.equal(summary.skippedSongs, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('index 目录不可用时不删除已有记录（ADR-0016 宁漏勿误）', async () => {
  const { dir } = await makeLibrary();
  // DB 放在库目录之外，模拟 U 盘（库目录）掉线而本地索引仍在。
  const dbDir = await mkdtemp(path.join(tmpdir(), 'okashi-indexer-db-'));
  const dbPath = path.join(dbDir, 'test.sqlite');
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    assert.equal(countRows(dbPath, 'song_state'), 1);

    // 模拟 U 盘掉线：整个库目录消失。
    await rm(dir, { recursive: true, force: true });
    const summary = await indexer.index();

    assert.equal(summary.removedSongs, 0, '不可用根下的歌曲不得判删除');
    assert.equal(summary.unavailableDirs?.length, 1, 'summary 应透出不可用根');
    assert.equal(countRows(dbPath, 'song_state'), 1);
    assert.equal(countRows(dbPath, 'song_lyrics'), 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(dbDir, { recursive: true, force: true });
  }
});

test('rebuild 目录不可用时保留已有记录与时长（ADR-0016）', async () => {
  const { dir } = await makeLibrary();
  const dbDir = await mkdtemp(path.join(tmpdir(), 'okashi-indexer-db-'));
  const dbPath = path.join(dbDir, 'test.sqlite');
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    const songId = (await scanSongFiles({ audioDirs: [dir], lyricsDirs: [dir] }))[0].songId;

    const db = new Database(dbPath);
    db.prepare('UPDATE song_state SET duration_sec = ? WHERE song_id = ?').run(213.5, songId);
    db.close();

    await rm(dir, { recursive: true, force: true });
    await indexer.rebuild();

    assert.equal(countRows(dbPath, 'song_state'), 1, 'rebuild 不得清空不可用根下的记录');
    assert.equal(countRows(dbPath, 'song_lyrics'), 2);
    assert.equal(readDuration(dbPath, songId), 213.5, '时长缓存应保留');
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(dbDir, { recursive: true, force: true });
  }
});

test('index stat 失败时跳过该歌曲且不删除其记录（ADR-0016）', async (t) => {
  const { dir, dbPath } = await makeLibrary();
  try {
    await writeFile(path.join(dir, 'song2.mp3'), Buffer.from('dummy-audio-bytes'));
    await writeFile(path.join(dir, 'song2.lrc'), LRC_TWO_LINES, 'utf8');

    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    assert.equal(countRows(dbPath, 'song_state'), 2);

    // 第二轮：song2 的文件 stat 失败（模拟 I/O 错误）。
    const originalStat = fsPromises.stat.bind(fsPromises);
    t.mock.method(fsPromises, 'stat', async (...args: Parameters<typeof fsPromises.stat>) => {
      const target = String(args[0]);
      if (target.includes('song2.')) {
        throw new Error('EIO: i/o error');
      }
      return originalStat(...args);
    });

    const summary = await indexer.index();

    assert.equal(summary.scannedSongs, 1, 'stat 失败的歌曲不应计入 scanned');
    assert.equal(summary.indexedSongs, 0);
    assert.equal(summary.removedSongs, 0, 'stat 失败不得触发删除');
    assert.equal(summary.unavailableDirs?.length, 1);
    assert.equal(countRows(dbPath, 'song_state'), 2, '两首歌的记录都应保留');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('index 大量文件：首轮全量入库，二轮未变化全跳过（ADR-0016）', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-indexer-bulk-'));
  const dbPath = path.join(dir, 'bulk.sqlite');
  try {
    const songCount = 200;
    for (let i = 0; i < songCount; i += 1) {
      await writeFile(path.join(dir, `song${i}.mp3`), Buffer.from('dummy-audio-bytes'));
      await writeFile(path.join(dir, `song${i}.lrc`), LRC_TWO_LINES, 'utf8');
    }

    const indexer = makeIndexer(dir, dbPath);
    const first = await indexer.index();
    assert.equal(first.indexedSongs, songCount);

    const second = await indexer.index();
    assert.equal(second.indexedSongs, 0, '未变化文件不应重处理');
    assert.equal(second.skippedSongs, songCount);
    assert.equal(second.removedSongs, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('index 阶段二熔断：LRC 读取连续失败后剩余歌曲快速失败（ADR-0016）', async (t) => {
  const { dir, dbPath } = await makeLibrary();
  try {
    // 共 4 首歌：song1 + song2/3/4。
    for (let i = 2; i <= 4; i += 1) {
      await writeFile(path.join(dir, `song${i}.mp3`), Buffer.from('dummy-audio-bytes'));
      await writeFile(path.join(dir, `song${i}.lrc`), LRC_TWO_LINES, 'utf8');
    }

    // 首轮即让 readFile 全部失败（模拟扫描后、入库前 U 盘掉线）。
    const readFileMock = t.mock.method(fsPromises, 'readFile', async () => {
      throw new Error('EIO: i/o error');
    });

    const indexer = makeIndexer(dir, dbPath);
    const summary = await indexer.index();

    // processConcurrency 默认 1（串行）→ 顺序确定：
    // song1 ✗(1) → song2 ✗(2) → song3 ✗(3) 熔断 → song4 快速失败（不发起 readFile）。
    assert.equal(readFileMock.mock.callCount(), 3, '跳闸后不应再对死盘发起 readFile');
    assert.equal(summary.failedSongs, 4);
    assert.equal(summary.indexedSongs, 0);
    assert.equal(summary.removedSongs, 0);
    assert.equal(countRows(dbPath, 'song_state'), 0, '全部失败时不应有入库记录');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('schema 黄金主：五表列清单是稳定契约', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    await makeIndexer(dir, dbPath).index();
    const db = new Database(dbPath);
    try {
      const columnsOf = (table: string): string[] =>
        (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((row) => row.name);

      assert.deepEqual(columnsOf('song_state'), [
        'song_id',
        'text_path',
        'media_path',
        'text_mtime_ms',
        'media_mtime_ms',
        'file_size_bytes',
        'modified_at_ms',
        'duration_sec',
        'updated_at',
        'first_seen_at',
        'media_kind',
        'source_id',
        'text_source_id',
        'remote_text_path',
        'media_etag',
        'media_last_modified',
        'text_etag',
        'text_last_modified',
        'text_content_hash',
        'meta_title',
        'meta_artist',
        'meta_album',
        'meta_has_cover'
      ]);
      assert.deepEqual(columnsOf('song_lyrics'), [
        'id',
        'song_id',
        'timestamp',
        'original_text',
        'media_kind',
        'end_sec'
      ]);
      assert.deepEqual(columnsOf('lyric_tokens'), [
        'lyric_id',
        'token_index',
        'surface',
        'reading',
        'base_form',
        'pos',
        'lang'
      ]);
      assert.deepEqual(columnsOf('line_token_cache'), ['text_key', 'tokens_json', 'updated_at']);
      assert.deepEqual(columnsOf('song_subtitles'), [
        'song_id',
        'subtitle_path',
        'format',
        'lang_suffix',
        'is_primary',
        'mtime_ms',
        'size_bytes'
      ]);
    } finally {
      db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('schema 迁移幂等：重复 ensureSchema（多次 index）不重复加列', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    await indexer.index();
    await indexer.rebuild();

    const db = new Database(dbPath);
    try {
      const columns = (db.prepare('PRAGMA table_info(song_lyrics)').all() as Array<{ name: string }>).map(
        (row) => row.name
      );
      assert.equal(columns.filter((name) => name === 'media_kind').length, 1);
      // end_sec 同理：重复 index/rebuild 不得把列加两遍（ADR-0032）
      assert.equal(columns.filter((name) => name === 'end_sec').length, 1);
      const songStateColumns = (db.prepare('PRAGMA table_info(song_state)').all() as Array<{ name: string }>).map(
        (row) => row.name
      );
      assert.equal(songStateColumns.filter((name) => name === 'media_kind').length, 1);
      // first_seen_at 同理：多次 index/rebuild 不得把列加两遍（0.43.0）
      assert.equal(songStateColumns.filter((name) => name === 'first_seen_at').length, 1);
      // 既有行靠 DEFAULT 归位为 audio（旧库平滑升级）
      assert.equal(
        Number(
          (db.prepare("SELECT COUNT(*) AS n FROM song_lyrics WHERE media_kind = 'audio'").get() as { n: number }).n
        ),
        2
      );
    } finally {
      db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** 确定性分析器：每字符一个 token，base 加后缀便于区分阶段一兜底 token。 */
class FixedCharAnalyzer implements NlpAnalyzer {
  async analyze(text: string): Promise<Token[]> {
    return [...text.trim()].map((char) => ({
      surface: char,
      base: `${char}!`,
      pos: '名詞',
      lang: 'ja' as const
    }));
  }
}

test('enrichTokens：替换兜底 token、共享行文本的多首歌同步替换、缓存幂等', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    // song2 与 song1 共享同一行文本「最初の行」：同一 original_text 对应多个 lyric_id。
    await writeFile(path.join(dir, 'song2.mp3'), Buffer.from('dummy-audio-bytes'));
    await writeFile(path.join(dir, 'song2.lrc'), '[00:09.00]最初の行\n', 'utf8');

    // 阶段一：Stub 分析器 → 兜底 token（pos=unknown，整 chunk 单 token）。
    await makeIndexer(dir, dbPath).index();

    // 阶段二：真实分析器富化（0.17.2：original_text → lyric ids 内存映射路径）。
    // availableLanguages 显式全开：本用例验的是富化机制本身，不依赖本机词典目录
    // （缺省时 enrich 会现场探测词典，CI 无词典便整行跳过 —— 见 enrich-language-availability）。
    const enricher = new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new FixedCharAnalyzer(),
      availableLanguages: new Set<LanguageCode>(['ja', 'ko', 'zh', 'en'])
    });
    const result = await enricher.enrichTokens();
    // 唯一行文本：最初の行 / 二番目の行 → 2 个 miss key。
    assert.equal(result.total, 2);
    assert.equal(result.enriched, 2);
    assert.equal(result.failed, 0);

    const db = new Database(dbPath);
    try {
      // 兜底 token 全部被替换：无 pos='unknown' 残留。
      const unknown = db.prepare("SELECT COUNT(*) AS n FROM lyric_tokens WHERE pos = 'unknown'").get() as {
        n: number;
      };
      assert.equal(unknown.n, 0, '兜底 token 应被富化替换');

      // 共享行文本的两首歌（两个 lyric_id）都持有分析器 token。
      const sharedRows = db
        .prepare(
          `SELECT lt.lyric_id, COUNT(*) AS n
           FROM lyric_tokens lt
           JOIN song_lyrics sl ON sl.id = lt.lyric_id
           WHERE sl.original_text = '最初の行'
           GROUP BY lt.lyric_id`
        )
        .all() as Array<{ lyric_id: number; n: number }>;
      assert.equal(sharedRows.length, 2, '共享行文本的两个 lyric 行都应有 token');
      // 最初の行 = 4 字符 → 每行 4 个 token。
      assert.ok(sharedRows.every((row) => row.n === 4));

      const sample = db
        .prepare(
          `SELECT lt.base_form FROM lyric_tokens lt
           JOIN song_lyrics sl ON sl.id = lt.lyric_id
           WHERE sl.original_text = '最初の行' ORDER BY lt.lyric_id, lt.token_index LIMIT 1`
        )
        .get() as { base_form: string };
      assert.equal(sample.base_form, '最!', 'token 应来自 FixedCharAnalyzer 而非兜底');

      // 幂等：缓存全命中 → 0 miss。
      const rerun = await enricher.enrichTokens();
      assert.equal(rerun.total, 0);
      assert.equal(rerun.enriched, 0);
    } finally {
      db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** 模拟 Lindera 的符号输出：ASCII/全角符号拿到 unk.def 兜底词性 名詞-サ変接続。 */
class SymbolEmittingAnalyzer implements NlpAnalyzer {
  async analyze(text: string): Promise<Token[]> {
    const tokens: Token[] = [];
    if (text.includes('はい')) {
      tokens.push({ surface: 'はい', base: 'はい', pos: '名詞-一般', reading: 'はい', lang: 'ja' });
    }
    tokens.push({ surface: '♪', base: '♪', pos: '名詞-サ変接続', lang: 'ja' });
    tokens.push({ surface: '(', base: '(', pos: '名詞-サ変接続', lang: 'ja' });
    tokens.push({ surface: '。', base: '。', pos: '記号-句点', lang: 'ja' });
    return tokens;
  }
}

function countSymbolTokens(dbPath: string): number {
  const db = new Database(dbPath);
  try {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n FROM lyric_tokens
         WHERE pos LIKE '記号%' OR pos LIKE '補助記号%' OR pos LIKE '空白%' OR pos = 'symbol'
            OR base_form IN ('♪', '(', ')', '。', '、', '：', 'ー', '々')`
      )
      .get() as { n: number };
    return Number(row.n);
  } finally {
    db.close();
  }
}

test('非歌词 token 不入库：阶段二富化与阶段一缓存回填两路都被挡下（ADR-0017）', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    // 歌词行含符号，模拟真实库「はい♪(。」的形态
    await writeFile(path.join(dir, 'song1.lrc'), '[00:01.00]はい♪(。\n', 'utf8');

    // 阶段一：兜底 token 入库（无符号）
    await makeIndexer(dir, dbPath).index();
    assert.equal(countSymbolTokens(dbPath), 0, '阶段一不应写入符号 token');

    // 阶段二：真实引擎富化——分析器输出含符号，写库前应被过滤
    // （availableLanguages 显式全开，理由同上：不依赖本机词典目录）
    const enricher = new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new SymbolEmittingAnalyzer(),
      availableLanguages: new Set<LanguageCode>(['ja', 'ko', 'zh', 'en'])
    });
    const enriched = await enricher.enrichTokens();
    assert.equal(enriched.enriched, 1);
    assert.equal(countSymbolTokens(dbPath), 0, '阶段二富化不得写入符号 token');

    const db = new Database(dbPath);
    try {
      const kept = db.prepare("SELECT base_form FROM lyric_tokens WHERE base_form = 'はい'").all();
      assert.equal(kept.length, 1, '真实歌词词条应保留');
      // 缓存保留引擎原始输出（含符号）——旧缓存不得污染重建结果
      const cached = db.prepare('SELECT tokens_json FROM line_token_cache').all() as Array<{
        tokens_json: string;
      }>;
      assert.equal(cached.length, 1);
      assert.ok(cached[0].tokens_json.includes('♪'), '缓存保存引擎原始输出，过滤只发生在写库前');
    } finally {
      db.close();
    }

    // 重建：阶段一从（含符号的）缓存回填，仍不得把符号写进 lyric_tokens
    await enricher.rebuild();
    assert.equal(countSymbolTokens(dbPath), 0, '旧缓存回填路径同样受过滤保护');
    assert.equal(countRows(dbPath, 'song_lyrics'), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('署名行整行不入库：既不进统计也不进播放歌词（ADR-0017）', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    await writeFile(
      path.join(dir, 'song1.lrc'),
      [
        '[00:02.58]词：川上洋平',
        '[00:03.91]曲：川上洋平',
        '[00:05.53]编曲：[Alexandros]/Takashi Saze',
        '[00:35.92]最初の行',
        '[00:39.36]二番目の行'
      ].join('\n'),
      'utf8'
    );

    const summary = await makeIndexer(dir, dbPath).index();
    assert.equal(summary.indexedSongs, 1);
    assert.equal(countRows(dbPath, 'song_lyrics'), 2, '三行署名行应整行排除，只留两行歌词');

    const db = new Database(dbPath);
    try {
      const rows = db.prepare('SELECT original_text FROM song_lyrics ORDER BY timestamp').all() as Array<{
        original_text: string;
      }>;
      assert.deepEqual(
        rows.map((row) => row.original_text),
        ['最初の行', '二番目の行']
      );
      // 署名行文本的 token 一律不存在
      const staffTokens = db
        .prepare("SELECT COUNT(*) AS n FROM lyric_tokens WHERE base_form IN ('曲', '词', '编', '詞')")
        .get() as { n: number };
      assert.equal(Number(staffTokens.n), 0);
    } finally {
      db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('只有署名行的歌词文件：零歌词行且索引不失败（ADR-0017 边界）', async () => {
  const { dir, dbPath } = await makeLibrary();
  try {
    await writeFile(path.join(dir, 'song1.lrc'), '[00:01.00]词：匿名\n[00:02.00]曲：匿名\n', 'utf8');

    const summary = await makeIndexer(dir, dbPath).index();
    assert.equal(summary.indexedSongs, 1, '署名行被排除不等于索引失败');
    assert.equal(summary.failedSongs, 0);
    assert.equal(countRows(dbPath, 'song_lyrics'), 0);
    assert.equal(countRows(dbPath, 'lyric_tokens'), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('onIndexProgress 从未变更曲目数起算并推进到全部媒体数', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-indexer-progress-'));
  const dbPath = path.join(dir, 'test.sqlite');
  try {
    await writeFile(path.join(dir, 'song1.mp3'), Buffer.from('a1'));
    await writeFile(path.join(dir, 'song1.lrc'), LRC_TWO_LINES, 'utf8');
    await writeFile(path.join(dir, 'song2.mp3'), Buffer.from('a2'));
    await writeFile(path.join(dir, 'song2.lrc'), LRC_TWO_LINES, 'utf8');

    const first = await makeIndexer(dir, dbPath).index();
    assert.equal(first.indexedSongs, 2);

    await writeFile(path.join(dir, 'song3.mp3'), Buffer.from('a3'));
    await writeFile(path.join(dir, 'song3.lrc'), LRC_THREE_LINES, 'utf8');

    const events: Array<{
      totalSongs: number;
      processedSongs: number;
      failedSongs: number;
      completed: boolean;
      message?: string;
    }> = [];
    const second = await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer(),
      onIndexProgress: (progress) => {
        events.push({ ...progress });
      }
    }).index();

    assert.equal(second.scannedSongs, 3);
    assert.equal(second.indexedSongs, 1);
    assert.equal(second.skippedSongs, 2);
    assert.equal(events[0]?.totalSongs, 0);
    assert.equal(events[0]?.completed, false);
    const afterScan = events.filter((item) => item.totalSongs === 3);
    assert.ok(afterScan.length >= 2);
    assert.equal(afterScan[0]?.processedSongs, 2);
    assert.equal(afterScan[afterScan.length - 1]?.processedSongs, 3);
    assert.equal(afterScan[afterScan.length - 1]?.totalSongs, 3);
    assert.equal(afterScan[afterScan.length - 1]?.completed, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('detectChanges 仅在有新增/变更/删除时返回 hasChanges=true，无变化不触发索引', async () => {
  const emptyDir = await mkdtemp(path.join(tmpdir(), 'okashi-indexer-detect-empty-'));
  const { dir, dbPath, textPath } = await makeLibrary();
  try {
    assert.deepEqual(await makeIndexer(emptyDir, path.join(emptyDir, 'missing.sqlite')).detectChanges(), {
      hasChanges: false,
      scannedSongs: 0,
      changedSongs: 0,
      removedSongs: 0
    });

    const indexer = makeIndexer(dir, dbPath);
    assert.deepEqual(await indexer.detectChanges(), {
      hasChanges: true,
      scannedSongs: 1,
      changedSongs: 1,
      removedSongs: 0
    });

    await indexer.index();
    assert.deepEqual(await indexer.detectChanges(), {
      hasChanges: false,
      scannedSongs: 1,
      changedSongs: 0,
      removedSongs: 0
    });

    await writeFile(path.join(dir, 'song2.mp3'), Buffer.from('a2'));
    await writeFile(path.join(dir, 'song2.lrc'), LRC_TWO_LINES, 'utf8');
    assert.deepEqual(await indexer.detectChanges(), {
      hasChanges: true,
      scannedSongs: 2,
      changedSongs: 1,
      removedSongs: 0
    });

    await indexer.index();
    await writeFile(textPath, LRC_THREE_LINES, 'utf8');
    assert.deepEqual(await indexer.detectChanges(), {
      hasChanges: true,
      scannedSongs: 2,
      changedSongs: 1,
      removedSongs: 0
    });

    await indexer.index();
    await rm(path.join(dir, 'song2.mp3'));
    await rm(path.join(dir, 'song2.lrc'));
    assert.deepEqual(await indexer.detectChanges(), {
      hasChanges: true,
      scannedSongs: 1,
      changedSongs: 0,
      removedSongs: 1
    });
  } finally {
    await rm(emptyDir, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  }
});

test('index 增量：仅改 LRC 时保留 song_state.meta_* 缓存，改音频时清空 meta_* 以便重读标签', async () => {
  const { dir, dbPath, textPath } = await makeLibrary();
  const mediaPath = path.join(dir, 'song1.mp3');
  try {
    const indexer = makeIndexer(dir, dbPath);
    await indexer.index();
    const songId = (await scanSongFiles({ audioDirs: [dir], lyricsDirs: [dir] }))[0].songId;

    const db = new Database(dbPath);
    db.prepare(
      'UPDATE song_state SET meta_title = ?, meta_artist = ?, meta_album = ?, meta_has_cover = ? WHERE song_id = ?'
    ).run('Old Title', 'Old Artist', 'Old Album', 1, songId);
    db.close();

    // 1) 仅修改 LRC：音频未变，meta_* 必须原样保留
    await writeFile(textPath, LRC_THREE_LINES, 'utf8');
    const lrcOnlySummary = await indexer.index();
    assert.equal(lrcOnlySummary.indexedSongs, 1);

    const afterLrcDb = new Database(dbPath, { readonly: true });
    const afterLrcRow = afterLrcDb
      .prepare('SELECT meta_title, meta_artist, meta_album, meta_has_cover FROM song_state WHERE song_id = ?')
      .get(songId) as {
      meta_title: string | null;
      meta_artist: string | null;
      meta_album: string | null;
      meta_has_cover: number;
    };
    afterLrcDb.close();
    assert.deepEqual(afterLrcRow, {
      meta_title: 'Old Title',
      meta_artist: 'Old Artist',
      meta_album: 'Old Album',
      meta_has_cover: 1
    });

    // 2) 修改音频文件（size 与 mtime 均变更，先小幅推进 mtime 避免同毫秒碰撞）
    const beforeMedia = await fsPromises.stat(mediaPath);
    await writeFile(mediaPath, Buffer.from('updated-audio-content-with-new-tags'));
    const bumpedTime = new Date(beforeMedia.mtimeMs + 1000);
    await fsPromises.utimes(mediaPath, bumpedTime, bumpedTime);

    const audioChangedSummary = await indexer.index();
    assert.equal(audioChangedSummary.indexedSongs, 1);

    const afterAudioDb = new Database(dbPath, { readonly: true });
    const afterAudioRow = afterAudioDb
      .prepare('SELECT meta_title, meta_artist, meta_album, meta_has_cover FROM song_state WHERE song_id = ?')
      .get(songId) as {
      meta_title: string | null;
      meta_artist: string | null;
      meta_album: string | null;
      meta_has_cover: number;
    };
    afterAudioDb.close();
    assert.deepEqual(afterAudioRow, {
      meta_title: null,
      meta_artist: null,
      meta_album: null,
      meta_has_cover: 0
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
