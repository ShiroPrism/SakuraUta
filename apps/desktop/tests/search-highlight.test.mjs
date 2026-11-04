/**
 * 原文命中高亮分段（ADR-0054）：UTF-16 范围、多出现、越界/重叠防御。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHighlightSegments } from '../src/renderer/utils/searchHighlight.ts';

test('无 matches：整段未命中', () => {
  assert.deepEqual(buildHighlightSegments('君の名前', []), [{ text: '君の名前', matched: false }]);
  assert.deepEqual(buildHighlightSegments('', []), []);
});

test('单段 / 多段命中按原文切片', () => {
  assert.deepEqual(buildHighlightSegments('君の名前を呼ぶ', [{ start: 0, end: 4 }]), [
    { text: '君の名前', matched: true },
    { text: 'を呼ぶ', matched: false }
  ]);
  assert.deepEqual(
    buildHighlightSegments('abcabc', [
      { start: 0, end: 3 },
      { start: 3, end: 6 }
    ]),
    [
      { text: 'abc', matched: true },
      { text: 'abc', matched: true }
    ]
  );
});

test('emoji / astral 字符按 UTF-16 切片', () => {
  assert.deepEqual(buildHighlightSegments('A😀B', [{ start: 1, end: 3 }]), [
    { text: 'A', matched: false },
    { text: '😀', matched: true },
    { text: 'B', matched: false }
  ]);
});

test('越界 / 重叠 / 空范围被过滤或裁剪，不抛错', () => {
  assert.deepEqual(buildHighlightSegments('abc', [{ start: 2, end: 99 }]), [
    { text: 'ab', matched: false },
    { text: 'c', matched: true }
  ]);
  assert.deepEqual(
    buildHighlightSegments('abcdef', [
      { start: 1, end: 4 },
      { start: 2, end: 5 }
    ]),
    [
      { text: 'a', matched: false },
      { text: 'bcd', matched: true },
      { text: 'ef', matched: false }
    ]
  );
  assert.deepEqual(buildHighlightSegments('abc', [{ start: 9, end: 12 }]), [{ text: 'abc', matched: false }]);
});
