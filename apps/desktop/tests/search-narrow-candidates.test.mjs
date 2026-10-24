/**
 * 搜索窄候选优先（环境无关）。
 *
 * 钉住现场：`潜在的` 的完整候选含 `的`，窄候选不含；窄候选有命中时不再查询完整候选。
 * 同时钉住单字跨形查询（`爱/风/梦/铁`）与多词/形态查询不被窄候选路径误伤。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeSearch } from '../src/main/services/searchEngine.ts';

const token = (surface, base, pos, reading) => ({
  surface,
  base,
  pos,
  ...(reading ? { reading } : {}),
  lang: 'ja'
});

function makeAnalyzer(routed, jaPath = null) {
  return {
    async analyze() {
      return routed;
    },
    async analyzeForSearch() {
      return { routed, jaPath };
    }
  };
}

function makeService({ hitTerms = new Set(), hitsByTerm = {} } = {}) {
  const calls = [];
  return {
    calls,
    async searchAny(terms, options) {
      calls.push({ terms: [...terms], options });
      const matchedTerms = terms.filter((term) => hitTerms.has(term));
      if (matchedTerms.length === 0) {
        return [];
      }
      const first = matchedTerms[0];
      return (
        hitsByTerm[first] ?? [
          {
            songId: `song-${first}`,
            time: 1,
            rawText: `本文 ${first}`,
            mediaKind: 'audio',
            tokens: [{ surface: first, base: first, pos: '名詞-普通名詞-一般', matched: true }]
          }
        ]
      );
    }
  };
}

test('潜在的：窄候选去掉单字 的，有命中时不查询完整候选', async () => {
  // 真实 Lindera/Sudachi 双路：routed（zh）= 潜在 + 的；jaPath = 完整词 潜在的。
  // 两者共同构成 builder 的候选，窄候选必须保留 routed 的“潜在”，只去掉单字“的”。
  const analyzer = makeAnalyzer(
    [token('潜在', '潜在', 'unknown'), token('的', '的', 'unknown')],
    [token('潜在的', '潜在的', '名詞-普通名詞-形状詞可能', 'せんざいてき')]
  );
  const service = makeService({ hitTerms: new Set(['潜在的']) });

  const response = await executeSearch('潜在的', analyzer, service);

  assert.equal(service.calls.length, 1, '窄候选有命中后不得再查完整候选');
  assert.ok(service.calls[0].terms.includes('潜在的'));
  assert.ok(service.calls[0].terms.includes('潜在'));
  assert.equal(service.calls[0].terms.includes('的'), false, '窄候选必须去掉单字 的');
  assert.equal(response.query.candidates.includes('的'), false);
  assert.equal(response.results[0]?.songId, 'song-潜在的');
});

test('潜在的：窄候选零命中时回退完整候选', async () => {
  const analyzer = makeAnalyzer(
    [token('潜在', '潜在', 'unknown'), token('的', '的', 'unknown')],
    [token('潜在的', '潜在的', '名詞-普通名詞-形状詞可能', 'せんざいてき')]
  );
  const service = makeService({
    hitTerms: new Set(['的']),
    hitsByTerm: {
      的: [
        {
          songId: 'song-particle',
          time: 2,
          rawText: '只含的',
          mediaKind: 'audio',
          tokens: [{ surface: '的', base: '的', pos: '名詞-普通名詞-一般', matched: true }]
        }
      ]
    }
  });

  const response = await executeSearch('潜在的', analyzer, service);

  assert.equal(service.calls.length, 2, '窄候选零命中后必须回退完整候选');
  assert.equal(service.calls[1].terms.includes('的'), true);
  assert.equal(response.results[0]?.songId, 'song-particle');
});

test('单字查询的的：不进入窄候选路径', async () => {
  const analyzer = makeAnalyzer([token('的', '的', '名詞-普通名詞-一般', 'まと')]);
  const service = makeService({ hitTerms: new Set(['的']) });

  const response = await executeSearch('的', analyzer, service);

  assert.equal(service.calls.length, 1);
  assert.equal(service.calls[0].terms.includes('的'), true);
  assert.equal(response.results[0]?.songId, 'song-的');
});

test('单字跨形查询 爱/风/梦/铁：保留 wordLayer 与汉字变体', async () => {
  const cases = [
    ['爱', ['爱', '愛']],
    ['风', ['风', '風']],
    ['梦', ['梦', '夢']],
    ['铁', ['铁', '鐵', '鉄']]
  ];
  for (const [word, expected] of cases) {
    const analyzer = makeAnalyzer([token(word, word, '名詞-普通名詞-一般')]);
    const service = makeService({ hitTerms: new Set([word]) });
    const response = await executeSearch(word, analyzer, service);
    assert.equal(service.calls.length, 1, `${word} 不应先查窄候选`);
    for (const term of expected) {
      assert.equal(response.query.candidates.includes(term), true, `${word} 候选应包含 ${term}`);
    }
  }
});

test('多词 / 形态查询不进入窄候选路径', async () => {
  const multi = makeAnalyzer([
    token('夢', '夢', '名詞-普通名詞-一般', 'ゆめ'),
    token('の', 'の', '助詞-格助詞'),
    token('中', '中', '名詞-普通名詞-副詞可能', 'なか')
  ]);
  const multiService = makeService({ hitTerms: new Set(['夢']) });
  await executeSearch('夢の中', multi, multiService);
  assert.equal(multiService.calls.length, 1);
  assert.ok(multiService.calls[0].terms.includes('夢'));
  assert.ok(multiService.calls[0].terms.includes('中'));

  const verb = makeAnalyzer([token('押し寄せる', '押し寄せる', '動詞-一般', 'おしよせる')]);
  const verbService = makeService({ hitTerms: new Set(['押し寄せる']) });
  await executeSearch('押し寄せる', verb, verbService);
  assert.equal(verbService.calls.length, 1);
  assert.ok(verbService.calls[0].terms.includes('おしよせる'), '形态/读音候选必须保留');
});
