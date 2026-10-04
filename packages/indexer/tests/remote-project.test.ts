/**
 * 远程曲目目录与歌词投影（ADR-0042）用例。
 *
 * 钉住五条不变量：
 * 1. 逐曲落库 + 幂等投影（重复调用不产生第二份行；force 才替换）；
 * 2. `rebuild` **不触碰** remote_* 用户数据表（枚举式 DELETE 的天然性质），但会清空投影 ——
 *    `reprojectRemoteLyrics()` 必须能幂等再生（收敛式：只补缺投影，无缺时空转）；
 * 3. 增量 `index()` 的删除链路不影响 `remote:` 行；
 * 4. `finalizeRemotePlaylist` 的成员替换与孤儿清理（行 + 投影一起删）；
 * 5. 已下载为本地（投影退役）的曲目**不得被重投影复活**（决策 4：禁双身份）。
 *
 * ⚠️ 环境无关（仓库纪律）：夹具全部在 `fs.mkdtemp(os.tmpdir())` 下，不指向真实曲库根。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { StubJpNlpAnalyzer } from '@okashi/jp-nlp';
import {
  SqliteIndexer,
  readRemotePlaylistRow,
  readRemotePlaylistSummaries,
  readRemotePlaylistTracks,
  readRemoteTrackRecord
} from '../src/index.js';

const LOCAL_LRC = `[00:01.00]創聖のアクエリオン
[00:02.50]意識し合わずに
`;

const REMOTE_LRC_A = `[00:01.00]沈むように溶けてゆくように
[00:05.00]二人だけの空が広がる夜に
`;

const REMOTE_LRC_A_UPDATED = `[00:01.00]沈むように溶けてゆくように
[00:05.00]二人だけの空が広がる夜に
[00:09.00]さよならだけだった
`;

async function makeFixture(): Promise<{ dir: string; dbPath: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-remote-'));
  await writeFile(path.join(dir, 'local1.mp3'), Buffer.from('dummy-audio-bytes'));
  await writeFile(path.join(dir, 'local1.lrc'), LOCAL_LRC, 'utf8');
  return { dir, dbPath: path.join(dir, 'okashi.sqlite') };
}

function makeIndexer(dir: string, dbPath: string): SqliteIndexer {
  // index / rebuild 不跑分词引擎（两阶段入库，ADR-0007），桩足够且保持环境无关。
  return new SqliteIndexer({ dbPath, libraryDir: dir, analyzer: new StubJpNlpAnalyzer() });
}

function countRemoteLyricRows(dbPath: string, songId: string): number {
  const db = new Database(dbPath, { readonly: true });
  try {
    const row = db.prepare('SELECT COUNT(*) AS count FROM song_lyrics WHERE song_id = ?').get(songId) as {
      count: number;
    };
    return Number(row.count);
  } finally {
    db.close();
  }
}

function countRemoteTokenRows(dbPath: string, songId: string): number {
  const db = new Database(dbPath, { readonly: true });
  try {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS count FROM lyric_tokens
         WHERE lyric_id IN (SELECT id FROM song_lyrics WHERE song_id = ?)`
      )
      .get(songId) as { count: number };
    return Number(row.count);
  } finally {
    db.close();
  }
}

function readSql<T>(dbPath: string, sql: string, ...params: unknown[]): T[] {
  const db = new Database(dbPath, { readonly: true });
  try {
    return db.prepare(sql).all(...params) as T[];
  } finally {
    db.close();
  }
}

test('逐曲落库 + 投影幂等 + 投影行的媒体类型是 audio', async () => {
  const { dir, dbPath } = await makeFixture();
  const indexer = makeIndexer(dir, dbPath);

  const playlistId = await indexer.upsertRemotePlaylist({
    provider: 'netease',
    externalId: 'PL1',
    name: '测试歌单',
    coverUrl: 'https://example.invalid/cover.jpg'
  });
  assert.ok(playlistId > 0);

  const songId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '1001',
    title: '夜に駆ける',
    artists: ['YOASOBI'],
    album: 'THE BOOK',
    durationMs: 261_000,
    picId: 'pic-1001',
    playable: true,
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A
  });
  assert.equal(songId, 'remote:netease:1001');

  assert.equal(await indexer.projectRemoteTrack(songId), true, '首次投影应写入');
  assert.equal(await indexer.projectRemoteTrack(songId), false, '幂等：已有投影应跳过');
  assert.equal(countRemoteLyricRows(dbPath, songId), 2);
  assert.ok(countRemoteTokenRows(dbPath, songId) > 0, '兜底 token 应写入（enrich 前可搜）');

  const kinds = readSql<{ media_kind: string }>(
    dbPath,
    'SELECT DISTINCT media_kind FROM song_lyrics WHERE song_id = ?',
    songId
  );
  assert.deepEqual(kinds, [{ media_kind: 'audio' }], '远程曲目是音频条目（media_kind 由前缀推出）');

  const record = readRemoteTrackRecord(new Database(dbPath, { readonly: true }), songId);
  assert.ok(record);
  assert.deepEqual(record?.artists, ['YOASOBI']);
  assert.equal(record?.lyricState, 'ok');
});

test('无歌词 / 无时间轴状态不投影；force 才替换已投影内容', async () => {
  const { dir, dbPath } = await makeFixture();
  const indexer = makeIndexer(dir, dbPath);

  const missingId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '2001',
    title: '无歌词曲目',
    artists: ['X'],
    lyricState: 'missing',
    lyricLrc: null
  });
  assert.equal(await indexer.projectRemoteTrack(missingId), false);
  assert.equal(countRemoteLyricRows(dbPath, missingId), 0);

  const okId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '2002',
    title: '夜に駆ける',
    artists: ['YOASOBI'],
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A
  });
  assert.equal(await indexer.projectRemoteTrack(okId), true);
  assert.equal(countRemoteLyricRows(dbPath, okId), 2);

  // 歌词更新（同步补缺之外的人工路径）：不 force = 保持旧投影；force = 替换。
  await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '2002',
    title: '夜に駆ける',
    artists: ['YOASOBI'],
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A_UPDATED
  });
  assert.equal(await indexer.projectRemoteTrack(okId), false);
  assert.equal(countRemoteLyricRows(dbPath, okId), 2, '不 force 时保留旧投影');
  assert.equal(await indexer.projectRemoteTrack(okId, { force: true }), true);
  assert.equal(countRemoteLyricRows(dbPath, okId), 3, 'force 后行数反映新歌词');
});

test('rebuild 不触碰 remote_* 表、清投影；reproject 幂等再生；index() 不影响远程行', async () => {
  const { dir, dbPath } = await makeFixture();
  const indexer = makeIndexer(dir, dbPath);

  await indexer.rebuild();
  const playlistId = await indexer.upsertRemotePlaylist({
    provider: 'netease',
    externalId: 'PL2',
    name: '重建测试'
  });
  const songId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '3001',
    title: '夜に駆ける',
    artists: ['YOASOBI'],
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A
  });
  await indexer.finalizeRemotePlaylist(playlistId, [songId]);
  assert.equal(await indexer.projectRemoteTrack(songId), true);
  assert.equal(countRemoteLyricRows(dbPath, songId), 2);

  // 增量 index：不涉及远程行。
  await indexer.index();
  assert.equal(countRemoteLyricRows(dbPath, songId), 2, 'index() 不得删除远程投影');

  // rebuild：清派生表 → 投影消失；用户数据表逐字保留。
  await indexer.rebuild();
  assert.equal(countRemoteLyricRows(dbPath, songId), 0, 'rebuild 清空投影（派生数据）');
  const db = new Database(dbPath, { readonly: true });
  try {
    const playlist = readRemotePlaylistRow(db, playlistId);
    assert.ok(playlist, 'rebuild 后歌单行必须保留');
    const members = readRemotePlaylistTracks(db, playlistId);
    assert.equal(members.length, 1, 'rebuild 后成员关系必须保留');
    assert.equal(members[0].songId, songId);
  } finally {
    db.close();
  }

  const result = await indexer.reprojectRemoteLyrics();
  assert.deepEqual(result, { projected: 1, total: 1 });
  assert.equal(countRemoteLyricRows(dbPath, songId), 2, '重投影再生');
  const second = await indexer.reprojectRemoteLyrics();
  assert.deepEqual(second, { projected: 0, total: 0 }, '收敛式幂等：无缺投影时空转');
});

test('finalizeRemotePlaylist：成员替换 + 跨歌单引用不算孤儿 + 无引用才清理（行与投影同删）', async () => {
  const { dir, dbPath } = await makeFixture();
  const indexer = makeIndexer(dir, dbPath);

  const playlistA = await indexer.upsertRemotePlaylist({ provider: 'netease', externalId: 'PA', name: 'A' });
  const playlistB = await indexer.upsertRemotePlaylist({ provider: 'netease', externalId: 'PB', name: 'B' });

  const trackA = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '4001',
    title: 'A 曲',
    artists: ['X'],
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A
  });
  const trackB = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '4002',
    title: 'B 曲',
    artists: ['Y'],
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A
  });
  await indexer.projectRemoteTrack(trackA);
  await indexer.projectRemoteTrack(trackB);

  await indexer.finalizeRemotePlaylist(playlistA, [trackA, trackB]);
  await indexer.finalizeRemotePlaylist(playlistB, [trackB]);

  // A 移除 trackB：B 仍属另一个歌单 → 不是孤儿，行与投影都保留。
  const step1 = await indexer.finalizeRemotePlaylist(playlistA, [trackA]);
  assert.deepEqual(step1.pruned, []);
  assert.equal(countRemoteLyricRows(dbPath, trackB), 2, '仍被引用时投影保留');

  // B 也清空：trackB 成为孤儿（无歌单、无本地链接）→ 行与投影一起删。
  const step2 = await indexer.finalizeRemotePlaylist(playlistB, []);
  assert.deepEqual(step2.pruned, [trackB]);
  assert.equal(countRemoteLyricRows(dbPath, trackB), 0);
  const db = new Database(dbPath, { readonly: true });
  try {
    assert.equal(readRemoteTrackRecord(db, trackB), null, '孤儿行已删除');
    assert.ok(readRemoteTrackRecord(db, trackA), '非孤儿行保留');
    const summaries = readRemotePlaylistSummaries(db);
    assert.equal(summaries.length, 2);
    assert.equal(summaries.find((item) => item.externalPlaylistId === 'PA')?.trackCount, 1);
    assert.equal(summaries.find((item) => item.externalPlaylistId === 'PB')?.trackCount, 0);
  } finally {
    db.close();
  }
});

test('已下载为本地（投影退役）：单曲投影与收敛重投影都不得复活投影', async () => {
  const { dir, dbPath } = await makeFixture();
  const indexer = makeIndexer(dir, dbPath);

  const songId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '5001',
    title: '已下载曲目',
    artists: ['X'],
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A
  });
  assert.equal(await indexer.projectRemoteTrack(songId), true);
  assert.equal(countRemoteLyricRows(dbPath, songId), 2);

  await indexer.markRemoteDownloaded([songId], () => 'local-downloaded-1');
  assert.equal(countRemoteLyricRows(dbPath, songId), 0, '退役即删投影');

  // 单曲路径（同步/导入可能重处理到该曲）：即便 force 也不得复投影。
  assert.equal(await indexer.projectRemoteTrack(songId, { force: true }), false, '退役曲目不得复投影');
  assert.equal(countRemoteLyricRows(dbPath, songId), 0);

  // 收敛取数口排除已退役曲目。
  const converged = await indexer.reprojectRemoteLyrics();
  assert.deepEqual(converged, { projected: 0, total: 0 }, '收敛不得把退役曲目算作缺投影');
  assert.equal(countRemoteLyricRows(dbPath, songId), 0);

  // rebuild 清空派生表后同样不得复活（防双身份在重建路径上回流）。
  await indexer.rebuild();
  const afterRebuild = await indexer.reprojectRemoteLyrics();
  assert.deepEqual(afterRebuild, { projected: 0, total: 0 });
  assert.equal(countRemoteLyricRows(dbPath, songId), 0);
});
