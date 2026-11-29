/**
 * 远程曲目的元数据 / 歌词元信息分支（`/api/song-metadata`、`/api/lyrics-metadata`，ADR-0042）
 * 离线用例：钉住底栏标题修复（不再回落 songId 原文）与命中上下文「歌词元信息」面板可用性。
 *
 * 环境无关：临时库 + `@okashi/indexer` 造数；零网络。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SqliteIndexer } from '@okashi/indexer';
import { closeIndexReadDbs } from '../src/main/services/indexDb.ts';
import { getRemoteLyricsMetadata, getRemoteSongMetadata } from '../src/main/services/remoteLibraryService.ts';

const LRC = [
  '[ti:フワフワ]',
  '[00:01.00]なんだかこころが フワフワ',
  '[00:01.00]总觉得心里轻飘飘',
  '[00:05.00]たぶんきっと フワフワ'
].join('\n');

async function makeIndexed() {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-remote-meta-'));
  const dbPath = path.join(dir, 'okashi.sqlite');
  const indexer = new SqliteIndexer({ dbPath, audioDirs: [dir] });
  await indexer.upsertRemotePlaylist({ provider: 'netease', externalId: 'PL', name: '测试' });
  const songId = await indexer.upsertRemoteTrack({
    provider: 'netease',
    externalId: '483378962',
    title: 'フワフワ',
    artists: ['佐々木李子', 'Machico'],
    album: 'わんだふるぷりきゅあ！',
    picId: 'pic-1',
    lyricState: 'ok',
    lyricLrc: LRC
  });
  return { dir, dbPath, songId };
}

test('getRemoteSongMetadata：展示元数据来自 remote_tracks（底栏/面板标题不再出现 remote: 原文）', async () => {
  const { dir, dbPath, songId } = await makeIndexed();
  try {
    const metadata = getRemoteSongMetadata(dbPath, songId);
    assert.deepEqual(metadata, {
      songId,
      title: 'フワフワ',
      artist: '佐々木李子、Machico',
      album: 'わんだふるぷりきゅあ！',
      hasCover: true
    });
    assert.equal(getRemoteSongMetadata(dbPath, 'remote:netease:not-exist'), null);
    // 本地 songId 不走本分支（返回 null 即可，由本地文件路径处理）
    assert.equal(getRemoteSongMetadata(dbPath, 'アーティスト - 曲'), null);
  } finally {
    // 池化只读句柄由 indexDb 持有（Windows 上不清会锁住临时库文件）。
    closeIndexReadDbs();
    await rm(dir, { recursive: true, force: true });
  }
});

test('getRemoteLyricsMetadata：从 lyric_lrc 现算 tags + entries（同时间戳译文合并，与本地文件同口径）', async () => {
  const { dir, dbPath, songId } = await makeIndexed();
  try {
    const metadata = getRemoteLyricsMetadata(dbPath, songId);
    assert.ok(metadata);
    assert.equal(metadata.sourcePath, '在线歌词（网易云）');
    assert.equal(metadata.sourceKind, 'online');
    assert.ok(metadata.tags.some((tag) => tag.key === 'ti' && tag.value === 'フワフワ'));

    const first = metadata.entries.find((entry) => entry.time === 1);
    assert.ok(first, '应有一行 00:01.00');
    assert.equal(first.rawText, 'なんだかこころが フワフワ');
    assert.equal(first.translationText, '总觉得心里轻飘飘', '同时间戳的译文行应被合并进译文位');

    assert.equal(getRemoteLyricsMetadata(dbPath, 'remote:netease:not-exist'), null);
  } finally {
    closeIndexReadDbs();
    await rm(dir, { recursive: true, force: true });
  }
});
