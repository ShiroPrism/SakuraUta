/*
 * 英语语言学分析器回归（ADR-0063）。
 *
 * 小样本钉住四类高风险：不规则屈折、缩写 clitic、上下文歧义、UPOS / 标点。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeEnglish,
  collectEnglishLemmaCandidates,
  ENGLISH_TOKENIZER_ENGINE_ID,
  tokenizeEnglish
} from '../src/index.js';

function bySurface(text: string, surface: string) {
  const token = analyzeEnglish(text).find((candidate) => candidate.surface === surface);
  assert.ok(token, `${text} 缺少 token ${surface}`);
  return token;
}

test('不规则屈折与复数 / 比较级 lemma', () => {
  assert.equal(bySurface('I built it', 'built').base, 'build');
  assert.equal(bySurface('It sounds like a tiny march of angels', 'angels').base, 'angel');
  assert.equal(bySurface('children', 'children').base, 'child');
  assert.equal(bySurface('better', 'better').base, 'good');
  assert.equal(bySurface('They swam and drank', 'swam').base, 'swim');
  assert.equal(bySurface('They swam and drank', 'drank').base, 'drink');
  assert.equal(bySurface('I have ridden', 'ridden').base, 'ride');
  assert.equal(bySurface('I have learnt', 'learnt').base, 'learn');
});

test('building 按上下文区分名词与动词现在分词', () => {
  assert.equal(bySurface('The building stands', 'building').base, 'building');
  assert.equal(bySurface('The building stands', 'building').pos, 'NOUN');
  assert.equal(bySurface('She is building a home', 'building').base, 'build');
  assert.equal(bySurface('She is building a home', 'building').pos, 'VERB');
});

test('缩写拆分为独立 token，I’m / I’m 同样生效', () => {
  const straight = analyzeEnglish("Don't stop, I'm better");
  assert.deepEqual(
    straight.map((token) => token.surface),
    ['Do', "n't", 'stop', ',', 'I', "'m", 'better']
  );
  assert.equal(bySurface("Don't stop", "n't").base, 'not');
  assert.equal(bySurface("Don't stop", 'Do').base, 'do');
  assert.equal(bySurface("I'm better", "'m").base, 'be');

  const curly = analyzeEnglish('I’m fine');
  assert.deepEqual(
    curly.map((token) => token.surface),
    ['I', '’m', 'fine']
  );
  assert.equal(curly[1]?.base, 'be');

  const lets = analyzeEnglish("let's go");
  assert.equal(lets.find((token) => token.surface === "'s")?.base, 'us', "let's 的 's 不是 be");
});

test('上下文消歧：rose / saw 保留名词与动词两条路径', () => {
  assert.equal(bySurface('a rose', 'rose').base, 'rose');
  assert.equal(bySurface('I rose', 'rose').base, 'rise');
  assert.equal(bySurface('the saw', 'saw').base, 'saw');
  assert.equal(bySurface('I saw it', 'saw').base, 'see');
});

test('token 输出：UPOS 原值、lang=en、标点单独成 token', () => {
  const tokens = analyzeEnglish('Hello, world!');
  assert.deepEqual(
    tokens.map((token) => [token.surface, token.pos, token.lang]),
    [
      ['Hello', 'INTJ', 'en'],
      [',', 'PUNCT', 'en'],
      ['world', 'NOUN', 'en'],
      ['!', 'PUNCT', 'en']
    ]
  );
  assert.equal(bySurface('It sounds', 'It').base, 'it');
  assert.equal(bySurface('It sounds', 'It').surface, 'It');
});

test('查询候选：跨词性 lemma 展开，不做派生 stem', () => {
  assert.ok(collectEnglishLemmaCandidates('built').includes('build'));
  assert.ok(collectEnglishLemmaCandidates('angels').includes('angel'));
  assert.ok(collectEnglishLemmaCandidates('better').includes('good'));
  assert.ok(collectEnglishLemmaCandidates('best').includes('good'));
  assert.ok(collectEnglishLemmaCandidates('children').includes('child'));
  assert.ok(collectEnglishLemmaCandidates('building').includes('build'));
  assert.ok(collectEnglishLemmaCandidates('rose').includes('rise'));
  assert.ok(collectEnglishLemmaCandidates('saw').includes('see'));
  assert.ok(collectEnglishLemmaCandidates("n't").includes('not'));
  assert.ok(!collectEnglishLemmaCandidates('runner').includes('run'));
  assert.ok(!collectEnglishLemmaCandidates('happiness').includes('happy'));
});

test('旧 tokenizeEnglish 入口与统一分析器同源', () => {
  assert.deepEqual(tokenizeEnglish("Don't stop"), analyzeEnglish("Don't stop"));
  assert.equal(ENGLISH_TOKENIZER_ENGINE_ID, 'wink-en-v1');
});
