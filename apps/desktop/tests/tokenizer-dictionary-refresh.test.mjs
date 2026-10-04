/**
 * 分词词典面板：重建完成 → 面板**就地刷新**（0.44.1）。
 *
 * 用户报告：改完「分词词典」执行重建后，设置页面里选中词典的状态不实时变化，
 * 需重新进入设置页才更新。
 *
 * 真因：`useTokenizerDictionaries` 只在挂载 / 下载轮询 / 本面板操作后取数；
 * 重建成功的唯一信号是主进程的 `library-updated('rebuild')` 事件（发出前
 * `effectiveJa` 已回填），面板没有订阅它 —— 停在设置页时数据永远是旧的。
 *
 * **环境无关**：假 `window.okashi` 桥 + stub `globalThis.fetch` + 无宿主 Vue 渲染器
 * （让 onMounted / onUnmounted 真的跑），复现「选择 → 重建完成 → 就地刷新」全流程。
 * 放在 `apps/desktop/tests/`：本用例 import 渲染层的 `vue`，必须与组合式函数解析到
 * 同一份 Vue 实例；由 `pnpm check:renderer` 收集。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRenderer, defineComponent, h } from 'vue';

// ---------------------------------------------------------------- 假后端 + 假桥

/** 假主进程的词典选择状态：desired=用户选择，effective=索引实际口径。 */
let backend = { desired: 'ipadic', effective: 'ipadic' };
/** `/api/tokenizer-dictionaries` 取数次数（断言「刷新 / 不打扰」用）。 */
let statusRequests = 0;

const ITEM_META = [
  ['ipadic', 'IPADIC'],
  ['ipadic-neologd', 'IPADIC NEologd'],
  ['unidic', 'UniDic'],
  ['sudachidict', 'SudachiDict']
];

const buildItems = () =>
  ITEM_META.map(([id, label]) => ({
    id,
    label,
    description: `${label} desc`,
    approxSizeBytes: 1_000_000,
    minBindingVersion: '5.0.0',
    available: true,
    installed: true,
    installedVersion: '6.2.0',
    effective: id === backend.effective,
    selected: id === backend.desired,
    downloading: false,
    progressPercent: null,
    receivedBytes: 0,
    totalBytes: 0,
    error: null,
    sha256Pinned: true
  }));

const jsonResponse = (payload) => ({
  ok: true,
  status: 200,
  json: async () => payload
});

globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.includes('/api/tokenizer-dictionaries/select')) {
    const body = JSON.parse(init?.body ?? '{}');
    backend = { desired: body.id, effective: backend.effective };
    return jsonResponse({ selected: body.id, rebuildRequired: backend.desired !== backend.effective });
  }
  if (url.includes('/api/tokenizer-dictionaries')) {
    statusRequests += 1;
    return jsonResponse({
      bindingVersion: '6.2.0',
      desired: backend.desired,
      effective: backend.effective,
      rebuildRequired: backend.desired !== backend.effective,
      rebuilding: false,
      items: buildItems()
    });
  }
  throw new Error(`测试夹具未登记的端点: ${url}`);
};

const libraryListeners = new Set();

globalThis.window = {
  okashi: {
    onLibraryUpdated: (listener) => {
      libraryListeners.add(listener);
      return () => libraryListeners.delete(listener);
    }
  },
  setInterval: (...args) => setInterval(...args),
  clearInterval: (...args) => clearInterval(...args)
};

/** 复放一次主进程广播（与真实载荷同形：revision + reason）。 */
const emitLibraryUpdated = (payload) => {
  for (const listener of [...libraryListeners]) {
    listener(payload);
  }
};

const { useTokenizerDictionaries } = await import('../src/renderer/composables/useTokenizerDictionaries.ts');

// ---------------------------------------------------------------- 无宿主渲染器

function createNoopRenderer() {
  return createRenderer({
    createElement: (type) => ({ type }),
    createText: (text) => ({ text }),
    createComment: (text) => ({ comment: text }),
    setText: () => {},
    setElementText: () => {},
    insert: () => {},
    remove: () => {},
    parentNode: () => null,
    nextSibling: () => null,
    patchProp: () => {},
    querySelector: () => null,
    setScopeId: () => {},
    cloneNode: (node) => node,
    insertStaticContent: () => null
  });
}

let state;
const Panel = defineComponent({
  setup() {
    state = useTokenizerDictionaries();
    return () => h('div');
  }
});
const renderer = createNoopRenderer();
const app = renderer.createApp(Panel);
app.mount({});

/** 收敛式等待：带期限，别固定 sleep 后一次取样。 */
async function waitFor(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return predicate();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- 用例

test('重建完成 → 面板就地刷新（无需重进设置页）；非 rebuild 事件不打扰', async () => {
  await state.load();
  assert.equal(state.rebuildRequired.value, false);
  assert.equal(state.effective.value, 'ipadic', '初始生效值应为 ipadic');

  // ① 用户改选 unidic：desired 立刻变，effective 不动（查询侧继续与索引同源）
  await state.select('unidic');
  assert.equal(state.desired.value, 'unidic');
  assert.equal(state.effective.value, 'ipadic', '重建前 effective 不得提前切换');
  assert.equal(state.rebuildRequired.value, true);
  assert.match(state.notice.value, /重建/, '选择后应提示需重建');

  // ② 非 rebuild 事件（enrich / metadata / index…）不得触发取数
  const afterSelect = statusRequests;
  emitLibraryUpdated({ revision: 5, reason: 'enrich' });
  await sleep(120);
  assert.equal(statusRequests, afterSelect, 'enrich 事件不应触发取数');

  // ③ 重建完成：主进程先回填 effectiveJa、再广播 'rebuild'
  backend = { desired: 'unidic', effective: 'unidic' };
  emitLibraryUpdated({ revision: 6, reason: 'rebuild' });

  assert.ok(
    await waitFor(() => state.rebuildRequired.value === false),
    '重建事件后 rebuildRequired 必须就地落回 false（此前只能重进页面）'
  );
  assert.equal(state.effective.value, 'unidic');
  assert.equal(state.items.value.find((item) => item.id === 'unidic')?.effective, true, '徽标归属应就地切换');
  assert.equal(state.notice.value, '重建完成，新词典已生效。', '「需重建」提示应就地收敛，不得与横幅矛盾');
  assert.ok(statusRequests > afterSelect, '必须重新取数');
});

test('卸载后退订：不再接收 library-updated', () => {
  app.unmount();
  assert.equal(libraryListeners.size, 0, 'onUnmounted 必须退订（否则页面重进会累积监听）');
});
