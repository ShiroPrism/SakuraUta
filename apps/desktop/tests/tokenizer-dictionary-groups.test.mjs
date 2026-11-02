/**
 * 设置页「分词词典」分组与可选用判定的纯函数回归（ADR-0020）。
 *
 * 不挂 SFC、不启动 Electron：分组口径（日语四项 / 其他语言两项）与
 * 「ko / zh 永不出现选用」是这条 UI 的两个结构不变量，钉在纯函数层最省事，
 * 也避免为可测性把面板拆成两个组件。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { canRemoveTokenizerDictionary, canSelectTokenizerDictionary, groupTokenizerDictionaries } =
  await import('../src/renderer/utils/tokenizerDictionary.ts');

/** 与服务端 `getDictionaryStatus` 返回项同形的夹具（顺序即展示顺序）。 */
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

test('按语言分组：日语四项归 ja、ko/zh 归 other，且组内保持输入顺序', () => {
  const { ja, other } = groupTokenizerDictionaries(items);

  assert.deepEqual(
    ja.map((item) => item.id),
    ['ipadic', 'ipadic-neologd', 'unidic', 'sudachidict']
  );
  assert.deepEqual(
    other.map((item) => item.id),
    ['ko-dic', 'cc-cedict']
  );
  assert.equal(ja.length + other.length, items.length, '分组不得丢弃或复制任何项');
});

test('分组不改变输入数组（纯函数，不留副作用）', () => {
  const snapshot = items.map((item) => item.id);
  groupTokenizerDictionaries(items);
  assert.deepEqual(
    items.map((item) => item.id),
    snapshot
  );
});

test('空列表 → 两组都是空数组（面板可据此不渲染分组标题）', () => {
  const { ja, other } = groupTokenizerDictionaries([]);
  assert.deepEqual(ja, []);
  assert.deepEqual(other, []);
});

test('「选用」只对已安装且未被选中的日语可配置项成立', () => {
  const byId = new Map(items.map((item) => [item.id, item]));
  assert.equal(canSelectTokenizerDictionary(byId.get('ipadic-neologd')), true, '已安装未选中的日语项可选用');
  assert.equal(canSelectTokenizerDictionary(byId.get('ipadic')), false, '已选中项不再提供选用');
  assert.equal(canSelectTokenizerDictionary(byId.get('sudachidict')), false, '未安装不得选用（选了跑不起来）');
});

test('ko / zh 永不提供「选用」——即使已安装、且被误标为选中/生效', () => {
  for (const item of items.filter((entry) => entry.language !== 'ja')) {
    assert.equal(canSelectTokenizerDictionary(item), false, `${item.id} 不得出现选用按钮`);

    // 服务端对 ko/zh 的 selected/effective 恒 false；即便夹具把它们标真，按钮也不能出现。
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
