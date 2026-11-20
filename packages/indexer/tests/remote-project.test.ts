/**
 * 远程曲目目录与歌词投影（ADR-0042）用例。
 *
 * 钉住五条不变量：
 * 1. 逐曲落库 + 幂等投影（重复调用不产生第二份行；force 才替换）；
 * 2. `rebuild` **不触碰** remote_* 用户数据表（枚举式 DELETE 的天然性质），但会清空投影 ——
 *    `reprojectRemoteLyrics()` 必须能幂等再生（收敛式：只补缺投影，无缺时空转）；
 * 3. 增量 `index()` 的删除链路不影响 `remote:` 行；
 * 4. `finalizeRemotePlaylist` 的成员替换与孤儿清理（行 + 投影一起删）；
 * 5. 历史已本地化（投影退役）的曲目**不得被重投影复活**（决策 4：禁双身份）。
 *
 * ⚠️ 环境无关（仓库纪律）：夹具全部在 `fs.mkdtemp(os.tmpdir())` 下，不指向真实曲库根。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { StubNlpAnalyzer } from '@okashi/nlp';
import {
  SqliteIndexer,
  deleteRemotePlaylistRow,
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
  return new SqliteIndexer({ dbPath, libraryDir: dir, analyzer: new StubNlpAnalyzer() });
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

test('历史已本地化（投影退役）：单曲投影与收敛重投影都不得复活投影', async () => {
  const { dir, dbPath } = await makeFixture();
  const indexer = makeIndexer(dir, dbPath);

  const songId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '5001',
    title: '历史已本地化曲目',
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

test('远程投影：混排行阶段一按词元语言写 ja + en', async () => {
  const { dir, dbPath } = await makeFixture();
  const indexer = makeIndexer(dir, dbPath);
  const mixedLine = 'ありがとう thank you';

  const songId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: 'mixed-token-1',
    title: 'mixed',
    artists: ['artist'],
    lyricState: 'ok',
    lyricLrc: `[00:01.00]${mixedLine}\n`
  });
  assert.equal(await indexer.projectRemoteTrack(songId), true);

  assert.deepEqual(
    readSql<{ surface: string; lang: string }>(
      dbPath,
      `SELECT lt.surface, lt.lang
       FROM lyric_tokens lt
       JOIN song_lyrics sl ON sl.id = lt.lyric_id
       WHERE sl.song_id = ? AND sl.original_text = ?
       ORDER BY lt.token_index ASC`,
      songId,
      mixedLine
    ),
    [
      { surface: 'ありがとう', lang: 'ja' },
      { surface: 'thank', lang: 'en' },
      { surface: 'you', lang: 'en' }
    ]
  );
});

test('deleteRemotePlaylistRow：只删本次失去归属的未下载曲目及其投影，不误删历史孤儿', async () => {
  const { dir, dbPath } = await makeFixture();
  const indexer = makeIndexer(dir, dbPath);

  const playlistId = await indexer.upsertRemotePlaylist({ provider: 'netease', externalId: 'DEL1', name: '待删歌单' });
  const memberId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '6101',
    title: '仅本歌单曲目',
    artists: ['X'],
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A
  });
  await indexer.finalizeRemotePlaylist(playlistId, [memberId]);
  const unrelatedOrphanId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '6102',
    title: '历史孤儿',
    artists: ['Y'],
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A
  });
  await indexer.projectRemoteTrack(memberId);
  await indexer.projectRemoteTrack(unrelatedOrphanId);

  const db = new Database(dbPath);
  try {
    const result = deleteRemotePlaylistRow(db, playlistId);
    assert.deepEqual(result, {
      deleted: true,
      removedTrackIds: [memberId],
      retainedTrackIds: []
    });
  } finally {
    db.close();
  }

  const danglingMemberships = readSql<{ count: number }>(
    dbPath,
    'SELECT COUNT(*) AS count FROM remote_playlist_tracks WHERE playlist_id = ?',
    playlistId
  );
  assert.equal(Number(danglingMemberships[0]?.count ?? 0), 0, '不得留下悬空成员关系');
  assert.equal(countRemoteLyricRows(dbPath, memberId), 0, '孤儿投影随行删除');
  assert.equal(countRemoteTokenRows(dbPath, memberId), 0);
  assert.equal(countRemoteLyricRows(dbPath, unrelatedOrphanId), 2, '与本次删除无关的历史孤儿投影保留');
  const readDb = new Database(dbPath, { readonly: true });
  try {
    assert.equal(readRemoteTrackRecord(readDb, memberId), null);
    assert.ok(readRemoteTrackRecord(readDb, unrelatedOrphanId), '历史孤儿行不得被顺带清理');
    assert.equal(readRemotePlaylistRow(readDb, playlistId), null);
    assert.deepEqual(readRemotePlaylistSummaries(readDb), []);
  } finally {
    readDb.close();
  }
});

test('deleteRemotePlaylistRow：共有曲目保留，另一张歌单成员与投影完整', async () => {
  const { dir, dbPath } = await makeFixture();
  const indexer = makeIndexer(dir, dbPath);

  const playlistA = await indexer.upsertRemotePlaylist({ provider: 'netease', externalId: 'DEL2A', name: 'A' });
  const playlistB = await indexer.upsertRemotePlaylist({ provider: 'netease', externalId: 'DEL2B', name: 'B' });
  const sharedId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '6201',
    title: '共有曲目',
    artists: ['X'],
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A
  });
  const exclusiveId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '6202',
    title: 'A 独有',
    artists: ['Y'],
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A
  });
  await indexer.finalizeRemotePlaylist(playlistA, [sharedId, exclusiveId]);
  await indexer.finalizeRemotePlaylist(playlistB, [sharedId]);
  await indexer.projectRemoteTrack(sharedId);
  await indexer.projectRemoteTrack(exclusiveId);

  const db = new Database(dbPath);
  try {
    const result = deleteRemotePlaylistRow(db, playlistA);
    assert.deepEqual(result, {
      deleted: true,
      removedTrackIds: [exclusiveId],
      retainedTrackIds: [sharedId]
    });
  } finally {
    db.close();
  }

  assert.equal(countRemoteLyricRows(dbPath, sharedId), 2, '仍被 B 引用时投影保留');
  assert.equal(countRemoteLyricRows(dbPath, exclusiveId), 0);
  const readDb = new Database(dbPath, { readonly: true });
  try {
    assert.ok(readRemoteTrackRecord(readDb, sharedId));
    assert.equal(readRemotePlaylistRow(readDb, playlistA), null);
    assert.ok(readRemotePlaylistRow(readDb, playlistB), 'B 仍存在');
    assert.deepEqual(
      readRemotePlaylistTracks(readDb, playlistB).map((track) => track.songId),
      [sharedId],
      'B 的成员与顺序不变'
    );
    assert.deepEqual(
      readRemotePlaylistSummaries(readDb).map((item) => [item.externalPlaylistId, item.trackCount]),
      [['DEL2B', 1]]
    );
  } finally {
    readDb.close();
  }
});

test('deleteRemotePlaylistRow：历史已本地化曲目、本地曲库与 song_state 保留', async () => {
  const { dir, dbPath } = await makeFixture();
  const indexer = makeIndexer(dir, dbPath);
  await indexer.index();

  const playlistId = await indexer.upsertRemotePlaylist({
    provider: 'netease',
    externalId: 'DEL3',
    name: '历史已本地化'
  });
  const downloadedId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '6301',
    title: '历史已本地化曲目',
    artists: ['X'],
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A
  });
  await indexer.finalizeRemotePlaylist(playlistId, [downloadedId]);
  await indexer.projectRemoteTrack(downloadedId);
  await indexer.markRemoteDownloaded([downloadedId], () => 'local-downloaded-1');

  const songStateBefore = readSql<{ count: number }>(dbPath, 'SELECT COUNT(*) AS count FROM song_state')[0]?.count;
  const localLyricsBefore = readSql<{ count: number }>(
    dbPath,
    "SELECT COUNT(*) AS count FROM song_lyrics WHERE song_id NOT LIKE 'remote:%'"
  )[0]?.count;

  const db = new Database(dbPath);
  try {
    const result = deleteRemotePlaylistRow(db, playlistId);
    assert.deepEqual(result, {
      deleted: true,
      removedTrackIds: [],
      retainedTrackIds: [downloadedId]
    });
  } finally {
    db.close();
  }

  const readDb = new Database(dbPath, { readonly: true });
  try {
    const record = readRemoteTrackRecord(readDb, downloadedId);
    assert.ok(record, '历史已本地化曲目的 remote_tracks 行必须保留');
    assert.equal(record?.localSongId, 'local-downloaded-1');
  } finally {
    readDb.close();
  }
  assert.equal(countRemoteLyricRows(dbPath, downloadedId), 0, '历史本地化时已退役，删除歌单也不复活');
  assert.equal(
    readSql<{ count: number }>(dbPath, 'SELECT COUNT(*) AS count FROM song_state')[0]?.count,
    songStateBefore,
    '本地 song_state 不受删除歌单影响'
  );
  assert.equal(
    readSql<{ count: number }>(dbPath, "SELECT COUNT(*) AS count FROM song_lyrics WHERE song_id NOT LIKE 'remote:%'")[0]
      ?.count,
    localLyricsBefore,
    '本地搜索语料不受删除歌单影响'
  );
});

test('deleteRemotePlaylistRow：不存在的歌单返回 deleted=false 且零写入', async () => {
  const { dir, dbPath } = await makeFixture();
  const indexer = makeIndexer(dir, dbPath);
  const playlistId = await indexer.upsertRemotePlaylist({ provider: 'netease', externalId: 'DEL4', name: '保留' });
  const trackId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '6401',
    title: '保留曲目',
    artists: ['X'],
    lyricState: 'ok',
    lyricLrc: REMOTE_LRC_A
  });
  await indexer.finalizeRemotePlaylist(playlistId, [trackId]);
  await indexer.projectRemoteTrack(trackId);

  const countsBefore = {
    playlists: readSql<{ count: number }>(dbPath, 'SELECT COUNT(*) AS count FROM remote_playlists')[0]?.count,
    tracks: readSql<{ count: number }>(dbPath, 'SELECT COUNT(*) AS count FROM remote_tracks')[0]?.count,
    memberships: readSql<{ count: number }>(dbPath, 'SELECT COUNT(*) AS count FROM remote_playlist_tracks')[0]?.count,
    lyrics: readSql<{ count: number }>(dbPath, 'SELECT COUNT(*) AS count FROM song_lyrics')[0]?.count
  };

  const db = new Database(dbPath);
  try {
    assert.deepEqual(deleteRemotePlaylistRow(db, 999_999), {
      deleted: false,
      removedTrackIds: [],
      retainedTrackIds: []
    });
  } finally {
    db.close();
  }

  const countsAfter = {
    playlists: readSql<{ count: number }>(dbPath, 'SELECT COUNT(*) AS count FROM remote_playlists')[0]?.count,
    tracks: readSql<{ count: number }>(dbPath, 'SELECT COUNT(*) AS count FROM remote_tracks')[0]?.count,
    memberships: readSql<{ count: number }>(dbPath, 'SELECT COUNT(*) AS count FROM remote_playlist_tracks')[0]?.count,
    lyrics: readSql<{ count: number }>(dbPath, 'SELECT COUNT(*) AS count FROM song_lyrics')[0]?.count
  };
  assert.deepEqual(countsAfter, countsBefore);
});
