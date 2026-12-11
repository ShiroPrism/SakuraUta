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

import { setUiLocale } from '../src/renderer/i18n/index.ts';

setUiLocale('zh-CN');

// ---------------------------------------------------------------- 假后端 + 假桥

/** 假主进程的词典选择状态：desired=用户选择，effective=索引实际口径。 */
let backend = {
  ja: { desired: 'ipadic', effective: 'ipadic' },
  zh: { desired: 'cc-cedict', effective: 'cc-cedict' }
};
/** 假主进程已删除的词典 id。 */
const removed = new Set();
/** 下一次 /remove 是否返回失败（测试错误路径）。 */
let removeFailure = false;
/** `/api/tokenizer-dictionaries` 取数次数（断言「刷新 / 不打扰」用）。 */
let statusRequests = 0;

/**
 * 全部七套受管词典（服务端顺序：日语四项、中文两项、韩语一项）。
 * `language` / `configurable` 与 `packages/nlp/src/dict-catalog.ts` 的声明同形。
 */
const ITEM_META = [
  ['ipadic', 'IPADIC', 'ja', true],
  ['ipadic-neologd', 'IPADIC NEologd', 'ja', true],
  ['unidic', 'UniDic', 'ja', true],
  ['sudachidict', 'SudachiDict', 'ja', true],
  ['cc-cedict', 'CC-CEDICT', 'zh', true],
  ['jieba', 'Jieba', 'zh', true],
  ['ko-dic', 'ko-dic', 'ko', false]
];

