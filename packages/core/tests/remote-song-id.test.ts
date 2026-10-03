/**
 * 远程曲目 songId 命名空间（ADR-0042）单元测试。
 *
 * 锁住：拼接 → 判定 → 解析的往返；媒体类型推出 audio；非法形态一律 null；
 * 以及 `stripMediaPrefix` 对 `remote:` 的**刻意不改**（它只服务 `video:`）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REMOTE_SONG_ID_PREFIX,
  buildRemoteSongId,
  isRemoteSongId,
  mediaKindOfSongId,
  parseRemoteSongId,
  stripMediaPrefix
} from '../src/index.js';

test('remote: 前缀往返：拼接后判定为远程、解析还原 provider/id、kind 推出 audio', () => {
  const cases: Array<[string, string]> = [
    ['netease', '35847388'],
    ['tencent', '0039MnYb0qxYhV'],
    ['kuwo', 'MUSIC_123456'],
    // 平台 id 形态不受控：允许含 `:`，解析取第一个分隔符
    ['kugou', 'abc:def:g'],
    ['netease', '  40  ']
  ];

  for (const [provider, externalId] of cases) {
    const songId = buildRemoteSongId(provider, externalId);
    assert.equal(songId, `${REMOTE_SONG_ID_PREFIX}${provider}:${externalId}`);
    assert.equal(isRemoteSongId(songId), true, `${songId} 应判为远程曲目`);
    assert.deepEqual(parseRemoteSongId(songId), { provider, externalId }, `${songId} 应解析还原`);
    assert.equal(mediaKindOfSongId(songId), 'audio', `${songId} 应推出 audio`);
  }
});

test('非法形态：缺前缀 / 缺段 / 空段一律 null，且不判为远程', () => {
  for (const songId of [
    '',
    'remote',
    'remote:',
    'remote:netease',
    'remote:netease:',
    'remote::123',
    'Remote:netease:1',
    'video:remote:netease:1'
  ]) {
    assert.equal(isRemoteSongId(songId), songId.startsWith('remote:'), `${songId} 前缀判定`);
    assert.equal(parseRemoteSongId(songId), null, `${songId} 不应解析出结构`);
  }
});

test('stripMediaPrefix 对 remote: 原样返回（只剥离 video: 的刻意行为）', () => {
  const songId = buildRemoteSongId('netease', '123');
  assert.equal(stripMediaPrefix(songId), songId);
});

test('本地与视频 songId 不受 remote: 判定影响', () => {
  for (const songId of ['Artist - Title', 'video:some-video', '具 - 曲', '']) {
    assert.equal(isRemoteSongId(songId), false, `${songId} 不应判为远程曲目`);
    assert.equal(parseRemoteSongId(songId), null);
  }
});
