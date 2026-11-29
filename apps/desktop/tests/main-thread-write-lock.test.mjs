/**
 * 主进程短写与索引写锁（ADR-0038 修订注记 2026-11-28）。
 *
 * 钉住三件事：
 * 1. worker / CLI 持锁时，主线程短写**毫秒级**返回 `locked`，不得被 better-sqlite3 的
 *    默认 5s busy handler 同步冻结；
 * 2. `openIndexWrite` 的 `timeout: 0` 让漏取锁的写点也立即失败（最后一道防线）；
 * 3. 三个用户交互写点（元数据补全 / 元信息回填 / 时长回写）与条件化 `initializeServices`
 *    的接线不被改回裸 `openIndexWrite`。
 *
 * 环境无关：临时库 + `@okashi/indexer` 造 schema；零网络。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { SqliteIndexer, withIndexWriteLock } from '@okashi/indexer';
import { closeIndexReadDbs, openIndexRead, openIndexWrite, runIndexWrite } from '../src/main/services/indexDb.ts';
import { initializeServices } from '../src/main/services/searchRuntime.ts';
import { handleSongMetadata, updateDurationSec } from '../src/main/services/songLibraryService.ts';

async function makeDb() {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-main-write-'));
  const dbPath = path.join(dir, 'okashi.sqlite');
  // `upsertRemotePlaylist` 会跑 `ensureSchema`，得到与桌面端一致的 WAL 库。
  const indexer = new SqliteIndexer({ dbPath, audioDirs: [dir] });
  await indexer.upsertRemotePlaylist({ provider: 'netease', externalId: 'PL', name: '夹具' });
  await runIndexWrite(dbPath, 'song-duration', (db) => {
    db.exec('CREATE TABLE IF NOT EXISTS write_probe (value TEXT NOT NULL)');
  });
  return { dir, dbPath };
}

/** 用真实 `withIndexWriteLock` 占住写锁，返回释放句柄。 */
async function holdLock(dbPath, mode) {
  let release;
  let markStarted;
  // 必须等**回调真正进入**再返回：锁文件在 `acquireLock` 成功时就已可见，
  // 此时 `run` 还没被调用，`release` 仍是 undefined（曾因此偶发 `release is not a function`）。
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const holding = withIndexWriteLock(
    dbPath,
    mode,
    () =>
      new Promise((resolve) => {
        release = resolve;
        markStarted();
      })
  );
  await started;
  return {
    async release() {
      release();
      await holding;
    }
  };
}

test('持锁时主线程短写 ≤100ms 返回 locked，且不执行 run', async () => {
  const { dir, dbPath } = await makeDb();
  const holder = await holdLock(dbPath, 'index');
  try {
    let ran = false;
    const startedAt = Date.now();
    const outcome = await runIndexWrite(dbPath, 'song-duration', () => {
      ran = true;
    });
    const elapsed = Date.now() - startedAt;

    assert.deepEqual(outcome, { ok: false, reason: 'locked' });
    assert.equal(ran, false, '拿不到锁时不得执行写入');
    assert.ok(elapsed < 100, `短写被冻结了：${elapsed}ms`);
  } finally {
    await holder.release();
    closeIndexReadDbs();
    await rm(dir, { recursive: true, force: true });
  }
});

test('skipWhen 为真时直接 skipped（取锁前后各判一次）', async () => {
  const { dir, dbPath } = await makeDb();
  try {
    const outcome = await runIndexWrite(dbPath, 'metadata-backfill', () => 'never', {
      skipWhen: () => true
    });
    assert.deepEqual(outcome, { ok: false, reason: 'skipped' });
  } finally {
    closeIndexReadDbs();
    await rm(dir, { recursive: true, force: true });
  }
});

