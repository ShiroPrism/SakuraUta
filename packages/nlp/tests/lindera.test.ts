/**
 * Lindera 多语言引擎回归测试（ADR-0008）。
 *
 * 需要词典资产：node scripts/fetch-lindera-dicts.mjs
 * 词典缺失时日语/中文/韩文用例自动跳过（CI 兜底）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LinderaAnalyzer,
  analyzeEnglish,
  detectLanguage,
  detectSongPrimaryLanguage,
  isLikelyJapaneseText,
  tokenizeFallback,
  resolveDictDir
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dictDir = resolveDictDir(path.join(__dirname, '..'));
const hasIpadic = existsSync(path.join(dictDir, 'lindera-ipadic'));
const hasKoDic = existsSync(path.join(dictDir, 'lindera-ko-dic'));
const hasCcCedict = existsSync(path.join(dictDir, 'lindera-cc-cedict'));
const hasSudachidict = existsSync(path.join(dictDir, 'lindera-sudachidict'));

// ---------------------------------------------------------------------------
// 语种检测（纯规则，无词典依赖）
// ---------------------------------------------------------------------------

test('detectLanguage: 日语（含假名优先）', () => {
  assert.equal(detectLanguage('食べる'), 'ja');
  assert.equal(detectLanguage('これはペンです'), 'ja');
  // 汉字+假名混写 → ja，绝不判成 zh
  assert.equal(detectLanguage('東京は晴れ'), 'ja');
});

test('detectLanguage: 韩语/中文/英语/混合', () => {
  assert.equal(detectLanguage('사랑해'), 'ko');
  assert.equal(detectLanguage('我爱你'), 'zh');
  assert.equal(detectLanguage('hello world'), 'en');
  // 中文+拉丁混排 → zh（拉丁串留给 zh 引擎做 unknown token）
  assert.equal(detectLanguage('我爱你 baby'), 'zh');
  // 日语主歌+英文 Hook 混写：含假名 → ja
  assert.equal(detectLanguage('ありがとう thank you'), 'ja');
  assert.equal(detectLanguage('…'), null);
  assert.equal(detectLanguage(''), null);
});

test('detectLanguage: 假名区标点本身不触发 ja 路由', () => {
  assert.equal(detectLanguage('Trust・Last'), 'en');
  assert.equal(detectLanguage('R・O・M・A・N・T・I・C'), 'en');
  assert.equal(detectLanguage('コーヒー'), 'ja');
  assert.equal(detectLanguage('ー'), null);
  assert.equal(detectLanguage('・'), null);
  assert.equal(detectLanguage('ヽ'), null);
  assert.equal(detectLanguage('ヾ'), null);
  assert.equal(detectLanguage('゠'), null);
});

test('isLikelyJapaneseText: 查询侧闸门', () => {
  assert.equal(isLikelyJapaneseText('食べる'), true);
  assert.equal(isLikelyJapaneseText('かわいい'), true);
  assert.equal(isLikelyJapaneseText('hello'), false);
  assert.equal(isLikelyJapaneseText('사랑해'), false);
  assert.equal(isLikelyJapaneseText(''), false);
});

test('detectSongPrimaryLanguage: CJK 假名行占比阈值（ADR-0010）', () => {
  // 2 / (2 + 1) = 0.667 ≥ 0.3 → ja（纯英语行不稀释 CJK 分母）
  assert.equal(detectSongPrimaryLanguage(['食べる', 'すごい', '金輪際', 'hello']), 'ja');
  // 英日混唱：大量英语行不再把日语歌稀释到阈值以下（1 / (1 + 1) = 0.5 ≥ 0.3 → ja）
  assert.equal(detectSongPrimaryLanguage(['食べる', 'hello', 'world', 'yeah', 'dance', '金輪際']), 'ja');
  // 中文歌曲偶发一条含假名行（1 / (1 + 4) = 0.2 < 0.3 → null）不被误判为日语
  assert.equal(detectSongPrimaryLanguage(['食べる', '你好', '世界', '明天', '再见']), null);
  // 空白行不计入分母
  assert.equal(detectSongPrimaryLanguage(['食べる', '', '  ', '金輪際']), 'ja');
  assert.equal(detectSongPrimaryLanguage([]), null);
  assert.equal(detectSongPrimaryLanguage(['金輪際', '一生懸命']), null);
  assert.equal(detectSongPrimaryLanguage(['hello', 'world']), null);
});

test('detectLanguage: 歌曲主语种覆写纯汉字行（ADR-0010）', () => {
  // 无 context：纯汉字 → zh（现状）
  assert.equal(detectLanguage('金輪際'), 'zh');
  assert.equal(detectLanguage('金輪際 get you so ready to crave'), 'zh');
  // 日语主导歌曲：覆写为 ja
  assert.equal(detectLanguage('金輪際', { songPrimary: 'ja' }), 'ja');
  assert.equal(detectLanguage('金輪際 get you so ready to crave', { songPrimary: 'ja' }), 'ja');
  // 非日语歌曲（songPrimary null）：保持 zh
  assert.equal(detectLanguage('金輪際', { songPrimary: null }), 'zh');
  // 假名/谚文/拉丁行不受覆写影响
  assert.equal(detectLanguage('食べる', { songPrimary: 'ja' }), 'ja');
  assert.equal(detectLanguage('사랑해', { songPrimary: 'ja' }), 'ko');
  assert.equal(detectLanguage('hello world', { songPrimary: 'ja' }), 'en');
});

test('detectLanguage: 分词调试页强制语种（词典即语种，优先于一切规则）', () => {
  // 日语词典：纯汉字行必须是 ja（现象：金輪際 曾被判 zh 并拆成单字）
  assert.equal(detectLanguage('金輪際', { forcedLanguage: 'ja' }), 'ja');
  // 中文词典：整段强制 zh，假名也不例外
  assert.equal(detectLanguage('金輪際まで夢の中で', { forcedLanguage: 'zh' }), 'zh');
  // 拉丁行也跟随所选词典
  assert.equal(detectLanguage('Hello world', { forcedLanguage: 'ja' }), 'ja');
  // 韩语词典
  assert.equal(detectLanguage('食べる', { forcedLanguage: 'ko' }), 'ko');
  // 纯符号行不被接管：没有语言字符就仍返回 null
  assert.equal(detectLanguage('…', { forcedLanguage: 'ja' }), null);
  // 强制语种优先于歌曲主语种（两者同时存在时以调试页选择为准）
  assert.equal(detectLanguage('金輪際', { songPrimary: 'ja', forcedLanguage: 'zh' }), 'zh');

  // 兜底路径同样受控（WorkerAnalyzer 不可用时走 tokenizeFallback）
  assert.equal(tokenizeFallback('金輪際', { forcedLanguage: 'ja' })[0].lang, 'ja');
  assert.equal(tokenizeFallback('金輪際', { forcedLanguage: 'zh' })[0].lang, 'zh');
});

// ---------------------------------------------------------------------------
// 内置英语 tokenizer
// ---------------------------------------------------------------------------

test('analyzeEnglish: 统一入口返回语言学 token 与 UPOS', () => {
  const tokens = analyzeEnglish("Don't stop!");
  assert.equal(tokens.map((t) => t.surface).join(' '), "Do n't stop !");
  assert.ok(tokens.every((t) => t.lang === 'en'));
  assert.equal(tokens.find((t) => t.surface === 'Do')?.pos, 'AUX');
  assert.equal(tokens.find((t) => t.surface === "n't")?.base, 'not');
  assert.equal(tokens.find((t) => t.surface === 'stop')?.pos, 'VERB');
  assert.equal(tokens.find((t) => t.surface === '!')?.pos, 'PUNCT');
});

test('tokenizeFallback: 兜底 token 带语种标记', () => {
  const ja = tokenizeFallback('食べるよ');
  assert.ok(ja.length > 0);
  assert.equal(ja[0].lang, 'ja');
  const en = tokenizeFallback('la la la');
  assert.equal(en[0].lang, 'en');
});

// ---------------------------------------------------------------------------
// 日语五词回归（AGENTS.md 人工清单 → 自动化）
// ---------------------------------------------------------------------------

test('Lindera ja: 五词回归 base/reading', { skip: !hasIpadic && 'missing lindera-ipadic' }, async () => {
  const analyzer = new LinderaAnalyzer({ dictDir });
  await analyzer.warmup();

  const checkBase = async (word: string, expectedBase: string) => {
    const tokens = await analyzer.analyze(word);
    assert.ok(tokens.length > 0, `${word} produced no tokens`);
    assert.ok(
      tokens.every((t) => t.lang === 'ja'),
      `${word} lang tags`
    );
    const bases = tokens.map((t) => t.base);
    assert.ok(bases.includes(expectedBase), `${word}: expected base ${expectedBase}, got ${bases.join(',')}`);
  };

  await checkBase('可愛い', '可愛い');
  await checkBase('かわいい', 'かわいい');
  await checkBase('痛い', '痛い');
  await checkBase('押し寄せる', '押し寄せる');
  await checkBase('仕込む', '仕込む');
  await checkBase('騙す', '騙す');

  // 动词变形：食べた → 食べ[base=食べる]
  const eaten = await analyzer.analyze('食べた');
  const verb = eaten.find((t) => t.pos.startsWith('動詞'));
  assert.ok(verb, '食べた should contain a verb token');
  assert.equal(verb.base, '食べる');
});

test(
  'Lindera ja: reading 为平假名且 surface 拼接可还原原文',
  { skip: !hasIpadic && 'missing lindera-ipadic' },
  async () => {
    const analyzer = new LinderaAnalyzer({ dictDir });
    const line = '昨日美味しいマグロを食べました';
    const tokens = await analyzer.analyze(line);

    // surface 拼接 === 原文（furigana 对齐的生命线）
    assert.equal(tokens.map((t) => t.surface).join(''), line);

    const oishii = tokens.find((t) => t.surface === '美味しい');
    assert.ok(oishii);
    assert.equal(oishii.reading, 'おいしい'); // IPADIC 片假名读音已在映射层转平假名
    assert.equal(oishii.base, '美味しい');

    const tabe = tokens.find((t) => t.surface === '食べ');
    assert.ok(tabe);
    assert.equal(tabe.reading, 'たべ');
  }
);

// ---------------------------------------------------------------------------
// 未知词保留 unk.def 真实词性（嗤 不再被压成 pos='unknown' 而从显示/搜索消失）
// ---------------------------------------------------------------------------

test('Lindera ja: 未知词保留 unk.def 真实词性（嗤）', { skip: !hasIpadic && 'missing lindera-ipadic' }, async () => {
  const analyzer = new LinderaAnalyzer({ dictDir });
  const tokens = await analyzer.analyze('あなたを嗤う闇ごと');

  // surface 拼接 === 原文：嗤 不丢字
  assert.equal(tokens.map((t) => t.surface).join(''), 'あなたを嗤う闇ごと');

  const shi = tokens.find((t) => t.surface === '嗤');
  assert.ok(shi, '嗤 token 应存在（IPADIC 未收录，走 unk.def 兜底）');
  assert.equal(shi.pos, '名詞-一般'); // 真实词性，不再是 unknown
  assert.equal(shi.base, '嗤');
  assert.equal(shi.reading, undefined); // 未知词无读音
  assert.equal(shi.lang, 'ja');
});

test(
  'Lindera ja: 片假名未知词保留词性与 surface 作 base（カワイイ）',
  { skip: !hasIpadic && 'missing lindera-ipadic' },
  async () => {
    const analyzer = new LinderaAnalyzer({ dictDir });
    const tokens = await analyzer.analyze('カワイイ');
    assert.equal(tokens.length, 1);
    const token = tokens[0];
    assert.notEqual(token.pos, 'unknown');
    assert.equal(token.pos, '名詞-固有名詞-組織'); // unk.def 片假名兜底词性
    assert.equal(token.base, 'カワイイ'); // base=surface，可被 base_form 精确召回
  }
);

// ---------------------------------------------------------------------------
// SudachiDict（ADR-0020：绑定 ≥6.0.0 起可用；词典形取 normalized_form）
// ---------------------------------------------------------------------------

test(
  'Lindera ja(sudachidict): base 取 normalized_form、な-形容词为形状詞',
  { skip: !hasSudachidict && 'missing lindera-sudachidict' },
  () => {
    const analyzer = new LinderaAnalyzer({ dictDir, jaDictKind: 'sudachidict' });

    const kanashimi = analyzer.tokenizeAs('悲しみ', 'ja');
    assert.equal(kanashimi[0].base, '悲しみ');
    assert.equal(kanashimi[0].reading, 'かなしみ');
    assert.ok(kanashimi[0].pos.startsWith('名詞'), `pos=${kanashimi[0].pos}`);

    // normalized_form 作词典形的证据：綺麗 的规范化词形是 奇麗
    // （既不是表面形、也不是读音——错位取 reading 会得到 きれい，即 ADR-0020 的互换故障模式）。
    const kirei = analyzer.tokenizeAs('綺麗', 'ja');
    assert.equal(kirei[0].base, '奇麗');
    assert.equal(kirei[0].reading, 'きれい');
    assert.ok(kirei[0].pos.startsWith('形状詞'), `pos=${kirei[0].pos}`);
  }
);

// ---------------------------------------------------------------------------
// 中文 / 韩语 / 混合路由
// ---------------------------------------------------------------------------

test('Lindera zh: 拼音 reading 与简体 base', { skip: !hasCcCedict && 'missing lindera-cc-cedict' }, async () => {
  const analyzer = new LinderaAnalyzer({ dictDir });
  const tokens = await analyzer.analyze('我爱你');
  assert.ok(tokens.length > 0);
  assert.ok(tokens.every((t) => t.lang === 'zh'));
  assert.ok(
    tokens.some((t) => typeof t.reading === 'string' && t.reading.length > 0),
    'zh tokens should carry pinyin'
  );
  // surface 拼接 === 原文
  assert.equal(tokens.map((t) => t.surface).join(''), '我爱你');
});

test(
  'Lindera zh: 繁体输入归一到简体 base（繁→简搜索基础）',
  { skip: !hasCcCedict && 'missing lindera-cc-cedict' },
  async () => {
    const analyzer = new LinderaAnalyzer({ dictDir });
    const tokens = await analyzer.analyze('愛');
    assert.ok(tokens.length > 0);
    assert.ok(tokens.every((t) => t.lang === 'zh'));
    assert.ok(
      tokens.some((t) => t.base === '爱'),
      `expected simplified base 爱, got ${tokens.map((t) => t.base).join(',')}`
    );
  }
);

test('Lindera ko: 谚文分词与语种标记', { skip: !hasKoDic && 'missing lindera-ko-dic' }, async () => {
  const analyzer = new LinderaAnalyzer({ dictDir });
  const tokens = await analyzer.analyze('나는 너를 사랑해');
  assert.ok(tokens.length >= 3, `expected >=3 tokens, got ${tokens.length}`);
  assert.ok(tokens.filter((t) => t.lang === 'ko').length >= 3);
  assert.equal(
    tokens
      .map((t) => t.surface)
      .join('')
      .replace(/\s/g, ''),
    '나는너를사랑해'
  );
});

test(
  'Lindera 混合行: 行路由 ja，拉丁词按 token 语言产出 en',
  { skip: !hasIpadic && 'missing lindera-ipadic' },
  async () => {
    const analyzer = new LinderaAnalyzer({ dictDir });
    const tokens = await analyzer.analyze('ありがとう thank you');
    assert.ok(tokens.length > 0);
    assert.equal(tokens[0].lang, 'ja');
    const latin = tokens.filter((t) => t.lang === 'en');
    assert.deepEqual(
      latin.map((t) => [t.surface, t.pos, t.reading]),
      [
        ['thank', 'VERB', undefined],
        ['you', 'PRON', undefined]
      ]
    );
  }
);

// ---------------------------------------------------------------------------
// 用户词典管线
// ---------------------------------------------------------------------------

test('用户词典: CSV 挂载后自定义词整词切分', { skip: !hasIpadic && 'missing lindera-ipadic' }, async () => {
  const userDictDir = mkdtempSync(path.join(os.tmpdir(), 'okashi-userdict-'));
  writeFileSync(path.join(userDictDir, 'ja.csv'), 'テスト語,名詞,テストゴ\n', 'utf8');

  const analyzer = new LinderaAnalyzer({ dictDir, userDictDir });
  const tokens = await analyzer.analyze('これはテスト語です');
  const custom = tokens.find((t) => t.surface === 'テスト語');
  assert.ok(custom, `user dictionary word should stay whole, got: ${tokens.map((t) => t.surface).join('/')}`);
  assert.equal(custom.reading, 'てすとご'); // テストゴ → 平假名
  assert.ok(custom.pos.startsWith('名詞'));
});

test(
  '用户词典: 仓库种子 data/user-dict/ja.csv（嗤う）随仓库分发且生效',
  { skip: !hasIpadic && 'missing lindera-ipadic' },
  async () => {
    const seedPath = path.join(__dirname, '..', '..', '..', 'data', 'user-dict', 'ja.csv');
    assert.ok(existsSync(seedPath), 'data/user-dict/ja.csv 种子应随仓库分发（.gitignore 已开白名单）');

    const analyzer = new LinderaAnalyzer({ dictDir, userDictDir: path.dirname(seedPath) });
    const tokens = await analyzer.analyze('あなたを嗤う闇ごと');
    const verb = tokens.find((t) => t.surface === '嗤う');
    assert.ok(verb, `嗤う 应整词切分，got: ${tokens.map((t) => t.surface).join('/')}`);
    assert.ok(verb.pos.startsWith('動詞'));
    assert.equal(verb.reading, 'わらう'); // ワラウ → 平假名，romaji 生命线
    assert.equal(verb.base, '嗤う');
  }
);

// ---------------------------------------------------------------------------
// Worker 链路（dist/worker.js 存在时走 worker，否则进程内降级）
// ---------------------------------------------------------------------------

test('WorkerAnalyzer: analyze 链路结果正确', { skip: !hasIpadic && 'missing lindera-ipadic' }, async () => {
  const { WorkerAnalyzer } = await import('../src/worker-analyzer.js');
  const worker = new WorkerAnalyzer({ dictDir });
  try {
    await worker.warmup();
    const tokens = await worker.analyze('食べた');
    const verb = tokens.find((t) => t.pos.startsWith('動詞'));
    assert.ok(verb);
    assert.equal(verb.base, '食べる');
    // LRU 命中路径
    const again = await worker.analyze('食べた');
    assert.deepEqual(again, tokens);
  } finally {
    await worker.terminate();
  }
});
