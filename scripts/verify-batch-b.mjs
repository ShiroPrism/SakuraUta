/**
 * 批次 B 迁移验收 M1–M4（**全程只读源库、只在副本上写**）。
 *
 * 为什么用副本而不是直接迁真库：真库当前正被运行中的桌面端持有（`:3001` / `:9222` 在监听），
 * 且它的 WAL 有 GB 级未 checkpoint 数据。迁移机制的正确性与「库当前是否被占用」无关，
 * 因此在副本上验完再把收敛交给应用下次启动时的读路径自愈点。
 *
 * 用法：node scripts/verify-batch-b.mjs
 */

import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { migrateIndexSchemaIdentifiers, resolveIndexColumn, SUBTITLE_TABLE } from '../packages/core/dist/index.js';

const SOURCE = 'data/okashi.sqlite.bak-20260919';
const WORK = path.join(tmpdir(), `okashi-migrate-verify-${Date.now()}.sqlite`);

const EXPECT = {
  song_state: 1367,
  audio: 1356,
  video: 11,
  song_lyrics: 77975,
  lyric_tokens: 415218,
  line_token_cache: 164911,
  song_subtitles: 11
};

let failures = 0;
const check = (label, actual, expected) => {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${label}: ${actual}${ok ? '' : ` （期望 ${expected}）`}`);
};

const columnsOf = (db, table) =>
  db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((r) => r.name);
const count = (db, sql) => db.prepare(sql).get().n;
const tablesOf = (db) =>
  db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((r) => r.name);

if (!existsSync(SOURCE)) {
  console.error(`源库快照不存在：${SOURCE}（先跑 VACUUM INTO 生成）`);
  process.exit(1);
}
copyFileSync(SOURCE, WORK);
console.log(`副本：${WORK}\n`);

const db = new Database(WORK);

try {
  // ── 0. 快照本身应是「旧 schema」
  console.log('=== 0. 快照前置状态（应为 0.29.x 的旧名）===');
  console.log(`  song_state 列 = ${columnsOf(db, 'song_state').join(',')}`);
  check('song_state 含 lrc_path', columnsOf(db, 'song_state').includes('lrc_path'), true);
  check('song_subtitles 尚不存在', tablesOf(db).includes(SUBTITLE_TABLE), false);
  check('subtitle_source 存在', tablesOf(db).includes('subtitle_source'), true);

  // ── M1 数据不丢
  console.log('\n=== M1 数据不丢：旧名 → 现名 ===');
  const beforeVideo = db
    .prepare("SELECT song_id, lrc_path, audio_path FROM song_state WHERE media_kind = 'video' ORDER BY song_id LIMIT 1")
    .get();
  const report = migrateIndexSchemaIdentifiers(db);
  console.log(`  renamedTable=${report.renamedTable}`);
  console.log(`  renamedColumns=${report.renamedColumns.join(', ')}`);

  const stateCols = columnsOf(db, 'song_state');
  console.log(`  song_state 列 = ${stateCols.join(',')}`);
  for (const col of ['text_path', 'media_path', 'text_mtime_ms', 'media_mtime_ms']) {
    check(`song_state 有 ${col}`, stateCols.includes(col), true);
  }
  for (const col of ['lrc_path', 'audio_path', 'lrc_mtime_ms', 'audio_mtime_ms']) {
    check(`song_state 不再有 ${col}`, stateCols.includes(col), false);
  }
  console.log(`  song_subtitles 列 = ${columnsOf(db, SUBTITLE_TABLE).join(',')}`);
  check('旧表名已消失', tablesOf(db).includes('subtitle_source'), false);

  check('song_state 行数', count(db, 'SELECT COUNT(*) AS n FROM song_state'), EXPECT.song_state);
  check(
    "song_state media_kind='audio'",
    count(db, "SELECT COUNT(*) AS n FROM song_state WHERE media_kind = 'audio'"),
    EXPECT.audio
  );
  check(
    "song_state media_kind='video'",
    count(db, "SELECT COUNT(*) AS n FROM song_state WHERE media_kind = 'video'"),
    EXPECT.video
  );
  check('song_lyrics 行数', count(db, 'SELECT COUNT(*) AS n FROM song_lyrics'), EXPECT.song_lyrics);
  check('lyric_tokens 行数', count(db, 'SELECT COUNT(*) AS n FROM lyric_tokens'), EXPECT.lyric_tokens);
  check('line_token_cache 行数', count(db, 'SELECT COUNT(*) AS n FROM line_token_cache'), EXPECT.line_token_cache);

  const afterVideo = db
    .prepare(
      "SELECT song_id, text_path, media_path FROM song_state WHERE media_kind = 'video' ORDER BY song_id LIMIT 1"
    )
    .get();
  console.log(`  样例视频条目：${afterVideo.song_id}`);
  console.log(`    text_path  = ${afterVideo.text_path}`);
  console.log(`    media_path = ${afterVideo.media_path}`);
  check('视频条目 songId 未变', afterVideo.song_id, beforeVideo.song_id);
  check('text_path 等于原 lrc_path（即字幕）', afterVideo.text_path, beforeVideo.lrc_path);
  check('media_path 等于原 audio_path（即视频）', afterVideo.media_path, beforeVideo.audio_path);
  check('text_path 是 .ass', afterVideo.text_path.endsWith('.ass'), true);
  check('media_path 是 .mp4', afterVideo.media_path.endsWith('.mp4'), true);

  // ── M3 表改名保数据
  console.log('\n=== M3 表改名保数据 ===');
  check('song_subtitles 行数', count(db, 'SELECT COUNT(*) AS n FROM song_subtitles'), EXPECT.song_subtitles);
  check(
    'is_primary=1 行数',
    count(db, 'SELECT COUNT(*) AS n FROM song_subtitles WHERE is_primary = 1'),
    EXPECT.song_subtitles
  );
  check(
    "format='ass' 行数",
    count(db, "SELECT COUNT(*) AS n FROM song_subtitles WHERE format = 'ass'"),
    EXPECT.song_subtitles
  );

  // ── M2 幂等
  console.log('\n=== M2 幂等：再迁移一次 ===');
  const second = migrateIndexSchemaIdentifiers(db);
  check('第二次 renamedTable', second.renamedTable, false);
  check('第二次 renamedColumns 数', second.renamedColumns.length, 0);

  // ── M4 反向可重入
  console.log('\n=== M4 反向可重入：手工改回旧名后再迁移 ===');
  console.log(
    `  改回前 resolveIndexColumn(text_path)= ${resolveIndexColumn(db, 'song_state', 'text_path', 'lrc_path')}`
  );
  db.exec(`
    ALTER TABLE song_subtitles RENAME TO subtitle_source;
    ALTER TABLE subtitle_source RENAME COLUMN song_id TO video_song_id;
    ALTER TABLE subtitle_source RENAME COLUMN subtitle_path TO path;
    ALTER TABLE song_state RENAME COLUMN text_path TO lrc_path;
    ALTER TABLE song_state RENAME COLUMN media_path TO audio_path;
    ALTER TABLE song_state RENAME COLUMN text_mtime_ms TO lrc_mtime_ms;
    ALTER TABLE song_state RENAME COLUMN media_mtime_ms TO audio_mtime_ms;
  `);
  console.log(
    `  改回后 resolveIndexColumn(text_path)= ${resolveIndexColumn(db, 'song_state', 'text_path', 'lrc_path')}（应为 lrc_path）`
  );
  check('改回后解析到旧名', resolveIndexColumn(db, 'song_state', 'text_path', 'lrc_path'), 'lrc_path');
  const back = migrateIndexSchemaIdentifiers(db);
  check('反向后再迁移 renamedTable', back.renamedTable, true);
  check('反向后再迁移 renamedColumns 数', back.renamedColumns.length, 6);
  check('重新收敛到 text_path', columnsOf(db, 'song_state')[1], 'text_path');
  check('重新收敛到 song_subtitles', count(db, 'SELECT COUNT(*) AS n FROM song_subtitles'), EXPECT.song_subtitles);
  check('重新收敛后解析到现名', resolveIndexColumn(db, 'song_state', 'text_path', 'lrc_path'), 'text_path');
} finally {
  db.close();
  rmSync(WORK, { force: true });
  rmSync(`${WORK}-wal`, { force: true });
  rmSync(`${WORK}-shm`, { force: true });
}

console.log(failures === 0 ? '\n✅ M1–M4 全部通过' : `\n❌ ${failures} 项断言不满足`);
process.exit(failures === 0 ? 0 : 1);
