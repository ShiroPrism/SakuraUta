import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLrcLine, parseLrcWithStats } from '../src/index.js';

test('标准时间戳：分秒 + 两位小数', () => {
  const line = parseLrcLine('[00:01.50]歌詞', 's1');
  assert.ok(line);
  assert.equal(line.time, 1.5);
  assert.equal(line.rawText, '歌詞');
  assert.equal(line.songId, 's1');
});

test('一位小数按百倍毫秒补齐（padEnd 语义）', () => {
  const line = parseLrcLine('[00:01.5]歌詞', 's1');
  assert.ok(line);
  assert.equal(line.time, 1.5, '.5 应解析为 500ms 而非 5ms');
});

test('三位小数直接取用', () => {
  const line = parseLrcLine('[01:02.345]歌詞', 's1');
  assert.ok(line);
  assert.equal(line.time, 62.345);
});

test('无小数段时间戳', () => {
  const line = parseLrcLine('[02:03]歌詞', 's1');
  assert.ok(line);
  assert.equal(line.time, 123);
});

test('时间戳后无空格也能解析', () => {
  const line = parseLrcLine('[00:00.10]紧贴文本', 's1');
  assert.ok(line);
  assert.equal(line.rawText, '紧贴文本');
});

test('空歌词行的时间戳仍有效（间奏行）', () => {
  const line = parseLrcLine('[00:10.00]', 's1');
  assert.ok(line);
  assert.equal(line.rawText, '');
});

test('非法行返回 null', () => {
  assert.equal(parseLrcLine('没有时间戳的行', 's1'), null);
  assert.equal(parseLrcLine('[abc]坏时间戳', 's1'), null);
});

test('元数据标签不被解析为歌词行', () => {
  assert.equal(parseLrcLine('[ar:歌手名]', 's1'), null);
  assert.equal(parseLrcLine('[ti:曲名]', 's1'), null);
});

test('parseLrcWithStats：CRLF、空行、非法行计数、重复时间戳保留', () => {
  const content = [
    '[ar:歌手]', // 元数据 → 计入 invalid（当前语义：非时间戳非空行均计 invalid）
    '[00:01.00]一行目',
    '', // 空行 → 不计 invalid
    '[00:02.00]二行目',
    '[00:02.00]重复时间戳行', // 解析器保留，去重责任在索引层
    '坏行'
  ].join('\r\n');

  const result = parseLrcWithStats(content, 's1');
  assert.equal(result.lines.length, 3);
  assert.equal(result.invalidLineCount, 2, '元数据标签与坏行各计一次');
  assert.deepEqual(
    result.lines.map((line) => line.time),
    [1, 2, 2]
  );
});

test('parseLrcWithStats：纯空内容零行零错', () => {
  const result = parseLrcWithStats('', 's1');
  assert.equal(result.lines.length, 0);
  assert.equal(result.invalidLineCount, 0);
});
