/**
 * 查询形态排序的 desktop 接线（0.62.0）：
 * executeSearch 必须把查询内容的词典形传给 searchAny，且排除助動詞。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeSearch } from '../src/main/services/searchEngine.ts';

const token = (surface, base, pos) => ({ surface, base, pos, lang: 'ja' });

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
