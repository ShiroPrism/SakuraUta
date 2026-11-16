#!/usr/bin/env node
/**
 * 召回候选 golden 门禁（09-30-search-recall-single / ADR-0039 / 审计 A-03）。
 *
 * 钉住什么：`@okashi/nlp` 的 `buildSearchCandidates`（召回编排的**单一实现**）
 * 在 desktop / CLI 两套固化 flag-set（`SEARCH_CANDIDATE_PRESETS`）下，对门禁词表
 * 输出的候选数组与 `tests/fixtures/search-recall-golden.json` **逐位相同**
 * （顺序敏感 —— 调用方 `slice(0, SEARCH_CANDIDATE_BUDGET)` 使插入序成为可观察行为）。
 * desktop 侧额外比对 `wordLayer`（「整词优先早退」路径直接消费它，不截断、不带 primaryTerm）。
 *
 * 本门禁**直接调 builder**，不依赖任何调用方的本地包装函数是否存在
 * （否则调用方重构会被迫同步改门禁形态，回滚时两边互相卡住）。
 *
 * 环境无关性：不需要曲库 DB（候选生成是纯函数：词 → 分析 → 候选数组）；
 * 只需要 pin 版本的分词词典（`pnpm fetch:dicts`，AGENTS.md 列为新环境既定前置）。
 * ⚠️ 刻意**不加载用户词典**（`data/user-dict` 是 gitignore 的用户数据，
 * 加载它会让 golden 随机器变化）；也不读 `data/settings.json` 的词典选择
 * （固定 ipadic 默认 + cc-cedict 双路，与 golden 捕获时一致）。
 *
 * 失败时的纪律：**golden 变了绝不许改 golden 来「通过」**。逐位 diff 找出第一个不同下标，
 * 回 `packages/nlp/src/search-candidates.ts` 的模块头「## 层序」核对三层顺序
 * （L1 词形层 → L2 token 层 → L3 汉字变体层，含「hiraganaWord 仅当 ≠ normalizedWord 才入列」
 * 与「動詞変形有两道 isLikelyJapaneseText 闸」这两个易漏细节），修 builder 直到 golden 复原。
 * 唯一允许更新 golden 的场景 = **有意的**行为改变（例：0.38.0 给 CLI 打开 romaji 归一化），
 * 且必须独立 commit、并且既有词的条目零变化。取舍背景见 ADR-0039。
 *
 * 运行：
 *   pnpm check:search-recall
 *   node node_modules/tsx/dist/cli.mjs --test "tests/check-search-recall.mjs"
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const GOLDEN_PATH = path.join(HERE, 'fixtures', 'search-recall-golden.json');

/**
 * 门禁词表（packages/AGENTS.md 回归词的权威化身）。
 * - 假名/汉字跨形：可愛い・かわいい、痛い、だます・騙す
 * - 動詞変形分歧（CLI 超集）：押し寄せる、仕込む、騙す、だます
 * - 跨语言汉字（ADR-0009 双路）：梦→夢、铁/鐵→鉄、愛、風
 * - 食べて寝る = **整词优先早退触发词**（无空白 + ≥2 个 content token 且全部 `動詞*`，
 *   已用 shouldPreferWholeWordSearch 的逻辑实测确认触发）—— 钉住早退路径消费的 wordLayer。
 * - 步骤 5（R6）追加 romaji 探针：kawaii、damasu、itai（CLI 归一化修复前后各捕获一次）。
 * - ADR-0063 追加英语屈折探针：build / built、angel / angels、better、rose、saw。
 */
const WORDS = [
  '可愛い',
  'かわいい',
  '痛い',
  '押し寄せる',
  '仕込む',
  '騙す',
  'だます',
  '梦',
  '铁',
  '鐵',
  '愛',
  '風',
  '食べて寝る',
  // R6（步骤 5）追加的 romaji 探针：CLI normalizeRomaji false→true 前后各捕获一次，
  // 使「有意的行为改变」在 golden diff 里只落在这三个词的 cli 条目上。
  'kawaii',
  'damasu',
  'itai',
  'build',
  'built',
  'angel',
  'angels',
  'better',
  'rose',
  'saw'
];