test('锁空闲时短写提交事务，只读池能读到结果', async () => {
  const { dir, dbPath } = await makeDb();
  try {
    const outcome = await runIndexWrite(dbPath, 'metadata-backfill', (db) =>
      db.transaction(() => db.prepare('INSERT INTO write_probe (value) VALUES (?)').run('ok')).immediate()
    );
    assert.equal(outcome.ok, true);
    const row = openIndexRead(dbPath).prepare('SELECT value FROM write_probe').get();
    assert.equal(row.value, 'ok');
  } finally {
    closeIndexReadDbs();
    await rm(dir, { recursive: true, force: true });
  }
});

test('拒绝消息点名持有者任务：新 mode 出现在消息里', async () => {
  const { dir, dbPath } = await makeDb();
  for (const mode of ['metadata-backfill', 'song-duration']) {
    const holder = await holdLock(dbPath, mode);
    try {
      await assert.rejects(
        () => withIndexWriteLock(dbPath, 'song-duration', async () => undefined),
        (error) => {
          assert.match(error.message, new RegExp(`任务=${mode}`));
          return true;
        }
      );
    } finally {
      await holder.release();
    }
  }
  closeIndexReadDbs();
  await rm(dir, { recursive: true, force: true });
});

test('openIndexWrite(timeout: 0)：另一连接持有写事务时立即 SQLITE_BUSY，不冻结 5s', async () => {
  const { dir, dbPath } = await makeDb();
  const blocker = new Database(dbPath);
  try {
    blocker.exec('BEGIN IMMEDIATE');
    const startedAt = Date.now();
    assert.throws(() => {
      const db = openIndexWrite(dbPath);
      try {
        db.prepare('INSERT INTO write_probe (value) VALUES (?)').run('blocked');
      } finally {
        db.close();
      }
    }, /SQLITE_BUSY|database is locked/);
    const elapsed = Date.now() - startedAt;
    assert.ok(elapsed < 500, `busy handler 仍在校验等待：${elapsed}ms`);
  } finally {
    blocker.exec('ROLLBACK');
    blocker.close();
    closeIndexReadDbs();
    await rm(dir, { recursive: true, force: true });
  }
});

