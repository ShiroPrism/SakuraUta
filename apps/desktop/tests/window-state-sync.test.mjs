/**
 * 窗口状态（全屏 / 最大化）的归属与收敛契约（接替已丢失的 `probe-14-titlebar-state-sync.mjs`）。
 *
 * **环境无关**：不连 dev 实例 —— 用假 `window.okashi` 桥 + 无宿主 Vue 渲染器挂两个消费者
 * （外壳标题栏 / 面板标题栏），重放 Windows 上那条**事件通道哑火**的真实路径
 * （「全屏态下点最大化」会静默退出全屏且 `leave-full-screen` 一次都不发），断言 change-log/0.32.2.md
 * 的三条不变量：
 *   ① 两栏读同一份状态（单例），且对外只有**只读投影**；
 *   ② 哑火路径（`fs-event 0 次`）也必须**收敛到主进程真值**；
 *   ③ 面板关 / 开（消费者 detach / attach）后状态原样保持。
 *
 * 放在 `apps/desktop/tests/` 的原因：本用例要 import 渲染层的 `vue`，必须与组合式函数解析到
 * **同一份** Vue 实例（放仓库根 `tests/` 会解析失败或拿到第二份实例）。
 * 运行：`pnpm check:window-state`（根入口）或 `pnpm --filter @okashi/desktop test:renderer`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRenderer, defineComponent, h } from 'vue';

// ---------------------------------------------------------------- 假桥（必须在 import 组合式函数之前装好）

const bridge = {
  maximized: false,
  fullScreen: false,
  /** `leave-full-screen` 的实际发送次数：哑火路径必须保持 0。 */
  fsEventCount: 0,
  maxEventCount: 0
};

const maximizedListeners = new Set();
const fullScreenListeners = new Set();

function emitMaximized(value) {
  bridge.maxEventCount += 1;
  for (const listener of maximizedListeners) listener(value);
}
function emitFullScreen(value) {
  bridge.fsEventCount += 1;
  for (const listener of fullScreenListeners) listener(value);
}

