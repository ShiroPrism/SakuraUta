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

test('标题前缀命中（feat. / Remix 等后缀式变体）', () => {
  assert.equal(isTrackMatch('夜に駆ける', 'YOASOBI', '夜に駆ける (Remix)', 'YOASOBI'), true);
  assert.equal(isTrackMatch('夜に駆ける (Remix)', 'YOASOBI', '夜に駆ける', 'YOASOBI'), true);
});

test('ADR-0043：任一方缺失艺人判负（原「缺失即放行」是假阳性主要来源）', () => {
  assert.equal(isTrackMatch('Song', '', 'Song', 'Someone'), false);
  assert.equal(isTrackMatch('Song', 'Someone', 'Song', ''), false);
  assert.equal(isTrackMatch('Song', '', 'Song', ''), false);
});

test('ADR-0043：同曲不同歌手不再误命中（原双向 includes 会误判）', () => {
  assert.equal(isTrackMatch('Peaky Peaky', 'artist', 'Peaky Peaky', 'otherartist'), false);
});

test('ADR-0043：副歌串 / tag / 乐器版前缀不再命中', () => {
  // 这些在收紧前全部为 true（实测回归样本）
  assert.equal(isTrackMatch('Peaky Peaky', 'Leo/need', '感谢祭day2 peaky peaky', 'X'), false);
  assert.equal(isTrackMatch('Peaky Peaky', 'Leo/need', '【shsk】peakypeaky', 'X'), false);
  assert.equal(isTrackMatch('Peaky Peaky', 'Leo/need', '最頂点Peaky&Peaky!!', 'X'), false);
});

test('ADR-0043：艺人括号后缀变体仍命中（Artist vs Artist (Band)）', () => {
  assert.equal(isTrackMatch('Song', 'Artist', 'Song', 'Artist (Band)'), true);
  assert.equal(isTrackMatch('Song', 'Artist (Band)', 'Song', 'Artist'), true);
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
