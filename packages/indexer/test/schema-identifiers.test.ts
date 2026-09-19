/**
 * 索引库 schema 标识符迁移（ADR-0030 §2/§3）单元测试。
 *
 * 本文件守的是本次改名的**机制**而不是名字本身（名字的清单由「schema 黄金主」测试守）：
 *   1. 旧库 → 现名，**数据不丢**（RENAME 而非重建）；
 *   2. 幂等：反复迁移不报错、不改变结果；
 *   3. **双向可重入**：把现名手工改回旧名后，再迁移一次仍然收敛 —— 这是回滚路径的可行性前提；
 *   4. 表改名必须在列改名**之前**（否则会打在随后被改名的表上）；
 *   5. 现名已存在时不得再改名（防止 `CREATE TABLE IF NOT EXISTS` 抢跑建出空表后旧数据被留下）；
 *   6. 只读兜底 `resolveIndexColumn` 的解析顺序：现名优先 → 旧名兜底 → 现名。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  LEGACY_SUBTITLE_TABLE,
  SUBTITLE_TABLE,
  migrateIndexSchemaIdentifiers,
  resolveIndexColumn
} from '@okashi/core';

/** 0.29.x 的 `song_state` / `subtitle_source`（旧列名），只建本次改名涉及的表。 */
const LEGACY_DDL = `
  CREATE TABLE song_state (
    song_id TEXT PRIMARY KEY,
    lrc_path TEXT NOT NULL,
    audio_path TEXT NOT NULL,
    lrc_mtime_ms INTEGER NOT NULL,
    audio_mtime_ms INTEGER NOT NULL,
    media_kind TEXT NOT NULL DEFAULT 'audio'
  );
  CREATE TABLE subtitle_source (
    video_song_id TEXT NOT NULL,
    path TEXT NOT NULL,
    format TEXT NOT NULL,
    lang_suffix TEXT,
    is_primary INTEGER NOT NULL DEFAULT 0,
    mtime_ms INTEGER NOT NULL DEFAULT 0,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (video_song_id, path)
  );
`;

function columnsOf(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((row) => row.name);
}