globalThis.window = {
  okashi: {
    windowMinimize: async () => {},
    /** 主进程侧是 **toggle** 语义；Windows 实测「全屏态下最大化」会静默退出全屏且不发 fs 事件。 */
    windowMaximize: async () => {
      bridge.maximized = !bridge.maximized;
      if (bridge.maximized) bridge.fullScreen = false;
      emitMaximized(bridge.maximized);
    },
    windowIsMaximized: async () => bridge.maximized,
    windowIsFullscreen: async () => bridge.fullScreen,
    windowToggleFullscreen: async () => {
      bridge.fullScreen = !bridge.fullScreen;
      emitFullScreen(bridge.fullScreen);
      return bridge.fullScreen;
    },
    windowExitFullscreen: async () => {
      bridge.fullScreen = false;
      emitFullScreen(false);
    },
    windowClose: async () => {},
    onWindowMaximizedChange: (listener) => {
      maximizedListeners.add(listener);
      return () => maximizedListeners.delete(listener);
    },
    onWindowFullscreenChange: (listener) => {
      fullScreenListeners.add(listener);
      return () => fullScreenListeners.delete(listener);
    }
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: (...args) => setTimeout(...args),
  clearTimeout: (...args) => clearTimeout(...args)
};

const { useWindowControls } = await import('../src/renderer/composables/useWindowControls.ts');

// ---------------------------------------------------------------- 无宿主渲染器：让 onMounted / onUnmounted 真的跑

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

/** 挂一个「标题栏」：setup 里拿一份投影，供断言读取。 */
function mountBar(label, captured) {
  const renderer = createNoopRenderer();
  const Bar = defineComponent({
    name: `Bar-${label}`,
    setup() {
      captured[label] = useWindowControls();
      return () => h('div');
    }
  });
  const app = renderer.createApp(Bar);
  app.mount({});
  return app;
}

/** 收敛式等待：带期限，且要求一致状态持续一小段（别固定 sleep 后一次取样）。 */
async function waitFor(predicate, { timeoutMs = 5000, stableMs = 350 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let stableSince = null;
  while (Date.now() < deadline) {
    if (predicate()) {
      stableSince ??= Date.now();
      if (Date.now() - stableSince >= stableMs) return true;
    } else {
      stableSince = null;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  return false;
}

const bars = {};

test('① 两栏读同一份状态，且对外是只读投影', async () => {
  const shell = mountBar('shell', bars);
  const panel = mountBar('panel', bars);

  assert.equal(bars.shell.isFullScreen.value, false, '初始应为窗口态（非全屏）');
  await bars.shell.toggleFullscreen();
  assert.equal(
    bars.panel.isFullScreen.value,
    true,
    '外壳栏切换全屏后，面板栏的投影必须**不经事件**就同值（per-call 工厂会在这里分叉）'
  );

  try {
    bars.panel.isFullScreen.value = false;
  } catch {
    /* Vue 的 readonly 在开发态可能抛错，两者都可接受：关键是值没被改掉 */
  }
  assert.equal(bars.panel.isFullScreen.value, true, '只读投影不得被写入');

  shell.unmount();
  panel.unmount();
});

test('② 哑火路径（fs-event 0 次）也必须收敛到主进程真值', async () => {
  // 每个用例从确定的真值出发（上一用例可能把桥留在全屏态）。
  bridge.maximized = false;
  bridge.fullScreen = false;

  const shell = mountBar('shell', bars);
  const panel = mountBar('panel', bars);

  const baselineOk = await waitFor(
    () => bars.shell.isFullScreen.value === bridge.fullScreen && bars.shell.isMaximized.value === bridge.maximized
  );
  assert.ok(baselineOk, '首个消费者挂载后必须与主进程真值对齐');

  await bars.shell.toggleFullscreen();
  assert.equal(bridge.fullScreen, true);
  assert.ok(await waitFor(() => bars.panel.isFullScreen.value === true), '进入全屏后两栏都应为 true');

  // 重放 Windows 哑火路径：全屏态下点最大化 → 真值静默翻转，且 **一次 fs 事件都不发**。
  const fsEventsBefore = bridge.fsEventCount;
  await bars.shell.maximize();

  const converged = await waitFor(
    () =>
      bars.shell.isFullScreen.value === bridge.fullScreen &&
      bars.shell.isMaximized.value === bridge.maximized &&
      bars.panel.isFullScreen.value === bridge.fullScreen &&
      bars.panel.isMaximized.value === bridge.maximized
  );
  assert.ok(
    converged,
    `哑火路径必须收敛：truth={max:${bridge.maximized},fs:${bridge.fullScreen}} app={max:${bars.shell.isMaximized.value},fs:${bars.shell.isFullScreen.value}}`
  );
  assert.equal(bars.shell.isFullScreen.value, false, '收敛后全屏那一维应落到真值 false');
  assert.equal(bars.panel.isFullScreen.value, bars.shell.isFullScreen.value, '两栏逐字段相等');
  assert.equal(bridge.fsEventCount, fsEventsBefore, '该路径下 leave-full-screen 应为 0 次（哑火是真的）');

  shell.unmount();
  panel.unmount();
});

test('③ 面板关 / 开（消费者 detach / attach）后状态原样保持', async () => {
  bridge.maximized = false;
  bridge.fullScreen = false;

  const shell = mountBar('shell', bars);
  let panelApp = mountBar('panel', bars);

  assert.ok(
    await waitFor(
      () => bars.shell.isFullScreen.value === bridge.fullScreen && bars.shell.isMaximized.value === bridge.maximized
    )
  );
  const before = { max: bars.shell.isMaximized.value, fs: bars.shell.isFullScreen.value };

  panelApp.unmount();
  shell.unmount();
  assert.deepEqual(
    { max: bars.shell.isMaximized.value, fs: bars.shell.isFullScreen.value },
    before,
    '消费者全部卸载后状态不得被改写'
  );

  panelApp = mountBar('panel', bars);
  const shellApp = mountBar('shell', bars);
  assert.deepEqual(
    { max: bars.panel.isMaximized.value, fs: bars.panel.isFullScreen.value },
    before,
    '重新挂载后两栏读到的仍是同一份已对齐状态'
  );

  assert.ok(
    await waitFor(
      () => bars.panel.isMaximized.value === bridge.maximized && bars.panel.isFullScreen.value === bridge.fullScreen
    ),
    '重挂载后仍须与主进程真值一致'
  );

  panelApp.unmount();
  shellApp.unmount();
});
