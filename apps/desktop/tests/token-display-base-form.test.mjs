import { test } from 'node:test';
import assert from 'node:assert/strict';
import { showBaseForm } from '../src/renderer/utils/tokenDisplay.ts';

const token = (surface, base, pos) => ({ surface, base, pos });

test('showBaseForm：实词且 base 不同才显示辞書形', () => {
  assert.equal(showBaseForm(token('集め', '集める', '動詞-一般')), true);
  assert.equal(showBaseForm(token('静か', '静か', '形状詞-一般')), false);
  assert.equal(showBaseForm(token('この', 'これ', '連体詞')), true);
  assert.equal(showBaseForm(token('パズル', 'パズル', '名詞-普通名詞-一般')), false);
});

test('showBaseForm：助詞/助動詞/その他不显示，即使 base 不同', () => {
  assert.equal(showBaseForm(token('て', 'た', '助詞-接続助詞')), false);
  assert.equal(showBaseForm(token('です', 'だ', '助動詞')), false);
  assert.equal(showBaseForm(token('そして', 'そうだ', '接続詞')), false);
  assert.equal(showBaseForm(token('ああ', 'ああ', '感動詞')), false);
  assert.equal(showBaseForm({ surface: '集め', base: '', pos: '動詞-一般' }), false);
});
