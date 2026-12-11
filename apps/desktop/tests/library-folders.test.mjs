/**
 * 桌面端 **renderer 层** 的回归测试入口（`pnpm --filter @okashi/desktop test:renderer`，
 * 或根目录 `pnpm check:renderer`）。
 *
 * 为什么这个入口必须落在 `apps/desktop/` 而不是根 `tests/`：
 * renderer 的 composable 依赖 `vue`，而根 `node_modules` 里**没有** `vue`
 * （实测根 `tests/*.mjs` 里 `import 'vue'` 会 `ERR_MODULE_NOT_FOUND`）。
 * 放在这里就能用上 `apps/desktop/node_modules` 的 `vue` + 本包 devDependency 的 `tsx`。
 *
 * 新增脚本的规矩（与根 `tests/` 同口径）：
 * - 文件名 `<主题>.test.mjs`，用 `node:test` + `node:assert/strict`；
 * - **环境无关**：不读真实磁盘、不连网络、不依赖运行中的应用；真实路径只作参数传入；
 * - 只测**纯派生逻辑**（composable / utils）。需要元素真值或真实数据的验收属于实机走查，
 *   不属于这里；实机探针走 `scripts/cdp-eval.mjs`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';
import { ORPHAN_NODE_ID, useLibraryFolders } from '../src/renderer/composables/useLibraryFolders.ts';
import { setUiLocale } from '../src/renderer/i18n/index.ts';

setUiLocale('zh-CN');

/** 造一条 `SongMeta`；只填被测逻辑要用的字段。 */
function song(songId, { rootPath = null, relativeDir = null, dirPath = '', fileSize = 1000 } = {}) {
  return {
    songId,
    title: songId,
    artist: 'artist',
    album: '',
    hasCover: false,
    fileSize,
    modifiedAt: 0,
    duration: 0,
    rootPath,
    relativeDir,
    dirPath
  };
}

function setup(songs, roots, requestedId = null) {
  const songsRef = ref(songs);
  const rootsRef = ref(roots);
  const requestedRef = ref(requestedId);
  const api = useLibraryFolders({ songs: songsRef, roots: rootsRef, requestedId: requestedRef });
  return { api, songsRef, rootsRef, requestedRef };
}

/** 遍历整棵树（含未归属哨兵）。 */
function walk(nodes, out = []) {
  for (const node of nodes) {
    out.push(node);
    walk(node.children, out);
  }
  return out;
}

/** 独立实现的"子树歌数"，用于与被测计数对拍（刻意不复用被测代码）。 */
function countSubtree(node) {
  return node.directCount + node.children.reduce((sum, child) => sum + countSubtree(child), 0);
}

const FIXTURE_ROOTS = ['F:\\Root'];
const FIXTURE_SONGS = [
  song('s1', { rootPath: 'F:\\Root', relativeDir: '', dirPath: 'F:\\Root', fileSize: 10 }),
  song('s2', { rootPath: 'F:\\Root', relativeDir: 'A', dirPath: 'F:\\Root\\A', fileSize: 100 }),
  song('s3', { rootPath: 'F:\\Root', relativeDir: 'A', dirPath: 'F:\\Root\\A', fileSize: 100 }),
  song('s4', { rootPath: 'F:\\Root', relativeDir: 'A/sub', dirPath: 'F:\\Root\\A\\sub', fileSize: 1000 }),
  song('s5', { rootPath: 'F:\\Root', relativeDir: 'A/sub', dirPath: 'F:\\Root\\A\\sub', fileSize: 1000 }),
  song('s6', { rootPath: 'F:\\Root', relativeDir: 'A/sub', dirPath: 'F:\\Root\\A\\sub', fileSize: 1000 }),
  song('s7', { rootPath: 'F:\\Root', relativeDir: 'B', dirPath: 'F:\\Root\\B', fileSize: 10000 })
];

