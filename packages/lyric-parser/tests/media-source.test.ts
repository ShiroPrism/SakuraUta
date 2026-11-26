import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyLrcTimelineEdit, extractLrcMediaSource, normalizeYoutubeVideoId } from '../src/index.js';

test('normalizeYoutubeVideoId：支持标准链接、短链、YTM、Shorts、无协议链接与裸 ID', () => {
  const expected = 'dQw4w9WgXcQ';
  const cases = [
    expected,
    `https://www.youtube.com/watch?v=${expected}&list=PL123&t=42s`,
    `https://youtube.com/watch?v=${expected}`,
    `https://m.youtube.com/watch?v=${expected}&feature=share`,
    `https://music.youtube.com/watch?v=${expected}&si=abcdef`,
    `https://youtu.be/${expected}?si=xyz&t=10`,
    `https://www.youtube.com/shorts/${expected}?feature=share`,
    `https://www.youtube.com/embed/${expected}`,
    `youtube.com/watch?v=${expected}`,
    `youtu.be/${expected}`,
    `"https://youtu.be/${expected}"`
  ];

  for (const input of cases) {
    assert.equal(normalizeYoutubeVideoId(input), expected, `${input} 应归一化为 ${expected}`);
  }
});

test('normalizeYoutubeVideoId：拒绝非 YouTube 域名、缺 ID 或非法字符', () => {
  const invalidCases = [
    '',
    '   ',
    'too_short',
    'too_long_video_id',
    'https://www.bilibili.com/video/BV1xx411c7mD',
    'https://evil-youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/watch?list=PL123',
    'https://youtu.be/',
    'https://www.youtube.com/channel/UC12345678901'
  ];

  for (const input of invalidCases) {
    assert.equal(normalizeYoutubeVideoId(input), null, `${input} 应判为非法`);
  }
});

test('extractLrcMediaSource：支持 [yt:] 与 [youtube:] 大小写不敏感、多标签取首个合法值、处理 BOM', () => {
  const content = [
    '\uFEFF[ti:测试曲目]',
    '[YT:https://music.youtube.com/watch?v=9bZkp7q19f0&si=abc]',
    '[youtube:dQw4w9WgXcQ]',
    '[00:01.00]歌詞'
  ].join('\r\n');

  const result = extractLrcMediaSource(content);
  assert.deepEqual(result, {
    source: {
      provider: 'youtube',
      videoId: '9bZkp7q19f0',
      rawValue: 'https://music.youtube.com/watch?v=9bZkp7q19f0&si=abc',
      tagKey: 'yt'
    },
    invalidValues: []
  });
});

test('extractLrcMediaSource：前置非法标签时记录 invalidValues 并回退到后续合法标签', () => {
  const content = ['[yt:not-valid]', '[YouTube:https://youtu.be/dQw4w9WgXcQ]', '[00:05.00]行'].join('\n');
  const result = extractLrcMediaSource(content);
  assert.equal(result.source?.videoId, 'dQw4w9WgXcQ');
  assert.equal(result.source?.tagKey, 'youtube');
  assert.deepEqual(result.invalidValues, ['not-valid']);
});

test('extractLrcMediaSource：仅有非法标签时返回 source=null 且保留 invalidValues', () => {
  const content = ['[yt:https://bilibili.com/video/123]', '[youtube:]', '[00:01.00]歌詞'].join('\n');
  const result = extractLrcMediaSource(content);
  assert.equal(result.source, null);
  assert.deepEqual(result.invalidValues, ['https://bilibili.com/video/123', '']);
});

test('lrc-timeline-editor：整体偏移与单行编辑均原样保留 [yt:...] 元数据标签', () => {
  const original = Buffer.from(
    '[ti:Test]\r\n[yt:https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5]\r\n[00:01.00]一行目\r\n',
    'utf8'
  );
  const editedGlobal = applyLrcTimelineEdit(original, { globalDeltaMs: 1500 });
  assert.equal(
    editedGlobal.toString('utf8'),
    '[ti:Test]\r\n[yt:https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5]\r\n[00:02.50]一行目\r\n'
  );

  const editedLine = applyLrcTimelineEdit(editedGlobal, {
    lineEdits: [{ group: [{ lineIndex: 2, tokenIndex: 0 }], targetTimeMs: 4000 }]
  });
  assert.equal(
    editedLine.toString('utf8'),
    '[ti:Test]\r\n[yt:https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5]\r\n[00:04.00]一行目\r\n'
  );
});
