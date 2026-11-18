import test from 'node:test';
import assert from 'node:assert/strict';
import { createWriteStream, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yazl from 'yazl';
import { DictionaryStore } from '../src/store.js';
import { importYomitanZip } from '../src/yomitan/importer.js';
import { DictionaryImportError } from '../src/types.js';
import { renderGlossaryToHtml, buildSandboxedGlossaryDocument } from '../src/render.js';

function makeTmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'okashi-dict-test-'));
}

async function buildZip(files: Record<string, string>, zipPath: string): Promise<void> {
  const zip = new yazl.ZipFile();
  for (const [name, content] of Object.entries(files)) {
    zip.addBuffer(Buffer.from(content, 'utf8'), name);
  }
  await new Promise<void>((resolve, reject) => {
    const output = zip.outputStream.pipe(createWriteStream(zipPath));
    output.on('close', () => resolve());
    output.on('error', reject);
    zip.end();
  });
}

const SAMPLE_INDEX = JSON.stringify({
  title: 'Test Dictionary',
  revision: '1.0',
  format: 3,
  sourceLanguage: 'ja',
  targetLanguage: 'en'
});

const SAMPLE_TERM_BANK = JSON.stringify([
  [
    '食べる',
    'たべる',
    'v1',
    'v1',
    0,
    [
      {
        type: 'structured-content',
        content: {
          tag: 'div',
          data: { class: 'gloss' },
          content: ['to eat']
        }
      }
    ],
    1,
    'common'
  ],
  ['食べ物', 'たべもの', '', '', 0, ['food'], 2, '']
]);

const SAMPLE_TERM_META_BANK = JSON.stringify([['食べる', 'freq', { value: 12 }]]);
const SAMPLE_TAG_BANK = JSON.stringify([['common', 'popular', 0, 'Common word', 0]]);
const SAMPLE_CSS = '.gloss { color: red; }';