const buildItems = () =>
  ITEM_META.map(([id, label, language, configurable]) => ({
    id,
    label,
    description: `${label} desc`,
    language,
    configurable,
    approxSizeBytes: 1_000_000,
    minBindingVersion: '5.0.0',
    available: true,
    installed: !removed.has(id),
    usable: !removed.has(id),
    installedVersion: removed.has(id) ? null : '6.2.0',
    // 日语 / 中文各自独立选择；韩语安装即生效。
    effective:
      language === 'ja'
        ? id === backend.ja.effective
        : language === 'zh'
          ? id === backend.zh.effective
          : !removed.has(id),
    selected:
      language === 'ja' ? id === backend.ja.desired : language === 'zh' ? id === backend.zh.desired : !removed.has(id),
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

const errorResponse = (status, payload) => ({
  ok: false,
  status,
  json: async () => payload
});

globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.includes('/api/tokenizer-dictionaries/select')) {
    const body = JSON.parse(init?.body ?? '{}');
    const language = ITEM_META.find(([id]) => id === body.id)?.[2] ?? 'ja';
    if (language === 'ja') {
      backend = { ...backend, ja: { desired: body.id, effective: backend.ja.effective } };
    } else if (language === 'zh') {
      backend = { ...backend, zh: { desired: body.id, effective: backend.zh.effective } };
    }
    return jsonResponse({
      selected: body.id,
      rebuildRequired: backend[language].desired !== backend[language].effective
    });
  }
  if (url.includes('/api/tokenizer-dictionaries/remove')) {
    if (removeFailure) {
      return errorResponse(409, { error: '正在重建索引，请等重建结束后再删除词典。' });
    }
    const body = JSON.parse(init?.body ?? '{}');
    removed.add(body.id);
    return jsonResponse({ removed: true, id: body.id });
  }
  if (url.includes('/api/tokenizer-dictionaries')) {
    statusRequests += 1;
    return jsonResponse({
      bindingVersion: '6.2.0',
      rebuilding: false,
      ja: { ...backend.ja, rebuildRequired: backend.ja.desired !== backend.ja.effective },
      zh: { ...backend.zh, rebuildRequired: backend.zh.desired !== backend.zh.effective },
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
  assert.equal(state.items.value.length, 7, '状态快照应含全部七套词典（日语 4 + 中文 2 + 韩语 1）');
  assert.equal(state.jaState.value.rebuildRequired, false);
  assert.equal(state.jaState.value.effective, 'ipadic', '初始生效值应为 ipadic');

  // ① 用户改选 unidic：desired 立刻变，effective 不动（查询侧继续与索引同源）
  await state.select('unidic');
  assert.equal(state.jaState.value.desired, 'unidic');
  assert.equal(state.jaState.value.effective, 'ipadic', '重建前 effective 不得提前切换');
  assert.equal(state.jaState.value.rebuildRequired, true);
  assert.match(state.notice.value, /重建/, '选择后应提示需重建');

  // ② 非 rebuild/enrich 事件不得触发取数
  const afterSelect = statusRequests;
  emitLibraryUpdated({ revision: 5, reason: 'enrich' });
  await sleep(120);
  assert.equal(statusRequests, afterSelect, 'enrich 事件不应触发取数');

  // ③ 基础重建完成：主进程先回填 effective、再广播 'rebuild'，此时进入后台分词提示
  backend = { ...backend, ja: { desired: 'unidic', effective: 'unidic' } };
  emitLibraryUpdated({ revision: 6, reason: 'rebuild' });

  assert.ok(
    await waitFor(() => state.jaState.value.rebuildRequired === false),
    '重建事件后 rebuildRequired 必须就地落回 false（此前只能重进页面）'
  );
  assert.equal(state.jaState.value.effective, 'unidic');
  assert.equal(state.items.value.find((item) => item.id === 'unidic')?.effective, true, '徽标归属应就地切换');
  assert.equal(
    state.notice.value,
    '基础索引已重建，正在后台分词（播放时已可实时分词）…',
    '基础重建后应提示正在后台分词，而不是提前宣告全部分词完成'
  );
  assert.ok(statusRequests > afterSelect, '必须重新取数');

  // ④ 后台 enrich 完成：广播 'enrich'，收敛为最终完成文案（仍不重复拉取字典列表）
  const afterRebuild = statusRequests;
  emitLibraryUpdated({ revision: 7, reason: 'enrich' });
  await sleep(50);
  assert.equal(state.notice.value, '词典分词已完成，新词典已生效。');
  assert.equal(statusRequests, afterRebuild, 'enrich 完成事件只收敛提示文案，不重复请求列表');
});

test('中文切换同样走「待重建 → 重建完成刷新」', async () => {
  await state.load();
  await state.select('jieba');
  assert.equal(state.zhState.value.desired, 'jieba');
  assert.equal(state.zhState.value.effective, 'cc-cedict', '重建前中文 effective 不得提前切换');
  assert.equal(state.zhState.value.rebuildRequired, true);
  assert.equal(state.jaState.value.rebuildRequired, false, '中文切换不影响日语状态');

  backend = { ...backend, zh: { desired: 'jieba', effective: 'jieba' } };
  emitLibraryUpdated({ revision: 7, reason: 'rebuild' });
  assert.ok(
    await waitFor(() => state.zhState.value.rebuildRequired === false),
    '重建事件后中文 rebuildRequired 必须落回 false'
  );
  assert.equal(state.zhState.value.effective, 'jieba');
  assert.equal(state.items.value.find((item) => item.id === 'jieba')?.effective, true);
});

test('删除本地词典 → 状态刷新 + 提示', async () => {
  await state.load();
  assert.equal(state.items.value.find((item) => item.id === 'ipadic')?.installed, true);

  const ok = await state.remove('ipadic');
  assert.equal(ok, true);
  assert.equal(state.notice.value, '已删除词典。');

  const after = state.items.value.find((item) => item.id === 'ipadic');
  assert.equal(after?.installed, false);
  assert.equal(after?.usable, false, '删除后目录也应视为不可用');
});

test('删除失败 → 刷新状态并显示服务端原因', async () => {
  removeFailure = true;
  try {
    const before = state.items.value.find((item) => item.id === 'ko-dic');
    assert.equal(before?.installed, true, 'ko-dic 删除前应仍为已安装');

    const ok = await state.remove('ko-dic');
    assert.equal(ok, false);
    assert.match(state.error.value, /正在重建索引/, '应显示服务端 409 原因');
    assert.equal(state.items.value.find((item) => item.id === 'ko-dic')?.installed, true, '失败后状态仍为已安装');
  } finally {
    removeFailure = false;
  }
});

test('卸载后退订：不再接收 library-updated', () => {
  app.unmount();
  assert.equal(libraryListeners.size, 0, 'onUnmounted 必须退订（否则页面重进会累积监听）');
});
