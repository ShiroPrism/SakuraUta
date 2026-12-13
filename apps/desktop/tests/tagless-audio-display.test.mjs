import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { SqliteIndexer } from '@okashi/indexer';
import { StubNlpAnalyzer } from '@okashi/nlp';

import { clearPathCaches } from '../src/main/services/fileResolver.ts';
import { closeIndexReadDbs, openIndexRead, runIndexWrite } from '../src/main/services/indexDb.ts';
import { getAnalyzer, initializeServices } from '../src/main/services/searchRuntime.ts';
import { handleAllSongs, handleSongMetadata } from '../src/main/services/songLibraryService.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');

test('BottomPlayerBar：封面底图常驻占位图标，加载成功才显图，失败卸载 img 并随 coverUrl 切换重置状态', async () => {
  const source = await readFile(path.join(RENDERER, 'components', 'navigation', 'BottomPlayerBar.vue'), 'utf8');

  assert.match(source, /<component :is="mediaKind === 'video' \? Video : Music" :size="20" \/>/);
  assert.match(source, /v-if="showCoverImage"/);
  assert.match(source, /:key="coverUrl"/);
  assert.match(source, /@load="onCoverLoad"/);
  assert.match(source, /@error="onCoverError"/);
  assert.match(
    source,
    /const showCoverImage = computed\(\(\) => Boolean\(props\.coverUrl\) && !isCoverFailed\.value\);/
  );
  assert.match(
    source,
    /watch\(\s*\(\) => props\.coverUrl,\s*\(\) => \{\s*isCoverLoaded\.value = false;\s*isCoverFailed\.value = false;\s*\}\s*\);/s
  );
});

test('无标签音频在子目录下不泄漏目录前缀，写回空标签哨兵并修正历史缓存脏行', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'okashi-tagless-audio-'));
  const previousAppRoot = process.env.OKASHI_APP_ROOT;
  const dataDir = path.join(root, 'data');
  const dbPath = path.join(dataDir, 'okashi.sqlite');
  const libraryDir = path.join(root, 'ja');
  const asmrDir = path.join(libraryDir, 'ASMR');
  const folderDashDir = path.join(libraryDir, '专辑 - 合集');

  try {
    await mkdir(dataDir, { recursive: true });
    await mkdir(asmrDir, { recursive: true });
    await mkdir(folderDashDir, { recursive: true });

    const trackName = '戦いしか知らなかった少女が感情を取り戻してきたのに';
    await writeFile(path.join(asmrDir, `${trackName}.mp3`), Buffer.from('not-a-valid-mp3-header'));
    await writeFile(path.join(asmrDir, `${trackName}.lrc`), '[00:01.00]テスト\n', 'utf8');

    const legacySameArtistName = 'ASMRLegacyTrack';
    await writeFile(path.join(asmrDir, `${legacySameArtistName}.mp3`), Buffer.from('not-a-valid-mp3-header'));
    await writeFile(path.join(asmrDir, `${legacySameArtistName}.lrc`), '[00:01.00]テスト\n', 'utf8');

    const legacyDashDirTrack = '无分隔标题';
    await writeFile(path.join(folderDashDir, `${legacyDashDirTrack}.mp3`), Buffer.from('not-a-valid-mp3-header'));
    await writeFile(path.join(folderDashDir, `${legacyDashDirTrack}.lrc`), '[00:01.00]テスト\n', 'utf8');

    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [libraryDir],
      lyricsDirs: [libraryDir],
      analyzer: new StubNlpAnalyzer()
    });
    const summary = await indexer.index();
    assert.equal(summary.indexedSongs, 3);

    process.env.OKASHI_APP_ROOT = root;
    clearPathCaches();
    await initializeServices();

    const trackSongId = openIndexRead(dbPath)
      .prepare('SELECT song_id FROM song_state WHERE song_id LIKE ?')
      .get(`%${trackName}%`).song_id;
    const legacyId = openIndexRead(dbPath)
      .prepare('SELECT song_id FROM song_state WHERE song_id LIKE ?')
      .get(`%${legacySameArtistName}%`).song_id;
    const dashDirId = openIndexRead(dbPath)
      .prepare('SELECT song_id FROM song_state WHERE song_id LIKE ?')
      .get(`%${legacyDashDirTrack}%`).song_id;
    assert.ok(trackSongId);
    assert.ok(legacyId);
    assert.ok(dashDirId);

    // 模拟旧版本已落库的脏缓存行：1) meta_title 含 ASMR/ 前缀且歌手为实名；2) 父目录含 ` - ` 被误拆成歌手
    // 提前设置非 null 的 meta_title，确保后续 handleAllSongs 只对 trackSongId 触发后台补全，不会覆盖这两条夹具。
    await runIndexWrite(dbPath, 'metadata-backfill', (db) => {
      db.prepare('UPDATE song_state SET meta_title = ?, meta_artist = ? WHERE song_id = ?').run(
        `ASMR/${legacySameArtistName}`,
        '真实声优',
        legacyId
      );
      db.prepare('UPDATE song_state SET meta_title = ?, meta_artist = ? WHERE song_id = ?').run(
        `合集/${legacyDashDirTrack}`,
        '专辑',
        dashDirId
      );
    });

    const songsResp = await handleAllSongs([libraryDir], [libraryDir]);
    const freshAsmr = songsResp.songs.find((item) => item.songId === trackSongId);
    const healedAsmr = songsResp.songs.find((item) => item.songId === legacyId);
    const healedDashDir = songsResp.songs.find((item) => item.songId === dashDirId);
    assert.ok(freshAsmr);
    assert.ok(healedAsmr);
    assert.ok(healedDashDir);
    assert.equal(freshAsmr.title, trackName);
    assert.equal(freshAsmr.artist, 'Unknown Artist');
    assert.equal(healedAsmr.title, legacySameArtistName);
    assert.equal(healedAsmr.artist, '真实声优');
    assert.equal(healedDashDir.title, legacyDashDirTrack);
    assert.equal(healedDashDir.artist, 'Unknown Artist');

    const meta = await handleSongMetadata(trackSongId);
    assert.ok(meta);
    assert.equal(meta.title, trackName);
    assert.equal(meta.artist, 'Unknown Artist');
    assert.equal('cachedTitle' in meta, false);
    assert.equal('cachedArtist' in meta, false);

    // 验证无标签音频写回的是空串 ''（表示已扫过但不覆盖回落解析），而非带路径的 fallback
    const savedRow = openIndexRead(dbPath)
      .prepare('SELECT meta_title, meta_artist FROM song_state WHERE song_id = ?')
      .get(trackSongId);
    assert.equal(savedRow.meta_title, '');
    assert.equal(savedRow.meta_artist, '');

    const healedAsmrMeta = await handleSongMetadata(legacyId);
    assert.ok(healedAsmrMeta);
    assert.equal(healedAsmrMeta.title, legacySameArtistName);
    assert.equal(healedAsmrMeta.artist, '真实声优');

    const healedDashMeta = await handleSongMetadata(dashDirId);
    assert.ok(healedDashMeta);
    assert.equal(healedDashMeta.title, legacyDashDirTrack);
    assert.equal(healedDashMeta.artist, 'Unknown Artist');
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
