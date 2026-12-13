import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildScopedAudioSongId,
  isScopedAudioSongId,
  parseSongIdFallback,
  stripAudioRootPrefix
} from '../src/index.js';

test('parseSongIdFallback splits Artist - Title and keeps extra separators in title', () => {
  assert.deepEqual(parseSongIdFallback('YOASOBI - 夜に駆ける'), {
    artist: 'YOASOBI',
    title: '夜に駆ける'
  });
  assert.deepEqual(parseSongIdFallback('Artist - Part1 - Part2'), {
    artist: 'Artist',
    title: 'Part1 - Part2'
  });
});

test('parseSongIdFallback uses basename when directory prefix exists and basename contains separator', () => {
  assert.deepEqual(parseSongIdFallback('导入/网易云 - 歌单名/歌手 - 标题'), {
    artist: '歌手',
    title: '标题'
  });
  assert.deepEqual(parseSongIdFallback('专辑 - 合集/无分隔标题'), {
    artist: 'Unknown Artist',
    title: '无分隔标题'
  });
});

test('parseSongIdFallback supports configurable unknownArtist fallback', () => {
  assert.deepEqual(parseSongIdFallback('Instrumental'), {
    artist: 'Unknown Artist',
    title: 'Instrumental'
  });
  assert.deepEqual(parseSongIdFallback('Instrumental', { unknownArtist: '-' }), {
    artist: '-',
    title: 'Instrumental'
  });
  assert.deepEqual(parseSongIdFallback(' - TitleOnly', { unknownArtist: '-' }), {
    artist: '-',
    title: 'TitleOnly'
  });
  assert.deepEqual(parseSongIdFallback('- TitleOnly', { unknownArtist: '-' }), {
    artist: '-',
    title: '- TitleOnly'
  });
});

test('root-scoped audio songId helpers and parseSongIdFallback stripping', () => {
  const scoped = buildScopedAudioSongId('a1b2c3d4', 'ASMR/Track01');
  assert.equal(scoped, 'root:a1b2c3d4/ASMR/Track01');
  assert.equal(isScopedAudioSongId(scoped), true);
  assert.equal(isScopedAudioSongId('Artist - Title'), false);
  assert.equal(isScopedAudioSongId('root:short/Song'), false);
  assert.equal(stripAudioRootPrefix(scoped), 'ASMR/Track01');
  assert.equal(stripAudioRootPrefix('Artist - Title'), 'Artist - Title');

  assert.deepEqual(parseSongIdFallback(scoped), {
    artist: 'Unknown Artist',
    title: 'Track01'
  });
  assert.deepEqual(parseSongIdFallback(buildScopedAudioSongId('a1b2c3d4', 'ASMR/Sub/戦いしか知らなかった少女')), {
    artist: 'Unknown Artist',
    title: '戦いしか知らなかった少女'
  });
  assert.deepEqual(parseSongIdFallback('ASMR\\Sub\\Track02'), {
    artist: 'Unknown Artist',
    title: 'Track02'
  });
  assert.deepEqual(parseSongIdFallback(buildScopedAudioSongId('0123abcd', '13.3g - 潜在的なアイ')), {
    artist: '13.3g',
    title: '潜在的なアイ'
  });
  assert.deepEqual(parseSongIdFallback(buildScopedAudioSongId('0123abcd', 'Sub/Artist - Title')), {
    artist: 'Artist',
    title: 'Title'
  });
});
