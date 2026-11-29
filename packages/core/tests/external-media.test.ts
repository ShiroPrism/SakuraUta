import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MULTI_EXTERNAL_SOURCE_ID,
  NETEASE_EXTERNAL_SOURCE_ID,
  NETEASE_MEDIA_REF_PREFIX,
  YOUTUBE_EXTERNAL_SOURCE_ID,
  YOUTUBE_MEDIA_REF_PREFIX,
  audioSourceKindFromSourceId,
  externalAudioCacheKey,
  externalSourceIdFromRef,
  formatCanonicalNeteaseSongUrl,
  formatCanonicalYoutubeUrl,
  formatExternalMediaRef,
  formatYoutubeMediaRef,
  isExternalAudioSourceId,
  normalizeNeteaseSongId,
  parseExternalMediaRef,
  parseYoutubeMediaRef,
  resolveDefaultExternalAudioPreference,
  youtubeAudioCacheKey
} from '../src/index.js';

test('external source_id 判别与 AudioSourceKind 映射', () => {
  assert.equal(YOUTUBE_EXTERNAL_SOURCE_ID, 'external:youtube');
  assert.equal(NETEASE_EXTERNAL_SOURCE_ID, 'external:netease');
  assert.equal(MULTI_EXTERNAL_SOURCE_ID, 'external:multi');
  assert.equal(YOUTUBE_MEDIA_REF_PREFIX, 'youtube:');
  assert.equal(NETEASE_MEDIA_REF_PREFIX, 'netease:');

  assert.equal(isExternalAudioSourceId('external:youtube'), true);
  assert.equal(isExternalAudioSourceId('external:netease'), true);
  assert.equal(isExternalAudioSourceId('external:multi'), true);
  assert.equal(isExternalAudioSourceId(null), false);
  assert.equal(isExternalAudioSourceId(undefined), false);
  assert.equal(isExternalAudioSourceId('webdav-conn-1'), false);

  assert.equal(audioSourceKindFromSourceId('external:youtube'), 'youtube');
  assert.equal(audioSourceKindFromSourceId('external:netease'), 'netease');
  assert.equal(audioSourceKindFromSourceId('external:multi'), 'external');
  assert.equal(audioSourceKindFromSourceId(null), 'local');
  assert.equal(audioSourceKindFromSourceId('webdav-conn-1'), 'local');

  assert.equal(externalSourceIdFromRef({ netease: [], youtube: ['dQw4w9WgXcQ'] }), 'external:youtube');
  assert.equal(externalSourceIdFromRef({ netease: ['2139365702'], youtube: [] }), 'external:netease');
  assert.equal(externalSourceIdFromRef({ netease: ['2139365702'], youtube: ['dQw4w9WgXcQ'] }), 'external:multi');
  assert.equal(externalSourceIdFromRef({ netease: [], youtube: [] }), null);
});

test('normalizeNeteaseSongId 与规范 URL 格式化', () => {
  assert.equal(normalizeNeteaseSongId('2139365702'), '2139365702');
  assert.equal(normalizeNeteaseSongId('https://music.163.com/song?id=2139365702'), '2139365702');
  assert.equal(normalizeNeteaseSongId('https://music.163.com/#/song?id=2139365702&userid=1'), '2139365702');
  assert.equal(normalizeNeteaseSongId('https://music.163.com/m/song?id=2139365702'), '2139365702');
  assert.equal(normalizeNeteaseSongId('https://y.music.163.com/m/song?id=2139365702'), '2139365702');
  assert.equal(normalizeNeteaseSongId('https://y.music.163.com/m/song/2139365702/'), '2139365702');
  assert.equal(normalizeNeteaseSongId('music.163.com/song?id=2139365702'), '2139365702');

  for (const invalid of [
    '',
    '0',
    '-100',
    'abc',
    'https://music.163.com/playlist?id=2139365702',
    'https://music.163.com/#/playlist?id=2139365702',
    'https://example.com/song?id=2139365702',
    'https://youtu.be/dQw4w9WgXcQ'
  ]) {
    assert.equal(normalizeNeteaseSongId(invalid), null);
  }

  assert.equal(formatCanonicalNeteaseSongUrl('2139365702'), 'https://music.163.com/song?id=2139365702');
  assert.equal(formatCanonicalYoutubeUrl('dQw4w9WgXcQ'), 'https://youtu.be/dQw4w9WgXcQ');
});

