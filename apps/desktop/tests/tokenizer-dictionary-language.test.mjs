/**
 * 分词调试页「词典即语种」的渲染层规则（0.60.2）。
 *
 * 主进程侧的强制路由由 `packages/nlp` 的 `detectLanguage` 用例覆盖；这里只锁
 * **renderer 独有的两条判定**（.vue / composable 没有编译期保护，且验收要求
 * 「zh/ko 不显示索引未重建提示」）：
 *
 *   ① 下拉只列 `installed && available` 的词典，且语种取自状态接口返回的
 *      `language`（renderer 不得自己复制「词典 id → 语种」的映射）；
 *   ② 只有「非生效的**日语**候选词典」才算试跑（提示索引未重建）；中/韩词典
 *      只切换本页解析语种，不算试跑。
 *
 * **环境无关**：stub `globalThis.fetch`，不启动 Electron（`useTokenizer` 只用
 * ref/computed，无生命周期钩子，可直接在组件外构造）。由 `pnpm check:renderer` 收集。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');

/** 与 `packages/nlp/src/dict-catalog.ts` 同形的七套受管词典。 */
const ITEM_META = [
  ['ipadic', 'IPADIC', 'ja', true],
  ['ipadic-neologd', 'IPADIC NEologd', 'ja', true],
  ['unidic', 'UniDic', 'ja', true],
  ['sudachidict', 'SudachiDict', 'ja', true],
  ['cc-cedict', 'CC-CEDICT', 'zh', true],
  ['jieba', 'Jieba', 'zh', true],
  ['ko-dic', 'ko-dic', 'ko', false]
];

/** 假主进程状态：哪些已安装 / 绑定版本可用（按用例改写）。 */
let installed = new Set(['ipadic', 'unidic', 'ko-dic', 'cc-cedict']);
let usable = new Set(['ipadic', 'unidic', 'ko-dic', 'cc-cedict']);
let effective = 'ipadic';
/** 收到的 `/api/tokenize` 请求体（断言「带没带 previewDictionary」）。 */
const tokenizeRequests = [];

const buildItems = () =>
  ITEM_META.map(([id, label, language, configurable]) => ({
    id,
    label,
    description: `${label} desc`,
    language,
    configurable,
    approxSizeBytes: 1_000_000,
    minBindingVersion: '5.0.0',
    available: usable.has(id),
    installed: installed.has(id),
    usable: usable.has(id),
    installedVersion: installed.has(id) ? '6.2.0' : null,
    effective: language === 'ja' ? id === effective : language === 'zh' ? id === 'cc-cedict' : false,
    selected: language === 'ja' ? id === effective : language === 'zh' ? id === 'cc-cedict' : false,
    downloading: false,
    progressPercent: null,
    receivedBytes: 0,
    totalBytes: 0,
    error: null,
    sha256Pinned: true
  }));

const jsonResponse = (payload) => ({ ok: true, status: 200, json: async () => payload });

const languageOf = (id) => ITEM_META.find(([itemId]) => itemId === id)?.[2] ?? 'ja';

globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.includes('/api/tokenizer-dictionaries')) {
    return jsonResponse({
      bindingVersion: '6.2.0',
      rebuilding: false,
      ja: { desired: effective, effective, rebuildRequired: false },
      zh: { desired: 'cc-cedict', effective: 'cc-cedict', rebuildRequired: false },
      items: buildItems()
    });
  }
  if (url.includes('/api/tokenize')) {
    const body = JSON.parse(init?.body ?? '{}');
    tokenizeRequests.push(body);
    const dictionary = body.previewDictionary ?? effective;
    const language = languageOf(dictionary);
    return jsonResponse({
      lines: [],
      lineCount: 0,
      tokenCount: 0,
      engine: {
        mode: 'normal',
        dictionary,
        language,
        // 试跑语义仍只对日语成立（ADR-0020），与主进程 `handleTokenize` 同规则。
        previewDictionary: language === 'ja' && dictionary !== effective ? dictionary : null
      },
      elapsedMs: 1
    });
  }
  throw new Error(`测试夹具未登记的端点: ${url}`);
};

const { useTokenizer } = await import('../src/renderer/composables/useTokenizer.ts');

test('下拉只列「已安装且可用」的词典，语种来自状态接口', async () => {
  installed = new Set(['ipadic', 'unidic', 'ko-dic', 'cc-cedict']);
  usable = new Set(['ipadic', 'unidic', 'ko-dic', 'cc-cedict']); // sudachidict 绑定版本不可用
  effective = 'ipadic';

  const tokenizer = useTokenizer();
  await tokenizer.loadPreviewOptions();

  assert.equal(tokenizer.effectiveDictionary.value, 'ipadic');
  assert.deepEqual(
    tokenizer.previewOptions.value.map((option) => option.id),
    ['ipadic', 'unidic', 'cc-cedict', 'ko-dic'],
    '未安装（ipadic-neologd / jieba）与不可用（sudachidict）的词典都不得出现在下拉里'
  );
  assert.equal(
    tokenizer.previewOptions.value.find((option) => option.id === 'ko-dic')?.language,
    'ko',
    '语种必须取状态接口的 language，renderer 不另写映射'
  );
});

