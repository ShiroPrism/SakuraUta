/**
 * Token 级混合语种（prd AC1/AC2）：非英语行中的纯拉丁段改由英语分析器产出，
 * 日文段保持原语种；`forcedLanguage` 调试模式与 `analyzeForSearch` 不混合。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LinderaAnalyzer, resolveDictDir, tokenizeFallback } from '../src/index.js';
import { segmentMixedScript } from '../src/mixed-script.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dictDir = resolveDictDir(path.join(__dirname, '..'));
const hasIpadic = existsSync(path.join(dictDir, 'lindera-ipadic'));
const hasKoDic = existsSync(path.join(dictDir, 'lindera-ko-dic'));
const hasCcCedict = existsSync(path.join(dictDir, 'lindera-cc-cedict'));

test('segmentMixedScript：日语 + 拉丁短语按原文顺序切段', () => {
  assert.deepEqual(
    segmentMixedScript('ありがとう thank you', 'ja').map((segment) => [segment.kind, segment.text]),
    [
      ['source-language', 'ありがとう '],
      ['latin', 'thank you']
    ]
  );

  assert.deepEqual(
    segmentMixedScript('I am a venusだ', 'ja').map((segment) => [segment.kind, segment.text]),
    [
      ['latin', 'I am a venus'],
      ['source-language', 'だ']
    ]
  );

  assert.deepEqual(
    segmentMixedScript('B小町', 'ja').map((segment) => [segment.kind, segment.text]),
    [
      ['latin', 'B'],
      ['source-language', '小町']
    ]
  );

  assert.deepEqual(
    segmentMixedScript('Écoute の', 'ja').map((segment) => [segment.kind, segment.text]),
    [
      ['latin', 'Écoute'],
      ['source-language', ' の']
    ],
    '非 ASCII 大写拉丁字母也必须能作为短语起点'
  );

  assert.deepEqual(
    segmentMixedScript('Café 君', 'ja').map((segment) => [segment.kind, segment.text]),
    [
      ['latin', 'Café'],
      ['source-language', ' 君']
    ],
    '带重音的拉丁词不能被拆成两个语种'
  );
});

test('segmentMixedScript：纯标点间隙归 neutral，英语/无法路由整行不切', () => {
  assert.deepEqual(
    segmentMixedScript('hello、 world', 'ja').map((segment) => [segment.kind, segment.text]),
    [
      ['latin', 'hello'],
      ['neutral', '、 '],
      ['latin', 'world']
    ]
  );

  assert.deepEqual(segmentMixedScript('hello world', 'en'), [{ kind: 'source-language', text: 'hello world' }]);
  assert.deepEqual(segmentMixedScript('♪♪', null), [{ kind: 'source-language', text: '♪♪' }]);
  assert.deepEqual(segmentMixedScript('♪♪', 'ja'), [{ kind: 'source-language', text: '♪♪' }]);
});

test('tokenizeFallback：混合行按脚本标 token 语言，仍保持 unknown 兜底', () => {
  assert.deepEqual(
    tokenizeFallback('ありがとう thank you').map((token) => [token.surface, token.lang, token.pos]),
    [
      ['ありがとう', 'ja', 'unknown'],
      ['thank', 'en', 'unknown'],
      ['you', 'en', 'unknown']
    ]
  );
  assert.deepEqual(
    tokenizeFallback('사랑해 baby').map((token) => [token.surface, token.lang]),
    [
      ['사랑해', 'ko'],
      ['baby', 'en']
    ],
    '韩文源语言段不能被兜底路径丢掉'
  );

  // forcedLanguage（分词调试页）必须关闭混合分段。
  assert.deepEqual(
    tokenizeFallback('ありがとう thank you', { forcedLanguage: 'ja' }).map((token) => token.lang),
    ['ja', 'ja', 'ja']
  );
});

test(
  'Lindera ja：ありがとう thank you 产出 ja + en，英语 token 有 UPOS/lemma 无读音',
  { skip: !hasIpadic && 'missing lindera-ipadic' },
  async () => {
    const analyzer = new LinderaAnalyzer({ dictDir });
    const tokens = await analyzer.analyze('ありがとう thank you');

    assert.deepEqual(
      tokens.map((token) => token.surface),
      ['ありがとう', 'thank', 'you']
    );
    assert.equal(tokens[0].lang, 'ja');
    assert.equal(tokens[0].reading, 'ありがとう');

    for (const token of tokens.slice(1)) {
      assert.equal(token.lang, 'en');
      assert.equal(token.reading, undefined);
    }
    assert.equal(tokens[1].base, 'thank');
    assert.equal(tokens[1].pos, 'VERB');
    assert.equal(tokens[2].base, 'you');
    assert.equal(tokens[2].pos, 'PRON');
  }
);

test(
  'Lindera ja：I am a venusだ 的拉丁段为 en、だ 为 ja',
  { skip: !hasIpadic && 'missing lindera-ipadic' },
  async () => {
    const analyzer = new LinderaAnalyzer({ dictDir });
    const tokens = await analyzer.analyze('I am a venusだ');

    assert.deepEqual(
      tokens.map((token) => [token.surface, token.lang]),
      [
        ['I', 'en'],
        ['am', 'en'],
        ['a', 'en'],
        ['venus', 'en'],
        ['だ', 'ja']
      ]
    );
    assert.equal(tokens[1].base, 'be');
    assert.equal(tokens[1].pos, 'AUX');
    assert.equal(tokens[3].pos, 'NOUN');
    assert.ok(tokens.slice(0, 4).every((token) => token.reading === undefined));
  }
);

test(
  'Lindera ja：forcedLanguage 调试模式不混合（词典即语种）',
  { skip: !hasIpadic && 'missing lindera-ipadic' },
  async () => {
    const analyzer = new LinderaAnalyzer({ dictDir });
    const tokens = await analyzer.analyze('ありがとう thank you', { forcedLanguage: 'ja' });
    assert.ok(tokens.length > 0);
    assert.ok(tokens.every((token) => token.lang === 'ja'));
  }
);

test(
  'analyzeForSearch：查询路径保持行级，不因索引混合 token 改变召回输入',
  { skip: !hasIpadic && 'missing lindera-ipadic' },
  async () => {
    const analyzer = new LinderaAnalyzer({ dictDir });
    const analysis = await analyzer.analyzeForSearch('ありがとう thank you');
    assert.ok(analysis.routed.length > 0);
    assert.ok(analysis.routed.every((token) => token.lang === 'ja'));
    assert.equal(analysis.jaPath, null);
  }
);

test('Lindera zh / ko：非拉丁文字保持路由语言，只有拉丁段进 en', async (t) => {
  const analyzer = new LinderaAnalyzer({ dictDir });

  await t.test('zh', { skip: !hasCcCedict && 'missing lindera-cc-cedict' }, async () => {
    const tokens = await analyzer.analyze('你好 world');
    assert.deepEqual(
      tokens.map((token) => [token.surface, token.lang]),
      [
        ['你好', 'zh'],
        ['world', 'en']
      ]
    );
  });

  await t.test('ko', { skip: !hasKoDic && 'missing lindera-ko-dic' }, async () => {
    const tokens = await analyzer.analyze('사랑해 baby');
    assert.deepEqual(
      tokens.filter((token) => token.lang === 'ko').map((token) => [token.surface, token.base]),
      [['사랑해', '사랑하다']]
    );
    assert.deepEqual(
      tokens.filter((token) => token.lang === 'en').map((token) => token.surface),
      ['baby']
    );
  });

  await t.test('symbol', async () => {
    assert.deepEqual(await analyzer.analyze('♪♪'), []);
  });
});