test('imports a well-formed Yomitan zip with entries, meta, tags, and css', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'test.zip');
  await buildZip(
    {
      'index.json': SAMPLE_INDEX,
      'term_bank_0.json': SAMPLE_TERM_BANK,
      'term_meta_bank_0.json': SAMPLE_TERM_META_BANK,
      'tag_bank_0.json': SAMPLE_TAG_BANK,
      'styles.css': SAMPLE_CSS
    },
    zipPath
  );

  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    const summary = await importYomitanZip({ zipPath, store });
    assert.equal(summary.title, 'Test Dictionary');
    assert.equal(summary.entryCount, 2);
    assert.equal(summary.termMetaCount, 1);
    assert.equal(summary.tagCount, 1);
    assert.equal(summary.hasStyles, true);

    const list = store.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].title, 'Test Dictionary');
    assert.equal(list[0].entryCount, 2);
    assert.equal(list[0].enabled, true);

    const results = store.lookup(['食べる']);
    assert.equal(results.length, 1);
    assert.equal(results[0].entries.length, 1);
    assert.equal(results[0].entries[0].reading, 'たべる');
    assert.equal(results[0].entries[0].glossary[0].type, 'structured-content');

    const html = renderGlossaryToHtml(results[0].entries[0].glossary);
    assert.match(html, /to eat/);
    // Yomitan convention: styleClass must become data-sc-class so that the
    // dictionary's own styles.css ([data-sc-class="..."] selectors) applies.
    assert.match(html, /data-sc-class="gloss"/);

    const meta = store.getTermMeta(summary.dictionaryId, ['食べる']);
    assert.equal(meta.length, 1);
    assert.equal(meta[0].mode, 'freq');

    const tags = store.getTags(summary.dictionaryId);
    assert.equal(tags.length, 1);
    assert.equal(tags[0].name, 'common');

    const css = store.getStylesCss(summary.dictionaryId);
    assert.equal(css, SAMPLE_CSS);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reading-based lookup also matches', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'test.zip');
  await buildZip({ 'index.json': SAMPLE_INDEX, 'term_bank_0.json': SAMPLE_TERM_BANK }, zipPath);
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    await importYomitanZip({ zipPath, store });
    const results = store.lookup(['たべる']);
    assert.equal(results.length, 1);
    assert.equal(results[0].entries[0].expression, '食べる');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('redirect-only Yomitan entries are skipped instead of rendering empty definitions', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'redirect.zip');
  await buildZip(
    {
      'index.json': SAMPLE_INDEX,
      'term_bank_0.json': JSON.stringify([
        ['deepest', '', 'non-lemma', 'adj adv n', -10, [{ type: 'unknown', raw: ['deep', ['redirect']] }], 124662, ''],
        ['deep', '', '', 'adj adv n', 0, ['having a large distance from top to bottom'], 124662, '']
      ])
    },
    zipPath
  );
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    await importYomitanZip({ zipPath, store });

    const results = store.lookup(['deepest', 'deep']);
    assert.equal(results.length, 1);
    assert.deepEqual(
      results[0].entries.map((entry) => entry.expression),
      ['deep']
    );
    assert.equal(
      results[0].entries.some((entry) => entry.glossary.length === 0),
      false
    );

    // 只有屈折形候选时，redirect-only 行也不能冒充空释义命中。
    assert.equal(store.lookup(['deepest']).length, 0);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('multiple term_bank files are all imported', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'test.zip');
  await buildZip(
    {
      'index.json': SAMPLE_INDEX,
      'term_bank_0.json': JSON.stringify([['A', 'a', '', '', 0, ['gloss a'], 1, '']]),
      'term_bank_1.json': JSON.stringify([['B', 'b', '', '', 0, ['gloss b'], 2, '']]),
      'term_bank_2.json': JSON.stringify([['C', 'c', '', '', 0, ['gloss c'], 3, '']])
    },
    zipPath
  );
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    const summary = await importYomitanZip({ zipPath, store });
    assert.equal(summary.entryCount, 3);
    assert.equal(store.lookup(['A']).length, 1);
    assert.equal(store.lookup(['B']).length, 1);
    assert.equal(store.lookup(['C']).length, 1);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects a zip missing index.json and does not create a partial dictionary', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'bad.zip');
  await buildZip({ 'term_bank_0.json': SAMPLE_TERM_BANK }, zipPath);
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    await assert.rejects(() => importYomitanZip({ zipPath, store }), DictionaryImportError);
    assert.equal(store.list().length, 0);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects malformed bank JSON and rolls back the whole import', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'bad2.zip');
  await buildZip(
    {
      'index.json': SAMPLE_INDEX,
      'term_bank_0.json': SAMPLE_TERM_BANK,
      'term_bank_1.json': '{ not valid json ['
    },
    zipPath
  );
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    await assert.rejects(() => importYomitanZip({ zipPath, store }), DictionaryImportError);
    // Rollback must remove the dictionary row inserted before the failing bank.
    assert.equal(store.list().length, 0);
    assert.equal(store.lookup(['食べる']).length, 0);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects a non-zip file', async () => {
  const dir = makeTmpDir();
  const notZipPath = join(dir, 'notazip.zip');
  writeFileSync(notZipPath, 'this is not a zip file');
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    await assert.rejects(() => importYomitanZip({ zipPath: notZipPath, store }), DictionaryImportError);
    assert.equal(store.list().length, 0);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('lookup dedupes duplicate rows sharing sequence and identical glossary', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'dup.zip');
  // 模拟明镜等词典的录入模式：同一义项有汉字词条与纯假名词条两行，
  // 共享 sequence 且 glossary 相同。用纯假名候选查询，保持本测试只考察去重。
  const termBank = JSON.stringify([
    ['殉情', 'じゅんじょう', '', '', 0, ['gloss X'], 25081, ''],
    ['じゅんじょう', '', '', '', 0, ['gloss X'], 25081, ''],
    ['準縄', 'じゅんじょう', '', '', 0, ['gloss Y'], 25082, ''],
    ['じゅんじょう', '', '', '', 0, ['gloss Y'], 25082, '']
  ]);
  await buildZip({ 'index.json': SAMPLE_INDEX, 'term_bank_0.json': termBank }, zipPath);
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    await importYomitanZip({ zipPath, store });
    const results = store.lookup(['じゅんじょう']);
    assert.equal(results.length, 1);
    assert.equal(results[0].entries.length, 2);
    assert.equal(results[0].entries[0].expression, '殉情');
    assert.equal(results[0].entries[1].expression, '準縄');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('lookup keeps same-sequence rows when glossaries differ', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'diff.zip');
  const termBank = JSON.stringify([
    ['X', 'x', '', '', 0, ['gloss 1'], 1, ''],
    ['X', 'x', '', '', 0, ['gloss 2'], 1, '']
  ]);
  await buildZip({ 'index.json': SAMPLE_INDEX, 'term_bank_0.json': termBank }, zipPath);
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    await importYomitanZip({ zipPath, store });
    const results = store.lookup(['X']);
    assert.equal(results[0].entries.length, 2);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('kanji query with exact expression match hides same-reading homophones', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'rank.zip');
  // 同音词混排场景：殉情/準縄/純情共享读音 じゅんじょう。
  // 点击 純情（候选 [純情, じゅんじょう]）且词典有精确词条 → 只返回 純情。
  const termBank = JSON.stringify([
    ['殉情', 'じゅんじょう', '', '', 0, ['gloss A'], 1, ''],
    ['準縄', 'じゅんじょう', '', '', 0, ['gloss B'], 2, ''],
    ['純情', 'じゅんじょう', '', '', 0, ['gloss C'], 3, '']
  ]);
  await buildZip({ 'index.json': SAMPLE_INDEX, 'term_bank_0.json': termBank }, zipPath);
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    await importYomitanZip({ zipPath, store });
    const results = store.lookup(['純情', 'じゅんじょう']);
    assert.equal(results.length, 1);
    assert.deepEqual(
      results[0].entries.map((entry) => entry.expression),
      ['純情']
    );
    assert.equal(results[0].entries[0].matchRank, 0);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('kanji query without exact match falls back to same-reading homophones', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'fallback.zip');
  // 词典只有同音词（没有 純情 词条）：回退显示 reading 命中的词条，
  // 同级内按 score DESC 排序。
  const termBank = JSON.stringify([
    ['殉情', 'じゅんじょう', '', '', 5, ['gloss A'], 1, ''],
    ['準縄', 'じゅんじょう', '', '', 1, ['gloss B'], 2, '']
  ]);
  await buildZip({ 'index.json': SAMPLE_INDEX, 'term_bank_0.json': termBank }, zipPath);
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    await importYomitanZip({ zipPath, store });
    const results = store.lookup(['純情', 'じゅんじょう']);
    assert.equal(results.length, 1);
    assert.deepEqual(
      results[0].entries.map((entry) => entry.expression),
      ['殉情', '準縄']
    );
    assert.equal(results[0].entries[0].matchRank, 1);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('kana-only query keeps all reading matches unchanged', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'kana.zip');
  // 纯假名查询：不含汉字候选，不做精确过滤，reading 命中全部返回。
  const termBank = JSON.stringify([
    ['殉情', 'じゅんじょう', '', '', 0, ['gloss A'], 1, ''],
    ['準縄', 'じゅんじょう', '', '', 0, ['gloss B'], 2, '']
  ]);
  await buildZip({ 'index.json': SAMPLE_INDEX, 'term_bank_0.json': termBank }, zipPath);
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    await importYomitanZip({ zipPath, store });
    const results = store.lookup(['じゅんじょう']);
    assert.equal(results.length, 1);
    assert.deepEqual(
      results[0].entries.map((entry) => entry.expression),
      ['殉情', '準縄']
    );
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('kanji base-form match also counts as exact (inflected surface)', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'base.zip');
  // 变形词场景：点击 食べて（候选 [食べて, 食べる, たべて]），
  // 词典只有原型 食べる → base 命中即精确，同音词被滤掉。
  const termBank = JSON.stringify([
    ['食べる', 'たべる', '', '', 0, ['to eat'], 1, ''],
    ['炊ける', 'たべる', '', '', 0, ['homophone'], 2, '']
  ]);
  await buildZip({ 'index.json': SAMPLE_INDEX, 'term_bank_0.json': termBank }, zipPath);
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    await importYomitanZip({ zipPath, store });
    const results = store.lookup(['食べて', '食べる', 'たべて']);
    assert.equal(results.length, 1);
    assert.deepEqual(
      results[0].entries.map((entry) => entry.expression),
      ['食べる']
    );
    // base 命中（候选 rank 1），非 surface 精确，徽章语义仍按 matchRank 表达。
    assert.equal(results[0].entries[0].matchRank, 1);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sandboxed document ships reading-body baseline and dark-adaptation rules', async () => {
  const doc = buildSandboxedGlossaryDocument('<p>x</p>', null);
  // Reading body baseline: the host `body` rule must not render glossary text below 16px.
  const bodyRule = doc.slice(doc.indexOf('body {'), doc.indexOf('}', doc.indexOf('body {')));
  assert.match(bodyRule, /font-size:\s*16px/);
  assert.match(bodyRule, /line-height:\s*1\.65/);
  // Host renderer toggles .ok-dict-dark on <html>; the filter must be present.
  assert.match(doc, /html\.ok-dict-dark\s*\{\s*filter:\s*invert\(1\)\s*hue-rotate\(180deg\)/);
  // Dictionary css must still be included verbatim, after the host base so it can override it.
  const withCss = buildSandboxedGlossaryDocument('<p>x</p>', '.gloss { color: red; }');
  assert.match(withCss, /\.gloss \{ color: red; \}/);
  assert.ok(
    withCss.indexOf('.gloss { color: red; }') > withCss.indexOf('font-size: 16px'),
    '词典自带 CSS 必须排在宿主基础样式之后，才能覆盖具体字号'
  );
});

