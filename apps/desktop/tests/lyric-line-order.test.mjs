/**
 * 同时间戳展示口径（ADR-0029/0033 2026-10-24 硬性规则）：
 * 第 1 条固定正文、第 2 条固定译文，不按是否含假名重排。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDisplayLyricLines } from '../src/renderer/utils/lyricLines.ts';

const line = (time, rawText) => ({ songId: 'song', time, rawText, endTime: null });

test('第 1 条正文、第 2 条译文：含假名的中文译文不抢占正文位', () => {
  const lines = buildDisplayLyricLines([
    line(45.482, '希代の鬼才の素敵なこの大・天・才！'),
    line(45.482, '绝代的鬼才的极好的我这个大・天・才！Get on!')
  ]);

  assert.equal(lines.length, 1);
  assert.equal(lines[0].rawText, '希代の鬼才の素敵なこの大・天・才！');
  assert.equal(lines[0].translationText, '绝代的鬼才的极好的我这个大・天・才！Get on!');
});

test('日文译文排在中文正文之后：位置仍是正文/译文的唯一依据', () => {
  const lines = buildDisplayLyricLines([line(1, '中文正文'), line(1, '日本語の訳')]);

  assert.equal(lines.length, 1);
  assert.equal(lines[0].rawText, '中文正文');
  assert.equal(lines[0].translationText, '日本語の訳');
});

test('单行与毫秒浮点尾差：同组仍只取第 1 条正文', () => {
  const lines = buildDisplayLyricLines([line(2, '第一条'), line(2.0004, '第二条')]);

  assert.equal(lines.length, 1);
  assert.equal(lines[0].rawText, '第一条');
  assert.equal(lines[0].translationText, '第二条');
});
