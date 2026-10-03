import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTrackMatch, normalizeForMatch } from '../src/match.js';

test('normalizeForMatch：大小写/空白/标点/全角归一', () => {
  assert.equal(normalizeForMatch('Hello, World!'), 'helloworld');
  assert.equal(normalizeForMatch('Ａ Ｂ'), 'ab');
  assert.equal(normalizeForMatch('夜に 駆ける。'), '夜に駆ける');
});

test('标题完全相等即匹配', () => {
  assert.equal(isTrackMatch('夜に駆ける', 'YOASOBI', '夜に駆ける', 'YOASOBI'), true);
});

test('标题互相包含即匹配', () => {
  assert.equal(isTrackMatch('夜に駆ける', 'YOASOBI', '夜に駆ける (Remix)', 'YOASOBI'), true);
  assert.equal(isTrackMatch('夜に駆ける (Remix)', 'YOASOBI', '夜に駆ける', 'YOASOBI'), true);
});

test('任一方缺失艺人不作硬约束', () => {
  assert.equal(isTrackMatch('Song', '', 'Song', 'Someone'), true);
  assert.equal(isTrackMatch('Song', 'Someone', 'Song', ''), true);
});

test('艺人都有且不匹配则判负', () => {
  assert.equal(isTrackMatch('Song', 'Artist A', 'Song', 'Artist B'), false);
});

test('标题不同判负', () => {
  assert.equal(isTrackMatch('Song A', 'Artist', 'Song B', 'Artist'), false);
});

test('空标题判负', () => {
  assert.equal(isTrackMatch('', 'Artist', 'Song', 'Artist'), false);
  assert.equal(isTrackMatch('Song', 'Artist', '', 'Artist'), false);
});
