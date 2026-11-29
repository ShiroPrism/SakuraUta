import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyLrcTimelineEdit, normalizeYoutubeVideoId } from '../src/index.js';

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

test('lrc-timeline-editor：整体偏移与单行编辑保持普通元数据标签', () => {
  const original = Buffer.from('[ti:Test]\r\n[ar:Artist]\r\n[00:01.00]一行目\r\n', 'utf8');
  const editedGlobal = applyLrcTimelineEdit(original, { globalDeltaMs: 1500 });
  assert.equal(editedGlobal.toString('utf8'), '[ti:Test]\r\n[ar:Artist]\r\n[00:02.50]一行目\r\n');

  const editedLine = applyLrcTimelineEdit(editedGlobal, {
    lineEdits: [{ group: [{ lineIndex: 2, tokenIndex: 0 }], targetTimeMs: 4000 }]
  });
  assert.equal(editedLine.toString('utf8'), '[ti:Test]\r\n[ar:Artist]\r\n[00:04.00]一行目\r\n');
});
