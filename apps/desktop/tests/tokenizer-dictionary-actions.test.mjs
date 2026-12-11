/**
 * 设置页「分词词典」按钮可见性（ADR-0020 / ADR-0057）。
 *
 * 设置页展示 7 套；这里钉住选用 / 删除的纯函数判定，不依赖 SFC 或 Electron。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const {
  canRemoveTokenizerDictionary,
  canRestoreTokenizerDictionary,
  canSelectTokenizerDictionary,
  isBundledTokenizerDictionary
} = await import('../src/renderer/utils/tokenizerDictionary.ts');
const here = path.dirname(fileURLToPath(import.meta.url));
const dictionaryPanel = fs.readFileSync(
  path.join(here, '..', 'src', 'renderer', 'components', 'TokenizerDictionaryPanel.vue'),
  'utf8'
);

const buildItem = (id, label, language, configurable, overrides = {}) => ({
  id,
  label,
  description: `${label} desc`,
  language,
  configurable,
  approxSizeBytes: 1_000_000,
  minBindingVersion: '5.0.0',
  available: true,
  installed: true,
  usable: true,
  installedVersion: '6.2.0',
  effective: false,
  selected: false,
  downloading: false,
  progressPercent: null,
  receivedBytes: 0,
  totalBytes: 0,
  error: null,
  sha256Pinned: true,
  ...overrides
});

const items = [
  buildItem('ipadic', 'IPADIC', 'ja', true, { effective: true, selected: true }),
  buildItem('ipadic-neologd', 'IPADIC NEologd', 'ja', true),
  buildItem('unidic', 'UniDic', 'ja', true),
  buildItem('sudachidict', 'SudachiDict', 'ja', true, { installed: false, installedVersion: null }),
  buildItem('ko-dic', 'ko-dic', 'ko', false),
  buildItem('cc-cedict', 'CC-CEDICT', 'zh', true),
  buildItem('jieba', 'Jieba', 'zh', true)
];

test('「选用」对已安装且未被选中的日语 / 中文可配置项成立', () => {
  const byId = new Map(items.map((item) => [item.id, item]));
  assert.equal(canSelectTokenizerDictionary(byId.get('ipadic-neologd')), true, '已安装未选中的日语项可选用');
  assert.equal(canSelectTokenizerDictionary(byId.get('ipadic')), false, '已选中项不再提供选用');
  assert.equal(canSelectTokenizerDictionary(byId.get('sudachidict')), false, '未安装不得选用（选了跑不起来）');
  assert.equal(canSelectTokenizerDictionary(byId.get('cc-cedict')), true, '已安装未选中的中文项可选用');
  assert.equal(canSelectTokenizerDictionary(byId.get('jieba')), true, '已安装未选中的中文项可选用');
});

test('ko 永不提供「选用」——安装即生效', () => {
  const ko = items.find((item) => item.id === 'ko-dic');
  assert.ok(ko);
  assert.equal(canSelectTokenizerDictionary(ko), false, '韩语只有一套，不出现选用按钮');

  const forced = { ...ko, selected: true, effective: true };
  assert.equal(canSelectTokenizerDictionary(forced), false, '即使被标为选中/生效也不得可选用');
});

test('canRemove：目录可用或 pin 精确已安装才可删；下载中不可', () => {
  assert.equal(canRemoveTokenizerDictionary(buildItem('a', 'A', 'ja', true)), true);
  assert.equal(
    canRemoveTokenizerDictionary(buildItem('b', 'B', 'ja', true, { usable: false })),
    true,
    'pin 精确已安装（installed=true）仍可删'
  );
  assert.equal(
    canRemoveTokenizerDictionary(buildItem('c', 'C', 'ja', true, { installed: false, usable: false })),
    false,
    '未安装且目录不可用不可删'
  );
  assert.equal(
    canRemoveTokenizerDictionary(buildItem('e', 'E', 'ja', true, { installed: false, usable: true })),
    true,
    '目录可用但 pin 不精确也可删（不能只看 installed）'
  );
  assert.equal(
    canRemoveTokenizerDictionary(buildItem('d', 'D', 'ja', true, { downloading: true })),
    false,
    '下载中不可删'
  );
});

test('内置只读词典可停用、从其他词典切回，并可从删除状态恢复', () => {
  const bundled = buildItem('ipadic', 'IPADIC', 'ja', true, { bundled: true, effective: true, selected: true });
  const bundledUnselected = buildItem('ipadic', 'IPADIC', 'ja', true, {
    bundled: true,
    effective: false,
    selected: false,
    installed: true,
    usable: true
  });
  const deleted = buildItem('ipadic', 'IPADIC', 'ja', true, {
    bundled: true,
    deleted: true,
    installed: false,
    usable: false
  });
  assert.equal(isBundledTokenizerDictionary(bundled), true);
  assert.equal(canRemoveTokenizerDictionary(bundled), false, '生效中的内置词典必须先切走再删除');
  assert.equal(canRemoveTokenizerDictionary(bundledUnselected), true, '切到其他词典后内置 IPADIC 可删除');
  assert.equal(canSelectTokenizerDictionary(bundled), false, '已生效且已选择的内置项不需要选用');
  assert.equal(canSelectTokenizerDictionary(bundledUnselected), true, '用户应能从其他日语词典切回内置 IPADIC');
  assert.equal(canRestoreTokenizerDictionary(deleted), true);
  assert.equal(canSelectTokenizerDictionary(deleted), false);
  assert.equal(canRemoveTokenizerDictionary(deleted), false);
});

test('设置页标明内置只读状态，隐藏内置词典的下载动作并解释压缩尺寸', () => {
  assert.match(dictionaryPanel, /v-if="item\.bundled"/);
  assert.match(dictionaryPanel, /t\('dictionary\.tokenizer\.badgeBundledReadOnly'\)/);
  assert.match(dictionaryPanel, /v-if="!item\.bundled && !item\.installed"/);
  assert.match(dictionaryPanel, /v-if="!item\.bundled && item\.installed"/);
  assert.match(dictionaryPanel, /canRestoreTokenizerDictionary\(item\)/);
  assert.match(dictionaryPanel, /t\('dictionary\.tokenizer\.sizeGuidance'\)/);
});