test('lookup returns each row once when expression and reading both match', async () => {
  const dir = makeTmpDir();
  const zipPath = join(dir, 'both.zip');
  // 同一行 expression 与 reading 都在候选里：UNION ALL 拆分查询会产两行，须去重。
  const termBank = JSON.stringify([
    ['純情', 'じゅんじょう', '', '', 0, ['gloss X'], 1, ''],
    ['別の', 'べつの', '', '', 0, ['gloss Y'], 2, '']
  ]);
  await buildZip({ 'index.json': SAMPLE_INDEX, 'term_bank_0.json': termBank }, zipPath);
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    await importYomitanZip({ zipPath, store });
    const results = store.lookup(['純情', 'じゅんじょう']);
    assert.equal(results.length, 1);
    // 只剩 純情 一条（reading-only 命中的 別の 不在候选内），且无重复行。
    assert.deepEqual(
      results[0].entries.map((entry) => entry.expression),
      ['純情']
    );
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('enable/disable and priority reordering affect lookup results', async () => {
  const dir = makeTmpDir();
  const store = new DictionaryStore(join(dir, 'dict.db'));
  try {
    const zip1 = join(dir, 'a.zip');
    const zip2 = join(dir, 'b.zip');
    await buildZip(
      {
        'index.json': JSON.stringify({ title: 'Dict A' }),
        'term_bank_0.json': JSON.stringify([['X', 'x', '', '', 0, ['from A'], 1, '']])
      },
      zip1
    );
    await buildZip(
      {
        'index.json': JSON.stringify({ title: 'Dict B' }),
        'term_bank_0.json': JSON.stringify([['X', 'x', '', '', 0, ['from B'], 1, '']])
      },
      zip2
    );
    const a = await importYomitanZip({ zipPath: zip1, store });
    const b = await importYomitanZip({ zipPath: zip2, store });

    let results = store.lookup(['X']);
    assert.equal(results.length, 2);
    assert.equal(results[0].dictionaryId, a.dictionaryId);

    store.reorder([b.dictionaryId, a.dictionaryId]);
    results = store.lookup(['X']);
    assert.equal(results[0].dictionaryId, b.dictionaryId);

    store.setEnabled(a.dictionaryId, false);
    results = store.lookup(['X']);
    assert.equal(results.length, 1);
    assert.equal(results[0].dictionaryId, b.dictionaryId);

    assert.equal(store.remove(b.dictionaryId), true);
    results = store.lookup(['X']);
    assert.equal(results.length, 0);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
