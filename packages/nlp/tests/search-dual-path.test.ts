/**
 * ADR-0009 回归测试：查询层双路解析 + 汉字变体扩展。
 *
 * 变体表测试不需要词典；双路解析测试需要 ipadic/cc-cedict（缺失时 skip）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LinderaAnalyzer,
  buildSearchCandidates,
  expandKanjiVariants,
  resolveDictDir,
  shouldPreferNarrowCandidates,
  SEARCH_CANDIDATE_PRESETS
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dictDir = resolveDictDir(path.join(__dirname, '..'));
const hasIpadic = existsSync(path.join(dictDir, 'lindera-ipadic'));
const hasCcCedict = existsSync(path.join(dictDir, 'lindera-cc-cedict'));
const hasBothDicts = hasIpadic && hasCcCedict;

// ---------------------------------------------------------------------------
// 汉字变体扩展（不依赖词典）
// ---------------------------------------------------------------------------

test('expandKanjiVariants: 铁→鐵→鉄 链式闭包', () => {
  const variants = expandKanjiVariants('铁');
  assert.ok(variants.includes('鐵'), `expected 鐵 in ${variants.join(',')}`);
  assert.ok(variants.includes('鉄'), `expected 鉄（两步闭包）in ${variants.join(',')}`);
  assert.ok(!variants.includes('铁'), '变体列表不含原词自身');
});

test('expandKanjiVariants: 对称性（日本新字体反查简繁）', () => {
  const variants = expandKanjiVariants('鉄');
  assert.ok(variants.includes('鐵'), `expected 鐵 in ${variants.join(',')}`);
  assert.ok(variants.includes('铁'), `expected 铁 in ${variants.join(',')}`);
});

test('expandKanjiVariants: 夢↔梦 简繁对照', () => {
  assert.ok(expandKanjiVariants('夢').includes('梦'));
  assert.ok(expandKanjiVariants('梦').includes('夢'));
});

test('expandKanjiVariants: 二字词级对照（電腦↔电脑）', () => {
  const variants = expandKanjiVariants('电脑');
  assert.ok(variants.includes('電腦'), `expected 電腦 in ${variants.join(',')}`);
});

test('expandKanjiVariants: 非汉字与空输入返回空', () => {
  assert.deepEqual(expandKanjiVariants('hello'), []);
  assert.deepEqual(expandKanjiVariants('たべる'), []);
  assert.deepEqual(expandKanjiVariants('사랑해'), []);
  assert.deepEqual(expandKanjiVariants(''), []);
  assert.deepEqual(expandKanjiVariants('  '), []);
});

test('shouldPreferNarrowCandidates：长单词 >1 字才启用，单字/多词不启用', () => {
  const token = (base: string, pos = '名詞-普通名詞-一般') => ({ surface: base, base, pos, lang: 'ja' as const });

  assert.equal(shouldPreferNarrowCandidates([token('潜在的')], '潜在的'), true);
  assert.equal(shouldPreferNarrowCandidates([token('的')], '的'), false, '单字跨形查询保留完整候选');
  assert.equal(shouldPreferNarrowCandidates([token('夢'), token('中')], '夢の中'), false, '多词查询保留完整候选');
  assert.equal(shouldPreferNarrowCandidates([token('潜在'), token('的')], '潜在的'), false, '多 token 不压缩');
});

test('英语查询候选：展开屈折 lemma，不改变日语 wordLayer', async () => {
  const analyzer = new LinderaAnalyzer({ dictDir });

  const built = await buildSearchCandidates('built', analyzer, SEARCH_CANDIDATE_PRESETS.desktop);
  assert.equal(built.wordLayer.includes('built'), true);
  assert.ok(built.candidates.includes('build'), `built candidates: ${built.candidates.join(',')}`);

  const angels = await buildSearchCandidates('angels', analyzer, SEARCH_CANDIDATE_PRESETS.desktop);
  assert.ok(angels.candidates.includes('angel'), `angels candidates: ${angels.candidates.join(',')}`);

  const better = await buildSearchCandidates('better', analyzer, SEARCH_CANDIDATE_PRESETS.desktop);
  assert.ok(better.candidates.includes('good'), `better candidates: ${better.candidates.join(',')}`);

  const rose = await buildSearchCandidates('rose', analyzer, SEARCH_CANDIDATE_PRESETS.desktop);
  assert.ok(rose.candidates.includes('rose') && rose.candidates.includes('rise'));

  const saw = await buildSearchCandidates('saw', analyzer, SEARCH_CANDIDATE_PRESETS.desktop);
  assert.ok(saw.candidates.includes('saw') && saw.candidates.includes('see'));
});

test('拉丁输入：常见英语保留原文，日语 romaji 仍归一化为假名', async () => {
  const analyzer = new LinderaAnalyzer({ dictDir });

  for (const word of ['love', 'you', 'build', 'built']) {
    const built = await buildSearchCandidates(word, analyzer, SEARCH_CANDIDATE_PRESETS.desktop);
    assert.equal(built.normalized.normalizedWord, word, `${word} 不得被改写为假名`);
    assert.equal(built.normalized.normalizedByWanakana, false);
    assert.equal(built.candidates.includes(word), true);
  }

  const taberu = await buildSearchCandidates('taberu', analyzer, SEARCH_CANDIDATE_PRESETS.desktop);
  assert.equal(taberu.normalized.normalizedWord, 'たべる', '日语 romaji 仍走假名归一化');
  assert.equal(taberu.normalized.normalizedByWanakana, true);
  assert.ok(taberu.candidates.includes('たべる'));
});

test(
  'narrowCandidates：去掉单字 token 派生项，但保留 wordLayer 与跨形候选',
  { skip: !hasBothDicts && 'missing dictionaries' },
  async () => {
    const analyzer = new LinderaAnalyzer({ dictDir });

    const potential = await buildSearchCandidates('潜在的', analyzer, SEARCH_CANDIDATE_PRESETS.desktop);
    assert.equal(potential.candidates.includes('的'), true);
    assert.equal(potential.narrowCandidates.includes('的'), false, '窄候选去掉单字噪声');
    assert.ok(potential.narrowCandidates.includes('潜在'));

    // CLI preset 打开 includeSurface 与 posFilter='none'：surface / reading 路径
    // 不得把单字重新带回窄候选（这是 CLI 与 desktop 分叉过的真实形态）。
    const cli = await buildSearchCandidates('潜在的', analyzer, SEARCH_CANDIDATE_PRESETS.cli);
    assert.equal(cli.candidates.includes('的'), true);
    assert.equal(cli.narrowCandidates.includes('的'), false, 'CLI 窄候选同样去掉单字噪声');
    assert.ok(cli.narrowCandidates.includes('潜在'));

    for (const word of ['爱', '风', '梦', '铁']) {
      const built = await buildSearchCandidates(word, analyzer, SEARCH_CANDIDATE_PRESETS.desktop);
      assert.ok(built.candidates.length > 0, `${word} 完整候选不得为空`);
      assert.ok(built.narrowCandidates.length > 0, `${word} 窄候选不得被单字过滤清空`);
      assert.ok(built.narrowCandidates.includes(word), `${word} 的 wordLayer 必须保留在窄候选`);
    }
  }
);

test('expandKanjiVariants: limit 生效', () => {
  const variants = expandKanjiVariants('铁', 1);
  assert.ok(variants.length <= 1);
});

// ---------------------------------------------------------------------------
// 查询层双路解析
// ---------------------------------------------------------------------------

test(
  'analyzeForSearch: 纯汉字日语词追加 ja 路（夢→base 夢）',
  { skip: !hasBothDicts && 'missing dictionaries' },
  async () => {
    const analyzer = new LinderaAnalyzer({ dictDir });

    const analysis = await analyzer.analyzeForSearch('夢');
    // routed 路（zh）：base 被 CC-CEDICT 简体化——这正是 bug 现场，必须保留
    assert.ok(
      analysis.routed.some((t) => t.base === '梦' && t.lang === 'zh'),
      'routed zh path kept'
    );
    // ja 路：base 为日语原形 夢，修复漏检
    assert.ok(analysis.jaPath, 'jaPath should exist for pure-kanji query');
    assert.ok(
      analysis.jaPath!.some((t) => t.base === '夢' && t.lang === 'ja'),
      'ja path gives Japanese base'
    );
  }
);

test('analyzeForSearch: 愛/風 双路 base 均在场', { skip: !hasBothDicts && 'missing dictionaries' }, async () => {
  const analyzer = new LinderaAnalyzer({ dictDir });

  for (const [word, jaBase] of [
    ['愛', '愛'],
    ['風', '風']
  ] as const) {
    const analysis = await analyzer.analyzeForSearch(word);
    assert.ok(
      analysis.jaPath?.some((t) => t.base === jaBase),
      `${word}: ja base`
    );
  }
});

test('analyzeForSearch: 含假名查询不触发附加路', { skip: !hasIpadic && 'missing ipadic' }, async () => {
  const analyzer = new LinderaAnalyzer({ dictDir });

  const analysis = await analyzer.analyzeForSearch('鉄の心');
  assert.equal(analysis.jaPath, null);
  assert.ok(analysis.routed.length > 0);
  assert.ok(analysis.routed.every((t) => t.lang === 'ja'));
});

test('analyzeForSearch: 拉丁/谚文查询无 jaPath', async () => {
  const analyzer = new LinderaAnalyzer({ dictDir });

  const en = await analyzer.analyzeForSearch('hello world');
  assert.equal(en.jaPath, null);
  assert.ok(en.routed.every((t) => t.lang === 'en'));

  const ko = await analyzer.analyzeForSearch('사랑해');
  assert.equal(ko.jaPath, null);
});

test('analyzeForSearch: 含假名多词「夢の中」走 routed ja 路', { skip: !hasIpadic && 'missing ipadic' }, async () => {
  const analyzer = new LinderaAnalyzer({ dictDir });

  const analysis = await analyzer.analyzeForSearch('夢の中');
  // 含假名 → 路由本就是 ja，无需附加路
  assert.equal(analysis.jaPath, null);
  const bases = analysis.routed.map((t) => t.base);
  assert.ok(bases.includes('夢'), `bases should include 夢, got ${bases.join(',')}`);
  assert.ok(bases.includes('中'), `bases should include 中, got ${bases.join(',')}`);
});

test('analyzeForSearch: 纯汉字多词双路（暴風雨）', { skip: !hasBothDicts && 'missing dictionaries' }, async () => {
  const analyzer = new LinderaAnalyzer({ dictDir });

  const analysis = await analyzer.analyzeForSearch('暴風雨');
  assert.ok(analysis.jaPath && analysis.jaPath.length > 0, 'pure-kanji multi-morpheme query gets ja path');
  const jaBases = analysis.jaPath!.map((t) => t.base);
  assert.ok(jaBases.includes('暴風雨') || jaBases.some((b) => b.includes('風')), `ja bases: ${jaBases.join(',')}`);
});

// ---------------------------------------------------------------------------
// Worker 链路
// ---------------------------------------------------------------------------

test(
  'WorkerAnalyzer.analyzeForSearch: worker 协议双路结果',
  { skip: !hasBothDicts && 'missing dictionaries' },
  async () => {
    const { WorkerAnalyzer } = await import('../src/worker-analyzer.js');
    const worker = new WorkerAnalyzer({ dictDir });
    try {
      await worker.warmup();
      const analysis = await worker.analyzeForSearch('夢');
      assert.ok(
        analysis.jaPath?.some((t) => t.base === '夢'),
        'worker dual path works'
      );
    } finally {
      await worker.terminate();
    }
  }
);
