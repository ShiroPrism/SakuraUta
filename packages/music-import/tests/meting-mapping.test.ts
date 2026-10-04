/**
 * 钉住 Meting 格式化输出的映射口径（真实网络回归抓到的缺陷）：
 * netease/kuwo 的 `id` / `url_id` / `lyric_id` 是**数字**，必须接受 number|string；
 * 只认字符串时全部曲目会被判空丢弃（playlist 拉回 200 首、wrapper 输出 0 首）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { mapFormattedTrack, parsePlaylistMeta } from '../src/providers/meting.js';

test('数字 id / url_id / lyric_id 被接受并转成字符串（netease 真实形态）', () => {
  const track = mapFormattedTrack(
    { id: 347230, name: '海阔天空', artist: ['Beyond'], album: '乐与怒', url_id: 347230, lyric_id: 347230 },
    'netease'
  );
  assert.ok(track);
  assert.equal(track.id, '347230');
  assert.equal(track.urlId, '347230');
  assert.equal(track.lyricId, '347230');
  assert.equal(track.title, '海阔天空');
  assert.deepEqual(track.artists, ['Beyond']);
  assert.equal(track.album, '乐与怒');
});

test('字符串 id 同样被接受（其它平台形态）', () => {
  const track = mapFormattedTrack({ id: 'abc123', name: 'Song', artist: [] }, 'kuwo');
  assert.ok(track);
  assert.equal(track.id, 'abc123');
  assert.equal(track.urlId, undefined);
  assert.equal(track.lyricId, undefined);
});

test('缺 id 或缺标题 → 丢弃（不静默造条）', () => {
  assert.equal(mapFormattedTrack({ name: '无 id' }, 'netease'), null);
  assert.equal(mapFormattedTrack({ id: 1 }, 'netease'), null);
  assert.equal(mapFormattedTrack(null, 'netease'), null);
  assert.equal(mapFormattedTrack('not-an-object', 'netease'), null);
});

test('artist 非数组 / 混入非字符串 → 过滤为空数组或纯字符串项', () => {
  const track = mapFormattedTrack({ id: 9, name: 'X', artist: ['A', 3, null, 'B'] }, 'netease');
  assert.ok(track);
  assert.deepEqual(track.artists, ['A', 'B']);
  const none = mapFormattedTrack({ id: 9, name: 'X', artist: 'A' }, 'netease');
  assert.ok(none);
  assert.deepEqual(none.artists, []);
});

test('parsePlaylistMeta：从 raw 读逐曲时长（dt）与可取源标记；无 raw 时都为空', () => {
  const raw = JSON.stringify({
    privileges: [{ id: 1, fee: 1 }],
    playlist: {
      name: '测试歌单',
      coverImgUrl: 'https://cover',
      tracks: [
        { id: 1, fee: 1, dt: 249906 },
        { id: 2, fee: 0, dt: 180000 },
        { id: 3, fee: 0, dt: 0 }
      ]
    }
  });
  const meta = parsePlaylistMeta(raw);
  assert.equal(meta.name, '测试歌单');
  assert.equal(meta.coverUrl, 'https://cover');
  assert.equal(meta.durations.get('1'), 249906);
  assert.equal(meta.durations.get('2'), 180000);
  assert.equal(meta.durations.get('3'), undefined, 'dt=0 不登记（未知不写成 0）');
  assert.equal(meta.playability.get('1')?.playable, false);
  assert.equal(meta.playability.get('1')?.reason, 'vip');
  assert.equal(meta.playability.get('2')?.playable, true);

  const empty = parsePlaylistMeta(null);
  assert.equal(empty.name, '');
  assert.equal(empty.durations.size, 0);
  assert.equal(empty.playability.size, 0);
});
