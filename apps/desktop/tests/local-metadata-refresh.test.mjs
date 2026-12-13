import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { nextTick, ref } from 'vue';
import Database from 'better-sqlite3';

import { SqliteIndexer, scanSongFiles } from '@okashi/indexer';
import { StubNlpAnalyzer } from '@okashi/nlp';

import { setUiLocale } from '../src/renderer/i18n/index.ts';
import { API_BASE } from '../src/renderer/utils/apiBase.ts';
import { buildSongCoverVersion, getSongCoverUrl } from '../src/renderer/utils/coverUrl.ts';
import { useNowPlaying } from '../src/renderer/composables/useNowPlaying.ts';
import { usePlaybackQueue } from '../src/renderer/composables/usePlaybackQueue.ts';
import { libraryQueueSource } from '../src/renderer/utils/playbackQueue.ts';
import { clearPathCaches } from '../src/main/services/fileResolver.ts';
import { closeIndexReadDbs, openIndexRead } from '../src/main/services/indexDb.ts';
import { getAnalyzer, initializeServices } from '../src/main/services/searchRuntime.ts';
import { handleAllSongs, handleSongMetadata } from '../src/main/services/songLibraryService.ts';

setUiLocale('zh-CN');

function encodeSyncsafeInt(value) {
  return Buffer.from([(value >>> 21) & 0x7f, (value >>> 14) & 0x7f, (value >>> 7) & 0x7f, value & 0x7f]);
}

function buildId3v23TextFrame(frameId, text) {
  // 0x01 = UTF-16 with BOM (0xFF 0xFE little-endian)
  const textPayload = Buffer.concat([Buffer.from([0x01, 0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
  const header = Buffer.alloc(10);
  header.write(frameId, 0, 4, 'ascii');
  header.writeUInt32BE(textPayload.length, 4);
  return Buffer.concat([header, textPayload]);
}

function buildTaggedMp3({ title, artist, album }) {
  const frames = Buffer.concat([
    buildId3v23TextFrame('TIT2', title),
    buildId3v23TextFrame('TPE1', artist),
    buildId3v23TextFrame('TALB', album)
  ]);
  const id3Header = Buffer.concat([
    Buffer.from('ID3', 'ascii'),
    Buffer.from([0x03, 0x00, 0x00]),
    encodeSyncsafeInt(frames.length)
  ]);
  // Minimal MPEG-1 Layer III frame (128kbps, 44.1kHz, 417 bytes)
  const mpegFrame = Buffer.alloc(417);
  mpegFrame[0] = 0xff;
  mpegFrame[1] = 0xfb;
  mpegFrame[2] = 0x90;
  mpegFrame[3] = 0x00;
  return Buffer.concat([id3Header, frames, mpegFrame]);
}

test('buildSongCoverVersion 与 getSongCoverUrl 随修改时间与文件大小变化生成独立 URL', () => {
  assert.equal(buildSongCoverVersion(undefined, undefined), undefined);
  assert.equal(buildSongCoverVersion(0, 0), undefined);
  assert.equal(buildSongCoverVersion(1700000000123.9, 0), '1700000000123');
  assert.equal(buildSongCoverVersion(1700000000123.9, 4096), '1700000000123-4096');

  const songId = 'root:abcd1234/Artist - Song';
  assert.equal(getSongCoverUrl(songId), `${API_BASE}/api/cover-file?songId=${encodeURIComponent(songId)}`);
  assert.equal(getSongCoverUrl(songId, 0), `${API_BASE}/api/cover-file?songId=${encodeURIComponent(songId)}`);
  assert.equal(
    getSongCoverUrl(songId, '1700000000123-4096'),
    `${API_BASE}/api/cover-file?songId=${encodeURIComponent(songId)}&v=1700000000123-4096`
  );
});

test('useNowPlaying.invalidateMetadata 清空缓存、平滑刷新当前曲目且拦截陈旧响应', async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;

  let currentMeta = {
    songId: 'song-1',
    title: 'Old Title',
    artist: 'Old Artist',
    album: 'Old Album',
    hasCover: true,
    modifiedAt: 1000,
    fileSize: 2048,
    audioSource: 'local'
  };
  let releasePendingRefresh = null;
  let fetchCount = 0;

  globalThis.window = { okashi: {} };
  globalThis.fetch = () => {
    fetchCount += 1;
    if (fetchCount === 1) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ ...currentMeta })
      });
    }
    if (fetchCount === 2) {
      // 模拟失效前刚好有一笔慢请求在途（旧数据），它比失效后的新请求更晚返回
      return new Promise((resolve) => {
        releasePendingRefresh = () =>
          resolve({
            ok: true,
            status: 200,
            json: async () => ({
              songId: 'song-1',
              title: 'Stale Title',
              artist: 'Stale Artist',
              album: 'Stale Album',
              hasCover: false,
              modifiedAt: 1000,
              fileSize: 2048,
              audioSource: 'local'
            })
          });
      });
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ ...currentMeta })
    });
  };

  try {
    const playingSongId = ref('song-1');
    const nowPlaying = useNowPlaying({ playingSongId });
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(nowPlaying.nowPlayingTitle.value, 'Old Title');
    assert.equal(nowPlaying.nowPlayingArtist.value, 'Old Artist');
    assert.equal(nowPlaying.currentCoverUrl.value, `${API_BASE}/api/cover-file?songId=song-1&v=1000-2048`);

    // 切走再切回：走缓存不发请求（fetchCount 仍为 1）
    playingSongId.value = '';
    await nextTick();
    playingSongId.value = 'song-1';
    await nextTick();
    assert.equal(fetchCount, 1);

    // 触发第一次失效（请求 #2 挂起，保留当前展示不闪烁）
    nowPlaying.invalidateMetadata();
    assert.equal(nowPlaying.nowPlayingTitle.value, 'Old Title', '刷新期间不得闪回 fallback');
    assert.equal(fetchCount, 2);

    // 后端标签再次更新并触发第二次失效（请求 #3 立即返回最新结果）
    currentMeta = {
      songId: 'song-1',
      title: 'New Title',
      artist: 'New Artist',
      album: 'New Album',
      hasCover: true,
      modifiedAt: 2000,
      fileSize: 4096,
      audioSource: 'local'
    };
    nowPlaying.invalidateMetadata();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(nowPlaying.nowPlayingTitle.value, 'New Title');
    assert.equal(nowPlaying.nowPlayingArtist.value, 'New Artist');
    assert.equal(nowPlaying.currentCoverUrl.value, `${API_BASE}/api/cover-file?songId=song-1&v=2000-4096`);

    // 即使旧请求 #2 迟到返回，也不得污染缓存或覆盖当前显示
    releasePendingRefresh?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(nowPlaying.nowPlayingTitle.value, 'New Title');
    assert.equal(nowPlaying.nowPlayingArtist.value, 'New Artist');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  }
});