/** 建一份「旧库」，并塞入一行音频条目 + 一行视频条目 + 两条字幕源。 */
async function makeLegacyDb(run: (dbPath: string) => void): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-schema-migrate-'));
  const dbPath = path.join(dir, 'legacy.sqlite');
  try {
    const db = new Database(dbPath);
    db.exec(LEGACY_DDL);
    db.prepare('INSERT INTO song_state VALUES (?, ?, ?, ?, ?, ?)').run(
      'Artist - Song',
      path.join(dir, 'song.lrc'),
      path.join(dir, 'song.mp3'),
      111,
      222,
      'audio'
    );
    db.prepare('INSERT INTO song_state VALUES (?, ?, ?, ?, ?, ?)').run(
      'video:Show - 01',
      path.join(dir, '01.chs.ass'),
      path.join(dir, '01.mkv'),
      333,
      444,
      'video'
    );
    const insertSubtitle = db.prepare('INSERT INTO subtitle_source VALUES (?, ?, ?, ?, ?, ?, ?)');
    insertSubtitle.run('video:Show - 01', path.join(dir, '01.chs.ass'), 'ass', 'chs', 1, 333, 100);
    insertSubtitle.run('video:Show - 01', path.join(dir, '01.cht.ass'), 'ass', 'cht', 0, 334, 90);
    db.close();
    run(dbPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('迁移：旧名 → 现名，且数据一字不丢（RENAME 而非重建）', async () => {
  await makeLegacyDb((dbPath) => {
    const db = new Database(dbPath);
    try {
      const before = db.prepare('SELECT * FROM song_state ORDER BY song_id').all() as Array<Record<string, unknown>>;
      const beforeSubs = db.prepare('SELECT COUNT(*) AS n FROM subtitle_source').get() as { n: number };

      const report = migrateIndexSchemaIdentifiers(db);

      assert.deepEqual(report.renamedColumns, [
        'song_state.lrc_path→text_path',
        'song_state.audio_path→media_path',
        'song_state.lrc_mtime_ms→text_mtime_ms',
        'song_state.audio_mtime_ms→media_mtime_ms',
        `${SUBTITLE_TABLE}.video_song_id→song_id`,
        `${SUBTITLE_TABLE}.path→subtitle_path`
      ]);
      assert.equal(report.renamedTable, true);

      // 表与列都收敛到现名
      assert.deepEqual(columnsOf(db, 'song_state'), [
        'song_id',
        'text_path',
        'media_path',
        'text_mtime_ms',
        'media_mtime_ms',
        'media_kind'
      ]);
      assert.deepEqual(columnsOf(db, SUBTITLE_TABLE), [
        'song_id',
        'subtitle_path',
        'format',
        'lang_suffix',
        'is_primary',
        'mtime_ms',
        'size_bytes'
      ]);
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map(
        (row) => row.name
      );
      assert.ok(!tables.includes(LEGACY_SUBTITLE_TABLE), '旧表名必须消失，不能留下空壳');

      // 数据不丢：列顺序不变，值随列名一起搬过去
      const after = db.prepare('SELECT * FROM song_state ORDER BY song_id').all() as Array<Record<string, unknown>>;
      assert.equal(after.length, before.length);
      assert.deepEqual(after[0], {
        song_id: 'Artist - Song',
        text_path: before[0].lrc_path,
        media_path: before[0].audio_path,
        text_mtime_ms: 111,
        media_mtime_ms: 222,
        media_kind: 'audio'
      });
      assert.equal(after[1].media_kind, 'video');
      assert.equal(after[1].text_path, before[1].lrc_path, '视频条目下 text_path 仍是字幕路径');
      assert.equal(after[1].media_path, before[1].audio_path, '视频条目下 media_path 仍是视频路径');

      assert.equal((db.prepare('SELECT COUNT(*) AS n FROM song_subtitles').get() as { n: number }).n, beforeSubs.n);
      assert.equal(
        (db.prepare("SELECT COUNT(*) AS n FROM song_subtitles WHERE is_primary = 1").get() as { n: number }).n,
        1
      );
      assert.ok(
        (
          db.prepare('SELECT subtitle_path FROM song_subtitles WHERE is_primary = 1').get() as {
            subtitle_path: string;
          }
        ).subtitle_path.endsWith('.chs.ass')
      );
    } finally {
      db.close();
    }
  });
});

test('迁移幂等：反复调用不报错、结果不变', async () => {
  await makeLegacyDb((dbPath) => {
    const db = new Database(dbPath);
    try {
      const first = migrateIndexSchemaIdentifiers(db);
      assert.equal(first.renamedTable, true);
      assert.equal(first.renamedColumns.length, 6);
      const snapshot = columnsOf(db, 'song_state').join(',');

      for (let i = 0; i < 3; i += 1) {
        const again = migrateIndexSchemaIdentifiers(db);
        assert.equal(again.renamedTable, false, `第 ${i + 2} 次不应再改表`);
        assert.deepEqual(again.renamedColumns, [], `第 ${i + 2} 次不应再改列`);
      }
      assert.equal(columnsOf(db, 'song_state').join(','), snapshot);
    } finally {
      db.close();
    }
  });
});

test('双向可重入：手工改回旧名后再迁移，仍然收敛（回滚路径可行）', async () => {
  await makeLegacyDb((dbPath) => {
    const db = new Database(dbPath);
    try {
      migrateIndexSchemaIdentifiers(db);

      // 模拟「代码回滚 + 反向 RENAME」：把库改回 0.29.x 的形态
      db.exec(`
        ALTER TABLE song_subtitles RENAME TO subtitle_source;
        ALTER TABLE subtitle_source RENAME COLUMN song_id TO video_song_id;
        ALTER TABLE subtitle_source RENAME COLUMN subtitle_path TO path;
        ALTER TABLE song_state RENAME COLUMN text_path TO lrc_path;
        ALTER TABLE song_state RENAME COLUMN media_path TO audio_path;
        ALTER TABLE song_state RENAME COLUMN text_mtime_ms TO lrc_mtime_ms;
        ALTER TABLE song_state RENAME COLUMN media_mtime_ms TO audio_mtime_ms;
      `);
      assert.deepEqual(columnsOf(db, 'song_state')[1], 'lrc_path');

      const back = migrateIndexSchemaIdentifiers(db);
      assert.equal(back.renamedTable, true);
      assert.equal(back.renamedColumns.length, 6);
      assert.equal(columnsOf(db, 'song_state')[1], 'text_path');
      assert.equal(columnsOf(db, SUBTITLE_TABLE)[1], 'subtitle_path');
      assert.equal((db.prepare('SELECT COUNT(*) AS n FROM song_subtitles').get() as { n: number }).n, 2);
    } finally {
      db.close();
    }
  });
});

test('现名已存在时不得再改表名（防 CREATE TABLE IF NOT EXISTS 抢跑建出空表后旧数据被留下）', async () => {
  await makeLegacyDb((dbPath) => {
    const db = new Database(dbPath);
    try {
      // 模拟「先 CREATE TABLE IF NOT EXISTS song_subtitles 再迁移」这一错误顺序的后果场景：
      // 新表已存在（空），旧表也有数据。迁移必须**不动**旧表 —— 这会把问题暴露成一个显式的
      // 「旧数据留在旧表里」，而不是静默地把它藏起来。正因如此，调用方必须把迁移放在建表之前
      // （`SqliteIndexer.ensureSchema` 的第一行就是这么做的）。
      db.exec('CREATE TABLE song_subtitles (song_id TEXT NOT NULL, subtitle_path TEXT NOT NULL, format TEXT NOT NULL, lang_suffix TEXT, is_primary INTEGER NOT NULL DEFAULT 0, mtime_ms INTEGER NOT NULL DEFAULT 0, size_bytes INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (song_id, subtitle_path));');

      const report = migrateIndexSchemaIdentifiers(db);
      assert.equal(report.renamedTable, false, '现名存在 → 不改表名');
      assert.ok(
        (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>)
          .map((row) => row.name)
          .includes(LEGACY_SUBTITLE_TABLE),
        '旧表被原样保留（数据没有被藏进空的新表）'
      );
      assert.equal((db.prepare('SELECT COUNT(*) AS n FROM song_subtitles').get() as { n: number }).n, 0);
      // song_state 的列改名与表无关，照常执行
      assert.equal(report.renamedColumns.length, 4);
    } finally {
      db.close();
    }
  });
});

test('只读兜底 resolveIndexColumn：现名优先 → 旧名兜底 → 现名', async () => {
  await makeLegacyDb((dbPath) => {
    const db = new Database(dbPath);
    try {
      // 迁移前：旧库 → 解析到旧名
      assert.equal(resolveIndexColumn(db, 'song_state', 'text_path', 'lrc_path'), 'lrc_path');
      assert.equal(resolveIndexColumn(db, 'song_state', 'media_path', 'audio_path'), 'audio_path');

      migrateIndexSchemaIdentifiers(db);

      // 迁移后：解析到现名
      assert.equal(resolveIndexColumn(db, 'song_state', 'text_path', 'lrc_path'), 'text_path');
      assert.equal(resolveIndexColumn(db, 'song_state', 'media_path', 'audio_path'), 'media_path');

      // 表都不存在（全新库）：返回现名 —— 让查询自然报错，而不是静默取到错列
      assert.equal(resolveIndexColumn(db, 'not_a_table', 'text_path', 'lrc_path'), 'text_path');
    } finally {
      db.close();
    }
  });
});
