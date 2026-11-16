/**
 * 查询形态排序的 desktop 接线（0.62.0）：
 * executeSearch 必须把查询内容的词典形传给 searchAny，且排除助動詞。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeSearch } from '../src/main/services/searchEngine.ts';

const token = (surface, base, pos, lang = 'ja') => ({ surface, base, pos, lang });

function makeAnalyzer(tokens) {
  return {
    async analyze() {
      return tokens;
    },
    async analyzeForSearch() {
      return { routed: tokens, jaPath: null };
    }
  };
}

function makeService() {
  const calls = [];
  return {
    calls,
    async searchAny(terms, options) {
      calls.push({ terms: [...terms], options });
      return [];
    }
  };
}

test('executeSearch 把词典形的 primaryBaseForms 传给 searchAny（排除助動詞）', async () => {
  const analyzer = makeAnalyzer([token('壊れ', '壊れる', '動詞-自立'), token('た', 'た', '助動詞')]);
  const service = makeService();

  await executeSearch('壊れた', analyzer, service);

  assert.ok(service.calls.length > 0);
  for (const call of service.calls) {
    assert.deepEqual(call.options.primaryBaseForms, ['壊れる']);
  }
});

test('executeSearch 对词典形查询传自身词典形', async () => {
  const analyzer = makeAnalyzer([token('壊す', '壊す', '動詞-自立')]);
  const service = makeService();

  await executeSearch('壊す', analyzer, service);

  assert.ok(service.calls.length > 0);
  for (const call of service.calls) {
    assert.deepEqual(call.options.primaryBaseForms, ['壊す']);
  }
});

test('executeSearch：英语查询保留原文，不把 love 改写成假名', async () => {
  const analyzer = {
    async analyze(text) {
      return text === 'love' ? [token('love', 'love', 'NOUN', 'en')] : [token(text, text, '名詞-一般', 'ja')];
    },
    async analyzeForSearch(text) {
      return { routed: await this.analyze(text), jaPath: null };
    }
  };
  const service = makeService();

  const response = await executeSearch('love', analyzer, service);

  assert.equal(response.query.originalWord, 'love');
  assert.equal(response.query.word, 'love');
  assert.equal(response.query.normalizedByWanakana, false);
  assert.ok(service.calls.length > 0);
  assert.ok(service.calls[0].terms.includes('love'));
});
