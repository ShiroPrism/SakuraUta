import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSongIdFallback } from '../src/index.js';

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
    artist: '专辑',
    title: '合集/无分隔标题'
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
