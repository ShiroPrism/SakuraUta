/**
 * 设置页「分词词典」按钮可见性（ADR-0020 / ADR-0054）。
 *
 * 官方设置页只展示四套日语词典；这里钉住选用 / 删除的纯函数判定，
 * 不依赖 SFC 或 Electron。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { canRemoveTokenizerDictionary, canSelectTokenizerDictionary } =
  await import('../src/renderer/utils/tokenizerDictionary.ts');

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
  buildItem('ko-dic', 'Korean (ko-dic)', 'ko', false),
  buildItem('cc-cedict', 'Chinese (CC-CEDICT)', 'zh', false)
];

test('「选用」只对已安装且未被选中的日语可配置项成立', () => {
  const byId = new Map(items.map((item) => [item.id, item]));
  assert.equal(canSelectTokenizerDictionary(byId.get('ipadic-neologd')), true, '已安装未选中的日语项可选用');
  assert.equal(canSelectTokenizerDictionary(byId.get('ipadic')), false, '已选中项不再提供选用');
  assert.equal(canSelectTokenizerDictionary(byId.get('sudachidict')), false, '未安装不得选用（选了跑不起来）');
});

test('ko / zh 永不提供「选用」——即使已安装、且被误标为选中/生效', () => {
  for (const item of items.filter((entry) => entry.language !== 'ja')) {
    assert.equal(canSelectTokenizerDictionary(item), false, `${item.id} 不得出现选用按钮`);

    const forced = { ...item, selected: true, effective: true };
    assert.equal(canSelectTokenizerDictionary(forced), false, `${item.id} 被误标为选中时仍不得可选用`);
  }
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
