import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FILE_NAME_LENGTH,
  UNKNOWN_NAME,
  buildPlaylistDirName,
  buildTrackBase,
  buildTrackFileName,
  numberedFileName,
  sanitizeSegment
} from '../src/naming.js';

test('sanitizeSegment：Windows 非法字符替换为下划线', () => {
  assert.equal(sanitizeSegment('a<b>c:d"e/f\\g|h?i*j'), 'a_b_c_d_e_f_g_h_i_j');
});

test('sanitizeSegment：去控制字符、折叠空白', () => {
  assert.equal(sanitizeSegment('a\u0000b\tc   d'), 'ab c d');
});

test('sanitizeSegment：去结尾点与空格', () => {
  assert.equal(sanitizeSegment('name... '), 'name');
  assert.equal(sanitizeSegment('name . . '), 'name');
});

test('sanitizeSegment：空串回落 Unknown', () => {
  assert.equal(sanitizeSegment(''), UNKNOWN_NAME);
  assert.equal(sanitizeSegment('   '), UNKNOWN_NAME);
});

test('buildTrackBase：多艺人以 、 连接', () => {
  assert.equal(buildTrackBase(['A', 'B'], 'T'), 'A、B - T');
});

test('buildTrackBase：空标题回落 Unknown', () => {
  assert.equal(buildTrackBase(['A'], ''), 'A - Unknown');
  assert.equal(buildTrackBase([], 'T'), 'Unknown - T');
});

test('buildTrackFileName：超长截断至 120 且保留扩展名', () => {
  const long = 'あ'.repeat(300);
  const fileName = buildTrackFileName(['Artist'], long, '.mp3');
  assert.ok(fileName.length <= MAX_FILE_NAME_LENGTH, `实际长度 ${fileName.length}`);
  assert.ok(fileName.endsWith('.mp3'));
});

test('numberedFileName：扩展名前插入序号', () => {
  assert.equal(numberedFileName('A - T.mp3', 2), 'A - T (2).mp3');
  assert.equal(numberedFileName('A - T.mp3', 3), 'A - T (3).mp3');
});

test('buildPlaylistDirName：平台展示名 + 清洗后的歌单名', () => {
  assert.equal(buildPlaylistDirName('网易云', 'my/list'), '网易云 - my_list');
  assert.equal(buildPlaylistDirName('网易云', ''), '网易云 - Unknown');
});