test('递归计数三处自洽：节点 songCount === 独立子树数 === selectedSongs.length', () => {
  const { api } = setup(FIXTURE_SONGS, FIXTURE_ROOTS);

  const root = api.tree.value[0];
  assert.equal(root.id, 'F:\\Root');
  assert.equal(root.directCount, 1, '根下直存 1 首（relativeDir === ""）');
  assert.equal(root.songCount, 7, '根子树 1 + 5 + 1');

  for (const node of walk(api.tree.value)) {
    assert.equal(node.songCount, countSubtree(node), `${node.id} 的 songCount 必须等于独立子树数`);
    assert.equal(
      node.songCount,
      node.directCount + node.children.reduce((sum, child) => sum + child.songCount, 0),
      `${node.id} 的 songCount 必须等于 本层 + Σ子节点`
    );
    assert.ok(node.songCount > 0, `${node.id} 不该出现 0 首的节点`);
  }

  // 右栏列表长度与左栏数字同源（AC3）：逐节点核对
  const { api: lookup } = setup(FIXTURE_SONGS, FIXTURE_ROOTS, 'F:\\Root\\A');
  assert.equal(lookup.selectedNode.value.id, 'F:\\Root\\A');
  assert.equal(lookup.selectedNode.value.songCount, 5);
  assert.equal(lookup.selectedSongs.value.length, 5, '递归：A 本层 2 首 + sub 3 首');
  assert.equal(lookup.selectedTotalSize.value, 100 + 100 + 1000 * 3);
});

test('节点身份恒等于主进程给的 dirPath（含根下直存与中文目录名）', () => {
  const roots = ['F:\\Music'];
  const songs = [
    song('a', { rootPath: 'F:\\Music', relativeDir: 'jp/暫存区', dirPath: 'F:\\Music\\jp\\暫存区' }),
    song('b', { rootPath: 'F:\\Music', relativeDir: 'jp', dirPath: 'F:\\Music\\jp' }),
    song('c', { rootPath: 'F:\\Music', relativeDir: '', dirPath: 'F:\\Music' })
  ];
  const { api } = setup(songs, roots);

  const jp = api.nodeIndex.value.get('F:\\Music\\jp');
  const temporary = api.nodeIndex.value.get('F:\\Music\\jp\\暫存区');
  assert.ok(jp, '中间节点 id 必须是主进程会给出的 dirPath 真值');
  assert.ok(temporary, '中文目录名不得被改写（大小写/编码只能用于比较）');
  assert.equal(temporary.relativePath, 'jp/暫存区');
  assert.equal(api.nodeIndex.value.get('F:\\Music').directCount, 1, 'relativeDir === "" 落在根节点自己身上');
});

test('顶层 = 配置的根（0 首也保留），同级按 name 码点序', () => {
  const roots = ['F:\\Empty', 'F:\\Root'];
  const { api } = setup(FIXTURE_SONGS, roots);

  assert.deepEqual(
    api.tree.value.map((node) => node.id),
    ['F:\\Empty', 'F:\\Root'],
    '顺序 = 配置顺序；0 首的根仍要出现（AC2）'
  );
  assert.equal(api.tree.value[0].songCount, 0);

  const root = api.tree.value[1];
  assert.deepEqual(
    root.children.map((child) => child.name),
    ['A', 'B'],
    '同级按 name 码点序（与右栏「文件路径」序同族）'
  );
  assert.equal(api.directoryCount.value, 5, '计入全部节点：Empty + Root + A + sub + B');
});

test('未归属：rootPath 不在 roots 或 relativeDir 为 null ⇒ 单一平铺节点，不静默消失', () => {
  const roots = ['F:\\Root'];
  const songs = [
    song('ok', { rootPath: 'F:\\Root', relativeDir: 'A', dirPath: 'F:\\Root\\A' }),
    song('stale', { rootPath: 'F:\\Gone', relativeDir: 'x', dirPath: 'F:\\Gone\\x' }),
    song('legacy', { rootPath: null, relativeDir: null, dirPath: 'F:\\Whatever' })
  ];
  const { api } = setup(songs, roots);

  const orphan = api.tree.value.find((node) => node.id === ORPHAN_NODE_ID);
  assert.ok(orphan, '必须出现「未归属」节点');
  assert.equal(orphan.songCount, 2);
  assert.equal(orphan.children.length, 0, '其下平铺，不再按绝对目录分层');
  assert.equal(orphan.relativePath, '');

  assert.equal(
    walk(api.tree.value).reduce((sum, node) => sum + node.directCount, 0),
    songs.length,
    '每一首歌都必须落在某个节点上（不丢歌）'
  );
});

