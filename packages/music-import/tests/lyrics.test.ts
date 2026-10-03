import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeTranslation } from '../src/lyrics.js';

const MAIN = ['[00:01.00]走れ', '[00:03.50]君の声', '[00:06.00]夜の中へ'].join('\n');

test('同时间戳译文行追加到主行之后（golden）', () => {
  const tlyric = ['[00:01.00]奔跑吧', '[00:03.50]你的声音', '[00:06.00]向黑夜'].join('\n');
  const merged = mergeTranslation(MAIN, tlyric);
  assert.equal(
    merged,
    [
      '[00:01.00]走れ',
      '[00:01.00]奔跑吧',
      '[00:03.50]君の声',
      '[00:03.50]你的声音',
      '[00:06.00]夜の中へ',
      '[00:06.00]向黑夜'
    ].join('\n')
  );
});

test('无匹配时间戳的译文行丢弃', () => {
  const tlyric = ['[00:01.00]奔跑吧', '[00:99.00]不存在的主行'].join('\n');
  const merged = mergeTranslation(MAIN, tlyric);
  assert.equal(merged, ['[00:01.00]走れ', '[00:01.00]奔跑吧', '[00:03.50]君の声', '[00:06.00]夜の中へ'].join('\n'));
});

test('空译文原样返回主 LRC', () => {
  assert.equal(mergeTranslation(MAIN, ''), MAIN);
  assert.equal(mergeTranslation(MAIN, '   '), MAIN);
});

test('空译文行不追加', () => {
  const tlyric = ['[00:01.00]', '[00:03.50]   ', '[00:06.00]向黑夜'].join('\n');
  const merged = mergeTranslation(MAIN, tlyric);
  assert.equal(merged, ['[00:01.00]走れ', '[00:03.50]君の声', '[00:06.00]夜の中へ', '[00:06.00]向黑夜'].join('\n'));
});

test('主 LRC 元数据行原样保留', () => {
  const main = ['[ar:歌手]', '[ti:曲名]', '[00:01.00]走れ'].join('\n');
  const merged = mergeTranslation(main, '[00:01.00]奔跑吧');
  assert.equal(merged, ['[ar:歌手]', '[ti:曲名]', '[00:01.00]走れ', '[00:01.00]奔跑吧'].join('\n'));
});

test('不同时间戳书写格式按毫秒对齐', () => {
  const merged = mergeTranslation('[00:01.5]走れ', '[00:01.50]奔跑吧');
  assert.equal(merged, ['[00:01.5]走れ', '[00:01.5]奔跑吧'].join('\n'));
});