let nlp;
try {
  // 直接吃 nlp 源码（tsx 转译），避免 dist 陈旧造成假绿；
  // 其内部对 @okashi/core 的解析走 workspace dist（core 需要先 build）。
  nlp = await import('../packages/nlp/src/index.ts');
} catch (error) {
  console.error(`无法加载 @okashi/nlp：${error instanceof Error ? error.message : String(error)}`);
  console.error('请先执行：pnpm install && pnpm --filter @okashi/core build');
  process.exit(1);
}

const { LinderaAnalyzer, buildSearchCandidates, resolveDictPaths, SEARCH_CANDIDATE_PRESETS } = nlp;

const dictPaths = resolveDictPaths(ROOT);
for (const required of [dictPaths.ipadic, dictPaths.ccCedict]) {
  if (!existsSync(required)) {
    console.error(`缺少分词词典：${required}`);
    console.error('请先执行 pnpm fetch:dicts');
    process.exit(1);
  }
}

if (!existsSync(GOLDEN_PATH)) {
  console.error(`缺少 golden：${GOLDEN_PATH}`);
  console.error('golden 是已提交的回归资产；若确实丢失，按任务 implement.md 步骤 2 从当前真实代码重新捕获并人工审查。');
  process.exit(1);
}

const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8'));

// 不传 userDictDir ⇒ 不加载用户词典（见文件头「环境无关性」）。
const analyzer = new LinderaAnalyzer({ dictDir: dictPaths.dictDir });

/** 顺序敏感的逐位比对；失败信息给出第一个不同下标与两侧值（design.md §7）。 */
function assertSameSequence(word, flagSet, expected, actual) {
  assert.ok(Array.isArray(expected), `${word} [${flagSet}] golden 条目缺失或不是数组`);
  if (expected.length !== actual.length) {
    const limit = Math.max(expected.length, actual.length);
    let firstDiff = -1;
    for (let i = 0; i < limit; i += 1) {
      if (expected[i] !== actual[i]) {
        firstDiff = i;
        break;
      }
    }
    assert.fail(
      `${word} [${flagSet}] 候选长度不同：期望 ${expected.length}，实际 ${actual.length}；` +
        `第一个不同下标 ${firstDiff}：期望 ${JSON.stringify(expected[firstDiff])}，实际 ${JSON.stringify(actual[firstDiff])}`
    );
  }
  for (let i = 0; i < expected.length; i += 1) {
    if (expected[i] !== actual[i]) {
      assert.fail(
        `${word} [${flagSet}] 第一个不同下标 ${i}：期望 ${JSON.stringify(expected[i])}，实际 ${JSON.stringify(actual[i])}`
      );
    }
  }
}

test('门禁词表与 golden 键一致（加词必须同步捕获 golden）', () => {
  assert.deepEqual([...Object.keys(golden)].sort(), [...WORDS].sort());
});

test('desktop flag-set：candidates 与 wordLayer 逐位等于 golden', async () => {
  for (const word of WORDS) {
    const built = await buildSearchCandidates(word, analyzer, SEARCH_CANDIDATE_PRESETS.desktop);
    assertSameSequence(word, 'desktop', golden[word].desktop, built.candidates);
    assertSameSequence(word, 'desktopWordLayer', golden[word].desktopWordLayer, built.wordLayer);
  }
});

test('cli flag-set：candidates 逐位等于 golden', async () => {
  for (const word of WORDS) {
    const built = await buildSearchCandidates(word, analyzer, SEARCH_CANDIDATE_PRESETS.cli);
    assertSameSequence(word, 'cli', golden[word].cli, built.candidates);
  }
});
