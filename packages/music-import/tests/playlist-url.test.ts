import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePlaylistId } from '../src/playlist-url.js';
import { ImportError } from '../src/types.js';

test('hash 路由：#/playlist?id=', () => {
  assert.equal(parsePlaylistId('https://music.163.com/#/playlist?id=123456'), '123456');
});

test('普通查询：/playlist?id=', () => {
  assert.equal(parsePlaylistId('https://music.163.com/playlist?id=987'), '987');
});

test('移动端路径：/m/playlist/<id>', () => {
  assert.equal(parsePlaylistId('https://music.163.com/m/playlist/555'), '555');
});

test('移动端查询：/m/playlist?id=', () => {
  assert.equal(parsePlaylistId('https://music.163.com/m/playlist?id=321'), '321');
});

test('y.music.163.com 形态', () => {
  assert.equal(parsePlaylistId('https://y.music.163.com/m/playlist?id=777&userid=1'), '777');
  assert.equal(parsePlaylistId('https://y.music.163.com/#/playlist?id=888'), '888');
});

test('纯数字 ID', () => {
  assert.equal(parsePlaylistId('  424242  '), '424242');
});

test('非法输入抛 bad_input', () => {
  for (const input of ['', '   ', 'hello world', 'https://example.com/foo?id=1', 'https://music.163.com/song?id=1']) {
    assert.throws(
      () => parsePlaylistId(input),
      (error: unknown) => error instanceof ImportError && error.code === 'bad_input',
      `应拒绝：${JSON.stringify(input)}`
    );
  }
});
