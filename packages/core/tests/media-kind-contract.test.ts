/**
 * 媒体类型契约（ADR-0027 / ADR-0030 N8）单元测试。
 *
 * 本文件是**批次 B（schema 标识符改名）的安全网**，锁住两件与列名无关、因而在改名中
 * 不应发生任何变化的行为：
 *   1. `video:` 前缀的往返（拼接 → 判定 → 剥离 → 还原）；
 *   2. `MEDIA_KINDS` 与 `MediaKind` 的取值域一致（枚举只有一个真源）。
 *
 * 若批次 B 之后这里失败，说明改名动到了 songId 命名空间或枚举取值域 —— 那不是「命名问题」，
 * 而是行为回归，必须先查这里的断言而不是去改断言。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MEDIA_KINDS,
  VIDEO_SONG_ID_PREFIX,
  buildScopedAudioSongId,
  isMediaKind,
  isVideoSongId,
  mediaKindOfSongId,
  stripMediaPrefix
} from '../src/index.js';

test('video: 前缀往返：拼接后判定为视频、剥离后还原、kind 推出 video', () => {
  for (const raw of [
    'Artist - Title',
    '[Nekomoe kissaten][Kamiina Botan][01][1080p][JPSC]',
    '',
    '  spaced  ',
    'another:colon'
  ]) {
    const songId = VIDEO_SONG_ID_PREFIX + raw;
    assert.equal(isVideoSongId(songId), true, `${songId} 应判为视频条目`);
    assert.equal(stripMediaPrefix(songId), raw, `${songId} 剥离后应还原为原文`);
    assert.equal(mediaKindOfSongId(songId), 'video', `${songId} 应推出 video`);
  }
});

test('无前缀 songId 不受影响：判定为音频、原样返回、kind 推出 audio', () => {
  for (const songId of ['Artist - Title', '', 'video-ish but no colon suffix', 'VIDEO:upper']) {
    assert.equal(isVideoSongId(songId), false, `${songId} 不应判为视频条目`);
    assert.equal(stripMediaPrefix(songId), songId, `${songId} 应原样返回`);
    assert.equal(mediaKindOfSongId(songId), 'audio', `${songId} 应推出 audio`);
  }
});

test('前缀剥离幂等：双重剥离不再改变结果，且兼容 root-scoped 音频 songId', () => {
  const songId = VIDEO_SONG_ID_PREFIX + 'Artist - Title';
  const once = stripMediaPrefix(songId);
  assert.equal(stripMediaPrefix(once), once);

  const scopedAudio = buildScopedAudioSongId('deadbeef', 'Folder/Artist - Title');
  assert.equal(mediaKindOfSongId(scopedAudio), 'audio');
  assert.equal(stripMediaPrefix(scopedAudio), 'Folder/Artist - Title');
  assert.equal(stripMediaPrefix(stripMediaPrefix(scopedAudio)), 'Folder/Artist - Title');
});

test('MEDIA_KINDS 与 MediaKind 取值域一致', () => {
  for (const kind of MEDIA_KINDS) {
    assert.equal(isMediaKind(kind), true, `${kind} 应被 isMediaKind 接受`);
  }
  // 集合元素与类型取值域双向覆盖：数量固定为 2，且音频/视频各一
  assert.equal(MEDIA_KINDS.length, 2);
  assert.deepEqual([...MEDIA_KINDS].sort(), ['audio', 'video']);
});

test('isMediaKind 拒绝非媒体类型取值（含扫描期的 jobKind 取值）', () => {
  // 'lrc' / 'subtitle' 属 StatJob.jobKind 的取值域，**不是** MediaKind —— 防后人合并两者
  for (const value of ['subtitle', 'lrc', 'audio ', 'VIDEO', '', null, undefined, 1, {}, [], true]) {
    assert.equal(isMediaKind(value), false, `${JSON.stringify(value)} 不应被 isMediaKind 接受`);
  }
});
