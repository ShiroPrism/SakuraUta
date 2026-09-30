import test from 'node:test';
import assert from 'node:assert/strict';
import { expandJapaneseVerbForms, SimpleJpNlpAnalyzer } from '../src/index.js';

function setOf(term: string): Set<string> {
  return new Set(expandJapaneseVerbForms(term));
}

test('ichidan passive/causative/potential forms are mutually expandable', () => {
  const base = setOf('重ねる');
  assert.ok(base.has('重ねられる'));
  assert.ok(base.has('重ねさせる'));
  assert.ok(base.has('重ねさせられる'));

  const passive = setOf('重ねられる');
  assert.ok(passive.has('重ねる'));
  assert.ok(passive.has('重ねて'));

  const causative = setOf('重ねさせる');
  assert.ok(causative.has('重ねる'));

  const causativePassive = setOf('重ねさせられる');
  assert.ok(causativePassive.has('重ねる'));
});

test('godan passive/causative/potential forms are mutually expandable', () => {
  const base = setOf('書く');
  assert.ok(base.has('書ける'));
  assert.ok(base.has('書かれる'));
  assert.ok(base.has('書かせる'));
  assert.ok(base.has('書かせられる'));

  const passive = setOf('書かれる');
  assert.ok(passive.has('書く'));

  const causative = setOf('書かせる');
  assert.ok(causative.has('書く'));

  const potential = setOf('書ける');
  assert.ok(potential.has('書く'));
});

test('suru and kuru special verbs include passive/causative/potential families', () => {
  const suru = setOf('する');
  assert.ok(suru.has('される'));
  assert.ok(suru.has('させる'));
  assert.ok(suru.has('させられる'));
  assert.ok(suru.has('できる'));

  const sareru = setOf('される');
  assert.ok(sareru.has('する'));

  const kuru = setOf('来る');
  assert.ok(kuru.has('来られる'));
  assert.ok(kuru.has('来させる'));
  assert.ok(kuru.has('来させられる'));

  const korareru = setOf('こられる');
  assert.ok(korareru.has('来る') || korareru.has('くる'));
});

test('dictionary and te-form produce aligned candidate unions for ichidan', () => {
  const a = setOf('重ねる');
  const b = setOf('重ねて');

  const overlap = [...a].filter((word) => b.has(word));
  assert.ok(overlap.length >= 6);
  assert.ok(a.has('重ねる') && b.has('重ねる'));
  assert.ok(a.has('重ねて') && b.has('重ねて'));
  assert.ok(a.has('重ねられる') && b.has('重ねられる'));
});

test('fallback analyzer keeps whole chunks without substring expansion', async () => {
  // 0.4.0 起 tokenizeFallback 只保留整 chunk（不做子串展开），
  // 避免 JMDict LIKE 误命中单字/子串，前端可凭 pos="unknown" 识别兜底数据。
  const analyzer = new SimpleJpNlpAnalyzer();
  const tokens = await analyzer.analyze('幼い心を明日に運ぶのさ');
  const surfaces = new Set(tokens.map((token) => token.surface));

  assert.ok(surfaces.has('幼い心を明日に運ぶのさ'));
  assert.ok(!surfaces.has('心'));
  assert.equal(tokens.length, 1);
});