test('多平台 media_path 格式化与解析往返（含单平台兼容与去重）', () => {
  const ytRef = formatYoutubeMediaRef('dQw4w9WgXcQ');
  assert.equal(ytRef, 'youtube:dQw4w9WgXcQ');
  assert.equal(parseYoutubeMediaRef(ytRef), 'dQw4w9WgXcQ');
  assert.deepEqual(parseExternalMediaRef(ytRef), { netease: [], youtube: ['dQw4w9WgXcQ'] });

  const multiRef = formatExternalMediaRef({
    netease: ['2139365702', '12345', '2139365702'],
    youtube: ['dQw4w9WgXcQ', '9bZkp7q19f0', 'dQw4w9WgXcQ']
  });
  assert.equal(multiRef, 'netease:2139365702,12345;youtube:dQw4w9WgXcQ,9bZkp7q19f0');
  assert.deepEqual(parseExternalMediaRef(multiRef), {
    netease: ['2139365702', '12345'],
    youtube: ['dQw4w9WgXcQ', '9bZkp7q19f0']
  });
  assert.equal(parseYoutubeMediaRef(multiRef), 'dQw4w9WgXcQ');
});

test('非法外链 ID 与 media_path 拒绝解析', () => {
  assert.throws(() => formatYoutubeMediaRef('short'));
  assert.throws(() => formatYoutubeMediaRef('bad/char!12'));
  assert.throws(() => formatExternalMediaRef({ netease: [], youtube: [] }));
  assert.throws(() => formatExternalMediaRef({ netease: ['not-digits'], youtube: [] }));

  for (const invalid of [
    null,
    undefined,
    '',
    'youtube:',
    'youtube:short',
    'youtube:too_long_1234',
    'netease:abc',
    'spotify:123',
    'D:/music/a.mp3'
  ]) {
    assert.equal(parseYoutubeMediaRef(invalid), null);
    assert.equal(parseExternalMediaRef(invalid), null);
  }
});

test('externalAudioCacheKey 与默认首选平台地区判定', () => {
  const yt = externalAudioCacheKey('jp/Artist - Song', 'youtube', 'dQw4w9WgXcQ');
  const ncm = externalAudioCacheKey('jp/Artist - Song', 'netease', '2139365702');
  assert.equal(yt, youtubeAudioCacheKey('jp/Artist - Song', 'dQw4w9WgXcQ'));
  assert.equal(yt, 'jp/Artist - Song::yt:dQw4w9WgXcQ');
  assert.equal(ncm, 'jp/Artist - Song::ncm:2139365702');
  assert.notEqual(yt, ncm);

  assert.equal(resolveDefaultExternalAudioPreference('zh-CN'), 'netease');
  assert.equal(resolveDefaultExternalAudioPreference('zh_CN'), 'netease');
  assert.equal(resolveDefaultExternalAudioPreference('zh-Hans-CN'), 'netease');
  assert.equal(resolveDefaultExternalAudioPreference('zh-TW'), 'youtube');
  assert.equal(resolveDefaultExternalAudioPreference('zh-HK'), 'youtube');
  assert.equal(resolveDefaultExternalAudioPreference('ja-JP'), 'youtube');
  assert.equal(resolveDefaultExternalAudioPreference('en-US'), 'youtube');
  assert.equal(resolveDefaultExternalAudioPreference(undefined), 'youtube');
});