test('usePlaybackQueue.syncTrackMetadata 就地同步曲目队列元数据且不破坏游标与滚动世代', () => {
  const queue = usePlaybackQueue({
    getPlayingHit: () => null,
    playEntry: async () => {},
    playTrackEntry: async () => {}
  });

  queue.replaceFromTracks(
    [
      {
        mode: 'tracks',
        songId: 'song-a',
        title: 'Old A',
        artist: 'Old Artist A',
        album: 'Old Album A',
        durationSec: 210,
        modifiedAt: 1000,
        fileSize: 1024,
        mediaKind: 'audio',
        playable: true
      },
      {
        mode: 'tracks',
        songId: 'song-b',
        title: 'B',
        artist: 'Artist B',
        album: 'Album B',
        durationSec: 180,
        modifiedAt: 1000,
        fileSize: 2048,
        mediaKind: 'audio',
        playable: true
      }
    ],
    libraryQueueSource()
  );
  queue.alignCursorToSongStart('song-a', 0);
  const initialRevision = queue.queueRevision.value;

  const updated = queue.syncTrackMetadata([
    {
      songId: 'song-a',
      title: 'New A',
      artist: 'New Artist A',
      album: 'New Album A',
      duration: 0,
      modifiedAt: 2000,
      fileSize: 3072
    },
    {
      songId: 'song-b',
      title: 'B',
      artist: 'Artist B',
      album: 'Album B',
      duration: 180,
      modifiedAt: 1000,
      fileSize: 2048
    }
  ]);

  assert.equal(updated, true);
  assert.equal(queue.currentQueueIndex.value, 0);
  assert.equal(queue.queueRevision.value, initialRevision);
  assert.equal(queue.playbackQueue.value[0].mode, 'tracks');
  assert.equal(queue.playbackQueue.value[0].title, 'New A');
  assert.equal(queue.playbackQueue.value[0].artist, 'New Artist A');
  assert.equal(queue.playbackQueue.value[0].album, 'New Album A');
  assert.equal(queue.playbackQueue.value[0].durationSec, 210, '新列表 duration=0 时保留已有正数时长');
  assert.equal(queue.playbackQueue.value[0].modifiedAt, 2000);
  assert.equal(queue.playbackQueue.value[0].fileSize, 3072);

  // 再次用相同数据同步应返回 false（幂等）
  const secondUpdated = queue.syncTrackMetadata([
    {
      songId: 'song-a',
      title: 'New A',
      artist: 'New Artist A',
      album: 'New Album A',
      duration: 210,
      modifiedAt: 2000,
      fileSize: 3072
    },
    {
      songId: 'song-b',
      title: 'B',
      artist: 'Artist B',
      album: 'Album B',
      duration: 180,
      modifiedAt: 1000,
      fileSize: 2048
    }
  ]);
  assert.equal(secondUpdated, false);
});