test('试跑提示只在「非生效的日语候选词典」出现', async () => {
  installed = new Set(['ipadic', 'unidic', 'ko-dic', 'cc-cedict']);
  usable = new Set(['ipadic', 'unidic', 'ko-dic', 'cc-cedict']);
  effective = 'ipadic';

  const tokenizer = useTokenizer();
  await tokenizer.loadPreviewOptions();

  tokenizer.previewDictionary.value = 'unidic';
  assert.equal(tokenizer.isPreviewing.value, true, '非生效的日语候选词典是试跑，必须提示索引未重建');
  assert.equal(tokenizer.previewLabel.value, 'UniDic');

  tokenizer.previewDictionary.value = 'ko-dic';
  assert.equal(tokenizer.isPreviewing.value, false, 'zh/ko 只切本页语种，不得提示索引未重建');

  tokenizer.previewDictionary.value = 'cc-cedict';
  assert.equal(tokenizer.isPreviewing.value, false);

  tokenizer.previewDictionary.value = 'ipadic';
  assert.equal(tokenizer.isPreviewing.value, false, '选回当前生效词典不是试跑');

  tokenizer.previewDictionary.value = '';
  assert.equal(tokenizer.isPreviewing.value, false);
});

test('选中词典随请求下发，摘要按服务端返回的语种展示', async () => {
  installed = new Set(['ipadic', 'unidic', 'ko-dic', 'cc-cedict']);
  usable = new Set(['ipadic', 'unidic', 'ko-dic', 'cc-cedict']);
  effective = 'ipadic';
  tokenizeRequests.length = 0;

  const tokenizer = useTokenizer();
  await tokenizer.loadPreviewOptions();

  tokenizer.inputText.value = '金輪際';
  tokenizer.previewDictionary.value = 'ko-dic';
  await tokenizer.analyze();
  assert.deepEqual(tokenizeRequests.at(-1), { text: '金輪際', previewDictionary: 'ko-dic' });

  // 未选词典（「当前词典」）时请求体不带 previewDictionary，服务端按生效词典 + ja 处理。
  tokenizer.previewDictionary.value = '';
  await tokenizer.analyze();
  assert.deepEqual(tokenizeRequests.at(-1), { text: '金輪際' });
});

test('已选词典变为不可用时退回「当前词典」（不留悬空选择）', async () => {
  installed = new Set(['ipadic', 'unidic', 'ko-dic', 'cc-cedict']);
  usable = new Set(['ipadic', 'unidic', 'ko-dic', 'cc-cedict']);
  effective = 'ipadic';

  const tokenizer = useTokenizer();
  await tokenizer.loadPreviewOptions();

  tokenizer.previewDictionary.value = 'cc-cedict';
  // 用户在设置页把它删了，随后重新进入调试页（进页会重新取数）。
  installed = new Set(['ipadic', 'unidic', 'ko-dic']);
  usable = new Set(['ipadic', 'unidic', 'ko-dic']);
  await tokenizer.loadPreviewOptions();

  assert.equal(tokenizer.previewDictionary.value, '', '失效选择必须回落到当前生效词典');
  assert.equal(
    tokenizer.previewOptions.value.some((option) => option.id === 'cc-cedict'),
    false,
    '已删除的词典不得留在下拉里'
  );
});

test('分词页下拉选项带语言前缀、选定框只显示纯词典名；设置页分组标题醒目展示', () => {
  const tokenizerView = fs.readFileSync(path.join(renderer, 'views', 'TokenizerView.vue'), 'utf8');
  const dictPanel = fs.readFileSync(path.join(renderer, 'components', 'TokenizerDictionaryPanel.vue'), 'utf8');

  assert.match(tokenizerView, /import \{[\s\S]*languageLabel[\s\S]*\} from '\.\.\/utils\/displayLabels\.js'/);
  assert.match(tokenizerView, /languageLabel\(option\.language\)/);
  assert.match(tokenizerView, /formatDropdownOptionLabel/);
  assert.match(tokenizerView, /<SelectValue[^>]*>\{\{\s*selectedDictionaryLabel\s*\}\}<\/SelectValue>/);
  assert.match(tokenizerView, /effectiveDictionaryOptionLabel \|\| t\('tokenizer\.currentDictionary'\)/);
  assert.match(tokenizerView, /formatDropdownOptionLabel\(option\)/);

  assert.match(dictPanel, /<h5[^>]*text-\[13px\] font-semibold text-\[var\(--ok-text-primary\)\][^>]*>/);
  assert.match(dictPanel, /\{\{\s*group\.title\s*\}\}/);
});
