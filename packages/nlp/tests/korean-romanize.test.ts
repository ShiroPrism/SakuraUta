import test from 'node:test';
import assert from 'node:assert/strict';
import { buildKoreanPerTokenRomajiText, romanizeKorean } from '../src/index.js';

test('romanizeKorean：标准 Revised Romanization（含连音、鼻音化与流音化）', () => {
  assert.equal(romanizeKorean('오늘은 전할래'), 'oneureun jeonhallae');
  assert.equal(romanizeKorean('만났습니다'), 'mannatseumnida');
  assert.equal(romanizeKorean('만났어요'), 'mannasseoyo');
  assert.equal(romanizeKorean('좋아'), 'joa');
  assert.equal(romanizeKorean('사랑했어요'), 'saranghaesseoyo');
  assert.equal(romanizeKorean('hello'), undefined);
  assert.equal(romanizeKorean(''), undefined);
});

test('buildKoreanPerTokenRomajiText：逐词转写并跳过标点', () => {
  assert.equal(
    buildKoreanPerTokenRomajiText([{ surface: '오늘' }, { surface: '은' }, { surface: '전할래' }, { surface: '!' }]),
    'oneul eun jeonhallae'
  );
  assert.equal(buildKoreanPerTokenRomajiText([{ surface: '오늘' }, { surface: 'logic' }]), 'oneul logic');
});
