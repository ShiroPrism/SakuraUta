/**
 * 完整性判定（`completeness.ts`）的用例 —— **试听片段闸门**。
 *
 * 夹具依据：ADR-0043 实测「`fee=1` 恒 481,115 字节 / 30.000 秒 / 128kbps」。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TRIAL_CLIP_BYTES, judgeSourceCompleteness } from '../src/completeness.js';

test('freeTrialInfo 非空 → trial（最高优先级，压过一切字节推断）', () => {
  assert.equal(
    judgeSourceCompleteness({ url: 'https://x/a.mp3', size: 12_000_000, freeTrialInfo: { start: 0, end: 30 } }),
    'trial'
  );
});

test('实测片段常量（481,115 字节）+ 长时长 → trial', () => {
  assert.equal(
    judgeSourceCompleteness({ url: 'https://x/a.mp3', size: TRIAL_CLIP_BYTES, durationMs: 240_000 }),
    'trial'
  );
});

test('片段常量 + 恰好 30 秒 → trial（30s 时长本身不构成豁免）', () => {
  assert.equal(
    judgeSourceCompleteness({ url: 'https://x/a.mp3', size: TRIAL_CLIP_BYTES, durationMs: 30_000 }),
    'trial'
  );
});

test('反推码率 < 64kbps（长时长）→ trial', () => {
  // 300 秒却只有 2 MB ≈ 53kbps —— 完整曲不可能这么低。
  assert.equal(judgeSourceCompleteness({ url: 'https://x/a.mp3', size: 2_000_000, durationMs: 300_000 }), 'trial');
});

test('正常完整曲目 → full', () => {
  // 300 秒 12.5 MB ≈ 333kbps。
  assert.equal(judgeSourceCompleteness({ url: 'https://x/a.mp3', size: 12_500_000, durationMs: 300_000 }), 'full');
});

test('短时长 + 大体积 → full（如 40 秒的高码率曲）', () => {
  assert.equal(judgeSourceCompleteness({ url: 'https://x/a.mp3', size: 1_500_000, durationMs: 40_000 }), 'full');
});

test('时长缺失：与片段常量同量级（≤512KB）→ trial（保险丝）', () => {
  assert.equal(judgeSourceCompleteness({ url: 'https://x/a.mp3', size: 500_000 }), 'trial');
});

test('时长缺失：明显大于片段常量 → full', () => {
  assert.equal(judgeSourceCompleteness({ url: 'https://x/a.mp3', size: 4_000_000 }), 'full');
});

test('无 size / 无 url → unknown（调用方按未取到处理）', () => {
  assert.equal(judgeSourceCompleteness({ url: 'https://x/a.mp3' }), 'unknown');
  assert.equal(judgeSourceCompleteness({ url: '', size: 12_000_000, durationMs: 300_000 }), 'unknown');
});

test('freeTrialInfo 明确为 null + 正常体积 → full（弱信任仍受保险丝约束）', () => {
  assert.equal(judgeSourceCompleteness({ url: 'https://x/a.mp3', size: 4_000_000, freeTrialInfo: null }), 'full');
});
