/**
 * 目录保存的词典守卫（ADR-0020 / ADR-0068）。
 *
 * `hasPendingDictionaryRebuild` 必须用与查询 / 重建同一套 resolve 规则比较
 * desired 与 effective；这里用临时 workspace + settings.json 验证两种语言。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { hasPendingDictionaryRebuild } from '../src/main/services/workspaceConfig.ts';

async function withWorkspace(dictionary, run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'okashi-dict-guard-'));
  const previousRoot = process.env.OKASHI_APP_ROOT;
  const previousJa = process.env.OKASHI_TOKENIZER_DICT_JA;
  const previousZh = process.env.OKASHI_TOKENIZER_DICT_ZH;
  process.env.OKASHI_APP_ROOT = root;
  delete process.env.OKASHI_TOKENIZER_DICT_JA;
  delete process.env.OKASHI_TOKENIZER_DICT_ZH;
  try {
    await mkdir(path.join(root, 'data'), { recursive: true });
    await writeFile(
      path.join(root, 'data', 'settings.json'),
      JSON.stringify({ tokenizerDictionary: dictionary }, null, 2),
      'utf8'
    );
    await run();
  } finally {
    if (previousRoot === undefined) {
      delete process.env.OKASHI_APP_ROOT;
    } else {
      process.env.OKASHI_APP_ROOT = previousRoot;
    }
    if (previousJa === undefined) {
      delete process.env.OKASHI_TOKENIZER_DICT_JA;
    } else {
      process.env.OKASHI_TOKENIZER_DICT_JA = previousJa;
    }
    if (previousZh === undefined) {
      delete process.env.OKASHI_TOKENIZER_DICT_ZH;
    } else {
      process.env.OKASHI_TOKENIZER_DICT_ZH = previousZh;
    }
    await rm(root, { recursive: true, force: true });
  }
}

test('desired === effective（含缺省）时无待重建', async () => {
  await withWorkspace({}, async () => {
    assert.equal(await hasPendingDictionaryRebuild(), false);
  });
  await withWorkspace({ ja: 'ipadic', effectiveJa: 'ipadic', zh: 'cc-cedict', effectiveZh: 'cc-cedict' }, async () => {
    assert.equal(await hasPendingDictionaryRebuild(), false);
  });
});

test('日语或中文 desired !== effective 时判定待重建', async () => {
  await withWorkspace({ ja: 'unidic', effectiveJa: 'ipadic' }, async () => {
    assert.equal(await hasPendingDictionaryRebuild(), true);
  });
  await withWorkspace({ zh: 'jieba', effectiveZh: 'cc-cedict' }, async () => {
    assert.equal(await hasPendingDictionaryRebuild(), true);
  });
});
