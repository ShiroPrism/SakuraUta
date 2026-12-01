import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LinderaAnalyzer, buildFuriganaHtml, formatToneNumberPinyin, resolveDictDir } from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dictDir = resolveDictDir(path.join(__dirname, '..'));
const hasJieba = existsSync(path.join(dictDir, 'lindera-jieba'));

test('formatToneNumberPinyin：数字声调转为带声调符号拼音', () => {
  assert.equal(formatToneNumberPinyin('wo3'), 'wǒ');
  assert.equal(formatToneNumberPinyin('cheng2 shi4'), 'chéng shì');
  assert.equal(formatToneNumberPinyin('Leng3'), 'lěng');
  assert.equal(formatToneNumberPinyin('de5'), 'de');
  assert.equal(formatToneNumberPinyin('nv3'), 'nǚ');
  assert.equal(formatToneNumberPinyin('nu:3'), 'nǚ');
  assert.equal(formatToneNumberPinyin('liu2'), 'liú');
  assert.equal(formatToneNumberPinyin('gui4'), 'guì');
  assert.equal(formatToneNumberPinyin('xuan1 hua2'), 'xuān huá');
  assert.equal(formatToneNumberPinyin('*'), undefined);
  assert.equal(formatToneNumberPinyin('  '), undefined);
  assert.equal(formatToneNumberPinyin(null), undefined);
});

test('buildFuriganaHtml：中文带声调拼音直接写入 <rt>，不被假名转换破坏', () => {
  const html = buildFuriganaHtml('我住的城市', [
    { surface: '我', reading: 'wǒ' },
    { surface: '住', reading: 'zhù' },
    { surface: '的', reading: 'de' },
    { surface: '城市', reading: 'chéng shì' }
  ]);
  assert.equal(
    html,
    '<ruby>我<rt>wǒ</rt></ruby><ruby>住<rt>zhù</rt></ruby><ruby>的<rt>de</rt></ruby><ruby>城市<rt>chéng shì</rt></ruby>'
  );
});

test('Lindera zh(jieba v7)：研究生命起源切分与带声调拼音', { skip: !hasJieba && 'missing lindera-jieba' }, async () => {
  const analyzer = new LinderaAnalyzer({ dictDir });
  const tokens = await analyzer.analyze('研究生命起源');
  assert.deepEqual(
    tokens.map((t) => t.surface),
    ['研究', '生命', '起源']
  );

  const cityTokens = await analyzer.analyze('我住的城市从不下雪');
  assert.equal(cityTokens[0].reading, 'wǒ');
  assert.equal(cityTokens.find((t) => t.surface === '的')?.reading, 'de');
  assert.equal(cityTokens.find((t) => t.surface === '城市')?.reading, 'chéng shì');
  assert.ok(cityTokens.every((t) => t.lang === 'zh'));
});