test('主进程集成：本地音频修改标签后增量索引清空旧缓存，handleSongMetadata 实时读取新标签与版本信息', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'okashi-meta-refresh-'));
  const previousAppRoot = process.env.OKASHI_APP_ROOT;
  const dataDir = path.join(root, 'data');
  const dbPath = path.join(dataDir, 'okashi.sqlite');
  const libraryDir = path.join(root, 'music');
  const mp3Path = path.join(libraryDir, 'Track.mp3');
  const lrcPath = path.join(libraryDir, 'Track.lrc');

  try {
    await mkdir(dataDir, { recursive: true });
    await mkdir(libraryDir, { recursive: true });
    await writeFile(mp3Path, buildTaggedMp3({ title: 'Initial Title', artist: 'Initial Artist', album: 'Album 1' }));
    await writeFile(lrcPath, '[00:01.00]こんにちは\n', 'utf8');

    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [libraryDir],
      lyricsDirs: [libraryDir],
      analyzer: new StubNlpAnalyzer()
    });
    await indexer.index();

    const songId = (await scanSongFiles({ audioDirs: [libraryDir], lyricsDirs: [libraryDir] }))[0].songId;
    process.env.OKASHI_APP_ROOT = root;
    clearPathCaches();
    await initializeServices();

    // 首次读取并缓存标签
    const firstMeta = await handleSongMetadata(songId);
    assert.ok(firstMeta);
    assert.equal(firstMeta.title, 'Initial Title');
    assert.equal(firstMeta.artist, 'Initial Artist');
    assert.equal(firstMeta.album, 'Album 1');
    assert.ok((firstMeta.modifiedAt ?? 0) > 0);
    assert.ok((firstMeta.fileSize ?? 0) > 0);

    // 仅改 LRC：不应作废音频标签缓存
    await writeFile(lrcPath, '[00:01.00]おはよう\n', 'utf8');
    await indexer.index();
    const cachedRowAfterLrc = openIndexRead(dbPath)
      .prepare('SELECT meta_title, meta_artist, meta_album FROM song_state WHERE song_id = ?')
      .get(songId);
    assert.equal(cachedRowAfterLrc.meta_title, 'Initial Title');
    assert.equal(cachedRowAfterLrc.meta_artist, 'Initial Artist');
    assert.equal(cachedRowAfterLrc.meta_album, 'Album 1');

    // 修改音频标签（并推进 mtime）→ 增量索引必须清空旧 meta_*
    const beforeStat = await stat(mp3Path);
    await writeFile(
      mp3Path,
      buildTaggedMp3({ title: 'Updated Title', artist: 'Updated Artist', album: 'Updated Album' })
    );
    const nextTime = new Date(beforeStat.mtimeMs + 2000);
    await utimes(mp3Path, nextTime, nextTime);

    const summary = await indexer.index();
    assert.equal(summary.indexedSongs, 1);

    // 关闭池化只读连接（模拟或防止陈旧 WAL 视图）再检查刚被 worker 清空的列
    closeIndexReadDbs();
    const clearedRow = openIndexRead(dbPath)
      .prepare('SELECT meta_title, meta_artist, meta_album, meta_has_cover FROM song_state WHERE song_id = ?')
      .get(songId);
    assert.equal(clearedRow.meta_title, null);
    assert.equal(clearedRow.meta_artist, null);
    assert.equal(clearedRow.meta_album, null);
    assert.equal(clearedRow.meta_has_cover, 0);

    // handleSongMetadata 立即重读新标签并带回新的 modifiedAt / fileSize
    const updatedMeta = await handleSongMetadata(songId);
    assert.ok(updatedMeta);
    assert.equal(updatedMeta.title, 'Updated Title');
    assert.equal(updatedMeta.artist, 'Updated Artist');
    assert.equal(updatedMeta.album, 'Updated Album');
    assert.notEqual(updatedMeta.modifiedAt, firstMeta.modifiedAt);
    assert.notEqual(updatedMeta.fileSize, firstMeta.fileSize);

    // handleAllSongs 也应读到更新后的标签
    const allSongs = await handleAllSongs([libraryDir], [libraryDir]);
    assert.equal(allSongs.songs.length, 1);
    assert.equal(allSongs.songs[0].title, 'Updated Title');
    assert.equal(allSongs.songs[0].artist, 'Updated Artist');
    assert.equal(allSongs.songs[0].album, 'Updated Album');

    // 确认测试结束后数据库没有残留异常
    const finalDb = new Database(dbPath, { readonly: true });
    const finalRow = finalDb.prepare('SELECT meta_title FROM song_state WHERE song_id = ?').get(songId);
    finalDb.close();
    assert.equal(finalRow.meta_title, 'Updated Title');
  } finally {
    await getAnalyzer()
      ?.terminate()
      .catch(() => undefined);
    closeIndexReadDbs();
    clearPathCaches();
    if (previousAppRoot === undefined) {
      delete process.env.OKASHI_APP_ROOT;
    } else {
      process.env.OKASHI_APP_ROOT = previousAppRoot;
    }
    await rm(root, { recursive: true, force: true });
  }
});