test('展开态：默认只展开根、toggle 可逆、resetExpansion 复位', () => {
  const { api } = setup(FIXTURE_SONGS, FIXTURE_ROOTS);

  assert.deepEqual(
    api.rows.value.map((row) => row.node.name),
    ['Root', 'A', 'B'],
    '默认只展开根 ⇒ 只见第二层'
  );
  assert.deepEqual(
    api.rows.value.map((row) => row.isExpanded),
    [true, false, false],
    '「默认只展开根」= 根展开、第二层不展开（不是所有行都折叠）'
  );

  api.toggleExpand('F:\\Root\\A');
  assert.deepEqual(
    api.rows.value.map((row) => row.node.name),
    ['Root', 'A', 'sub', 'B'],
    '展开 A 后才出现第三层'
  );
  assert.deepEqual(
    api.rows.value.map((row) => row.depth),
    [0, 1, 2, 1],
    'depth 用于缩进（8 + depth * 12）'
  );

  api.toggleExpand('F:\\Root\\A');
  assert.deepEqual(
    api.rows.value.map((row) => row.node.name),
    ['Root', 'A', 'B'],
    '折叠可逆'
  );

  api.toggleExpand('F:\\Root\\A');
  api.resetExpansion();
  assert.deepEqual(
    api.rows.value.map((row) => row.node.name),
    ['Root', 'A', 'B'],
    'resetExpansion 回到"只展开根"'
  );
});

test('选中回落链：命中 query → 用它；失效 / 为空 → 第一个有歌的节点；空库 → null', () => {
  const hit = setup(FIXTURE_SONGS, FIXTURE_ROOTS, 'F:\\Root\\B');
  assert.equal(hit.api.selectedNode.value.id, 'F:\\Root\\B');

  const miss = setup(FIXTURE_SONGS, FIXTURE_ROOTS, 'F:\\Root\\__NO_SUCH__');
  assert.equal(miss.api.selectedNode.value.id, 'F:\\Root', '失效 id 不得停成空态');

  const none = setup(FIXTURE_SONGS, FIXTURE_ROOTS, null);
  assert.equal(none.api.selectedNode.value.id, 'F:\\Root');

  const empty = setup([], FIXTURE_ROOTS, null);
  assert.equal(empty.api.selectedNode.value, null);
  assert.deepEqual(empty.api.selectedSongs.value, []);
  assert.equal(empty.api.emptyHint.value, undefined, '库空 → 用组件自带文案');
});

test('emptyHint 区分「库空」与「该目录 0 首」', () => {
  const roots = ['F:\\Empty', 'F:\\Root'];
  const { api } = setup(FIXTURE_SONGS, roots, 'F:\\Empty');
  assert.equal(api.selectedNode.value.id, 'F:\\Empty');
  assert.deepEqual(api.selectedSongs.value, []);
  assert.equal(api.emptyHint.value, '此目录下暂无已入库歌曲');
});

test('歌曲顺序变化不影响计数（树的形状只由目录决定）', () => {
  const shuffled = [...FIXTURE_SONGS].reverse();
  const { api } = setup(shuffled, FIXTURE_ROOTS);
  assert.equal(api.tree.value[0].songCount, 7);
  assert.deepEqual(
    walk(api.tree.value).map((node) => node.id),
    ['F:\\Root', 'F:\\Root\\A', 'F:\\Root\\A\\sub', 'F:\\Root\\B']
  );
});

test('expandAll / collapseAll / resetExpansion 三者语义不同，且都不动选中', () => {
  // 选一个非根目录，用于证明批量展开合上不会顺带改选中（选中归路由 query）
  const { api } = setup(FIXTURE_SONGS, FIXTURE_ROOTS, 'F:\\Root\\B');
  assert.equal(api.selectedNode.value.id, 'F:\\Root\\B');

  api.expandAll();
  assert.deepEqual(
    api.rows.value.map((row) => row.node.name),
    ['Root', 'A', 'sub', 'B'],
    '全部展开 ⇒ 每一层都打开（最深一层 sub 可见）'
  );
  assert.equal(
    api.rows.value.filter((row) => row.hasChildren).every((row) => row.isExpanded),
    true,
    '每个有子节点的行都处于展开态'
  );

  api.collapseAll();
  assert.deepEqual(
    api.rows.value.map((row) => row.node.name),
    ['Root'],
    '全部合上 ⇒ 连根一起折叠，只剩顶层（这正是它与 resetExpansion 的区别）'
  );

  api.resetExpansion();
  assert.deepEqual(
    api.rows.value.map((row) => row.node.name),
    ['Root', 'A', 'B'],
    'resetExpansion ⇒ 回到"只展开根"'
  );

  assert.equal(api.selectedNode.value.id, 'F:\\Root\\B', '三条路径都不得改变选中目录');
});