test('接线断言：三个用户交互写点全部走 runIndexWrite，不再裸开写连接', async () => {
  const source = await readFile(new URL('../src/main/services/songLibraryService.ts', import.meta.url), 'utf8');
  assert.match(source, /runIndexWrite\(\s*dbPath,\s*'metadata-backfill'/);
  assert.match(source, /runIndexWrite\(\s*currentDbPath,\s*'metadata-backfill'/);
  assert.match(source, /runIndexWrite\(\s*currentDbPath,\s*'song-duration'/);
  assert.equal(
    (source.match(/skipWhen: \(\) => getCurrentIndexTask\(\) !== null/g) ?? []).length,
    3,
    '三个写点都必须跳过在跑的索引任务'
  );
  assert.equal(source.includes('openIndexWrite('), false, 'songLibraryService 不得再裸开写连接');
  assert.match(source, /const row = openIndexRead\(currentDbPath\)/, '元信息缓存读必须走只读池');
});

test('接线断言：增量索引只在内容真变化时重建查询侧', async () => {
  const source = await readFile(new URL('../src/main/services/libraryIndexer.ts', import.meta.url), 'utf8');
  assert.match(
    source,
    /if \(hasIndexContentChange\(summary\)\) \{\s*(?:\/\/[^\n]*\n\s*)*await initializeServices\(\);\s*emitLibraryUpdated\('index'\);/,
    'initializeServices 必须落在 hasIndexContentChange 分支内'
  );
});

const SONG_ID = 'テストアーティスト - テスト曲';

/**
 * 建一个「已初始化」的工作区：`data/okashi.sqlite` 有 schema 与一条 song_state 行。
 * `initializeServices` 让 `getCurrentDbPath()` 指向它（与生产同一条路径解析）。
 */
async function makeInitializedWorkspace(options = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'okashi-main-write-ws-'));
  const dataDir = path.join(root, 'data');
  await mkdir(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'okashi.sqlite');
  const indexer = new SqliteIndexer({ dbPath, audioDirs: [path.join(root, 'library')] });
  await indexer.upsertRemotePlaylist({ provider: 'netease', externalId: 'PL', name: '夹具' });
  await runIndexWrite(dbPath, 'song-duration', (db) => {
    db.prepare(
      `INSERT INTO song_state (
         song_id, text_path, media_path, text_mtime_ms, media_mtime_ms,
         updated_at, first_seen_at, media_kind, meta_title, meta_artist, meta_album, meta_has_cover
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'audio', ?, ?, ?, ?)`
    ).run(
      SONG_ID,
      path.join(root, 'library', `${SONG_ID}.lrc`),
      path.join(root, 'library', `${SONG_ID}.mp3`),
      1,
      1,
      Date.now(),
      Date.now(),
      options.metaTitle ?? null,
      options.metaArtist ?? null,
      options.metaAlbum ?? null,
      options.hasCover ? 1 : 0
    );
  });
  process.env.OKASHI_APP_ROOT = root;
  await initializeServices();
  return { root, dbPath };
}

test('updateDurationSec：索引任务持锁时 ≤100ms 返回 busy，库值不变', async () => {
  const { root, dbPath } = await makeInitializedWorkspace();
  const holder = await holdLock(dbPath, 'index');
  try {
    const startedAt = Date.now();
    const outcome = await updateDurationSec(SONG_ID, 123.4);
    const elapsed = Date.now() - startedAt;
    assert.equal(outcome, 'busy');
    assert.ok(elapsed < 100, `时长回写被冻结了：${elapsed}ms`);
    const row = openIndexRead(dbPath).prepare('SELECT duration_sec FROM song_state WHERE song_id = ?').get(SONG_ID);
    assert.equal(row.duration_sec, 0);
  } finally {
    await holder.release();
    closeIndexReadDbs();
    await rm(root, { recursive: true, force: true });
  }
});

test('updateDurationSec：锁空闲时写回时长', async () => {
  const { root, dbPath } = await makeInitializedWorkspace();
  try {
    const outcome = await updateDurationSec(SONG_ID, 123.4);
    assert.equal(outcome, 'written');
    const row = openIndexRead(dbPath).prepare('SELECT duration_sec FROM song_state WHERE song_id = ?').get(SONG_ID);
    assert.equal(row.duration_sec, 123.4);
  } finally {
    closeIndexReadDbs();
    await rm(root, { recursive: true, force: true });
  }
});

test('handleSongMetadata：锁空闲时命中缓存，不依赖写锁', async () => {
  const { root } = await makeInitializedWorkspace({
    metaTitle: '缓存标题',
    metaArtist: '缓存歌手',
    metaAlbum: '缓存专辑',
    hasCover: true
  });
  const holder = await holdLock(path.join(root, 'data', 'okashi.sqlite'), 'index');
  try {
    const metadata = await handleSongMetadata(SONG_ID);
    assert.equal(metadata.title, '缓存标题');
    assert.equal(metadata.artist, '缓存歌手');
    assert.equal(metadata.album, '缓存专辑');
    assert.equal(metadata.hasCover, true);
  } finally {
    await holder.release();
    closeIndexReadDbs();
    await rm(root, { recursive: true, force: true });
  }
});

test('handleSongMetadata：miss 且持锁时返回解析回落值，不回写', async () => {
  const { root, dbPath } = await makeInitializedWorkspace();
  const holder = await holdLock(dbPath, 'index');
  try {
    const startedAt = Date.now();
    const metadata = await handleSongMetadata(SONG_ID);
    assert.equal(metadata.title, 'テスト曲');
    assert.equal(metadata.artist, 'テストアーティスト');
    assert.ok(Date.now() - startedAt < 500, 'miss 路径不得被写锁冻结');
    const row = openIndexRead(dbPath)
      .prepare('SELECT meta_title, meta_artist FROM song_state WHERE song_id = ?')
      .get(SONG_ID);
    assert.equal(row.meta_title, null, '拿不到锁时不得写回');
    assert.equal(row.meta_artist, null);
  } finally {
    await holder.release();
    closeIndexReadDbs();
    await rm(root, { recursive: true, force: true });
  }
});
