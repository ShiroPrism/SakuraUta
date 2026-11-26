import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  YOUTUBE_EXTERNAL_SOURCE_ID,
  YOUTUBE_MEDIA_REF_PREFIX,
  formatYoutubeMediaRef,
  isExternalAudioSourceId,
  parseYoutubeMediaRef,
  youtubeAudioCacheKey
} from '../src/index.js';

test('external:youtube source_id 与 media_path 往返契约', () => {
  assert.equal(YOUTUBE_EXTERNAL_SOURCE_ID, 'external:youtube');
  assert.equal(YOUTUBE_MEDIA_REF_PREFIX, 'youtube:');

  assert.equal(isExternalAudioSourceId('external:youtube'), true);
  assert.equal(isExternalAudioSourceId(null), false);
  assert.equal(isExternalAudioSourceId(undefined), false);
  assert.equal(isExternalAudioSourceId('webdav-conn-1'), false);

  const ref = formatYoutubeMediaRef('dQw4w9WgXcQ');
  assert.equal(ref, 'youtube:dQw4w9WgXcQ');
  assert.equal(parseYoutubeMediaRef(ref), 'dQw4w9WgXcQ');
});

test('非法 YouTube videoId 与 media_path 拒绝解析', () => {
  assert.throws(() => formatYoutubeMediaRef('short'));
  assert.throws(() => formatYoutubeMediaRef('bad/char!12'));

  for (const invalid of [null, undefined, '', 'youtube:', 'youtube:short', 'youtube:too_long_1234', 'D:/music/a.mp3']) {
    assert.equal(parseYoutubeMediaRef(invalid), null);
  }
});

test('youtubeAudioCacheKey 绑定 songId 与 videoId', () => {
  const k1 = youtubeAudioCacheKey('jp/Artist - Song', 'dQw4w9WgXcQ');
  const k2 = youtubeAudioCacheKey('jp/Artist - Song', '9bZkp7q19f0');
  assert.notEqual(k1, k2);
  assert.equal(k1, 'jp/Artist - Song::yt:dQw4w9WgXcQ');
});
