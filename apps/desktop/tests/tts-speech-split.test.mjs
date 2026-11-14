/**
 * TTS 朗读队列切块（ADR-0037 决策 7）：超长单行按共享上限拆分，界面仍视为同一行。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitSpeechText } from '../src/renderer/composables/useTtsPlayer.ts';
import { TTS_MAX_SPEAK_TEXT_LENGTH } from '../src/shared/types/tts.ts';

test('不超过上限的文本原样返回（含恰好等于上限）', () => {
  assert.deepEqual(splitSpeechText('いつかあなたの隣で'), ['いつかあなたの隣で']);
  const exact = 'あ'.repeat(TTS_MAX_SPEAK_TEXT_LENGTH);
  assert.deepEqual(splitSpeechText(exact), [exact]);
});

test('超长文本切块后每块不超过上限，且不丢字符', () => {
  const text = 'あ'.repeat(TTS_MAX_SPEAK_TEXT_LENGTH * 3 + 17);
  const chunks = splitSpeechText(text);
  assert.ok(chunks.length >= 4);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= TTS_MAX_SPEAK_TEXT_LENGTH);
  }
  assert.equal(chunks.join('').length, text.length);
});

test('优先在标点处断开（句号留在前一块末尾）', () => {
  const head = 'あ'.repeat(TTS_MAX_SPEAK_TEXT_LENGTH - 10) + '。';
  const chunks = splitSpeechText(head + 'い'.repeat(100));
  assert.equal(chunks[0], head);
});

test('没有标点时按上限硬切，不产生空块', () => {
  const chunks = splitSpeechText('x'.repeat(TTS_MAX_SPEAK_TEXT_LENGTH + 1));
  assert.equal(chunks.length, 2);
  assert.ok(chunks.every((chunk) => chunk.length > 0));
});
