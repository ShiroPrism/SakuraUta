/**
 * 设置页保存目录的两种响应模式（ADR-0068）：
 * - `mode: 'index'`：路径保存后立即排队增量索引，允许继续操作；
 * - `mode: 'deferred-rebuild'`：词典待重建，只保存路径并提示延迟索引。
 *
 * 同时钉住 `rebuildLibraryIndex()` 的新端点与「索引中不得抢占重建」。
 * 环境无关：假 `window` 定时器 + stub fetch，不触 Electron / 数据库。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextTick } from 'vue';
import { useSettings } from '../src/renderer/composables/useSettings.ts';
import { setUiLocale } from '../src/renderer/i18n/index.ts';

setUiLocale('zh-CN');

const jsonResponse = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => payload
});

function installHarness(handlers) {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const intervals = new Map();
  let nextIntervalId = 1;
  const requests = [];

  globalThis.window = {
    okashi: {},
    setInterval: (callback) => {
      const id = nextIntervalId++;
      intervals.set(id, callback);
      return id;
    },
    clearInterval: (id) => {
      intervals.delete(id);
    }
  };

  globalThis.fetch = async (url, init = {}) => {
    const pathname = new URL(String(url)).pathname;
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ pathname, method, body });
    const handler = handlers[pathname];
    if (!handler) {
      throw new Error(`unexpected request: ${pathname} ${method}`);
    }
    return handler({ method, body });
  };

  return {
    requests,
    intervals,
    async runIntervals() {
      for (const callback of [...intervals.values()]) {
        await callback();
      }
    },
    restore() {
      globalThis.fetch = originalFetch;
      if (originalWindow === undefined) {
        delete globalThis.window;
      } else {
        globalThis.window = originalWindow;
      }
    }
  };
}

function createSettings(onError = () => {}) {
  return useSettings({
    setError: onError,
    clearError: () => {},
    persistUiSettings: () => {}
  });
}

test('保存返回 mode=index：路径落盘、提示索引中、启动状态轮询', async () => {
  const harness = installHarness({
    '/api/settings/library': () =>
      jsonResponse({
        success: true,
        mode: 'index',
        deferredReason: null,
        audioDirs: ['/saved/audio'],
        lyricsDirs: ['/saved/lyrics'],
        videoDirs: [],
        subtitleDirs: []
      }),
    '/api/settings/rebuild-status': () =>
      jsonResponse({
        rebuildInProgress: false,
        indexInProgress: true,
        indexPending: false,
        indexDeferredReason: '',
        lastIndexError: ''
      })
  });

  try {
    const settings = createSettings();
    settings.settingsAudioDirs.value = ['/audio'];
    settings.settingsLyricsDirs.value = ['/lyrics'];
    settings.libraryDraftDirty.value = true;

    await settings.applyLibraryPath();
    await nextTick();

    assert.equal(settings.isRebuilding.value, false, '保存目录不得进入重建锁');
    assert.equal(settings.isIndexing.value, true, '应显示增量索引进行中');
    assert.equal(settings.libraryNotice.value, '已保存，正在索引…');
    assert.equal(settings.libraryDraftDirty.value, false, '保存成功应清除草稿');
    assert.equal(harness.intervals.size, 1, '索引期间必须保持状态轮询');
    assert.ok(
      harness.requests.some(
        (request) => request.pathname === '/api/settings/rebuild-status' && request.method === 'GET'
      )
    );

    settings.stopRebuildPolling();
  } finally {
    harness.restore();
  }
});

test('保存返回 mode=deferred-rebuild：提示待重建、不误报索引进行中；重建成功后收起提示', async () => {
  let statusPayload = {
    rebuildInProgress: false,
    indexInProgress: false,
    indexPending: true,
    indexDeferredReason: 'dictionary-rebuild-required',
    lastIndexError: ''
  };
  const harness = installHarness({
    '/api/settings/library': () =>
      jsonResponse({
        success: true,
        mode: 'deferred-rebuild',
        deferredReason: 'dictionary-rebuild-required',
        audioDirs: ['/saved/audio'],
        lyricsDirs: ['/saved/lyrics'],
        videoDirs: [],
        subtitleDirs: []
      }),
    '/api/settings/rebuild-status': () => jsonResponse(statusPayload)
  });

  try {
    const settings = createSettings();
    settings.settingsAudioDirs.value = ['/audio'];
    settings.settingsLyricsDirs.value = ['/lyrics'];
    settings.libraryDraftDirty.value = true;

    await settings.applyLibraryPath();
    await nextTick();

    assert.equal(settings.isRebuilding.value, false);
    assert.equal(settings.isIndexing.value, false, '词典待重建时不得启动索引');
    assert.equal(settings.indexDeferredReason.value, 'dictionary-rebuild-required');
    assert.equal(settings.libraryNotice.value, '路径已保存；词典待重建，重建完成后会自动索引新目录。');
    assert.equal(settings.libraryDraftDirty.value, false, '路径已保存，草稿必须清除');

    // 模拟重建成功：effective 已回填，pending 被消费。
    statusPayload = {
      rebuildInProgress: false,
      indexInProgress: false,
      indexPending: false,
      indexDeferredReason: '',
      lastIndexError: ''
    };
    await harness.runIntervals();
    assert.equal(settings.indexDeferredReason.value, '');
    assert.equal(settings.libraryNotice.value, '', '待重建提示应在重建成功后收起');

    settings.stopRebuildPolling();
  } finally {
    harness.restore();
  }
});

test('rebuildLibraryIndex 调 POST /api/settings/rebuild 并启动轮询；索引中拒绝抢占', async () => {
  let isIndexing = false;
  let isRebuilding = false;
  const errors = [];
  const harness = installHarness({
    '/api/settings/rebuild': () => {
      isRebuilding = true;
      return jsonResponse({ success: true });
    },
    '/api/settings/rebuild-status': () =>
      jsonResponse({
        rebuildInProgress: isRebuilding,
        indexInProgress: isIndexing,
        indexPending: false,
        indexDeferredReason: '',
        lastIndexError: ''
      })
  });

  try {
    const settings = createSettings((message) => errors.push(message));
    await settings.rebuildLibraryIndex();
    await nextTick();

    assert.ok(
      harness.requests.some((request) => request.pathname === '/api/settings/rebuild' && request.method === 'POST'),
      '必须走新的重建端点'
    );
    assert.equal(settings.isRebuilding.value, true);
    assert.ok(harness.intervals.size > 0, '重建必须启动状态轮询');
    settings.stopRebuildPolling();

    settings.isRebuilding.value = false;
    settings.isApplyingLibrary.value = true;
    const beforeApplyingGuard = harness.requests.filter(
      (request) => request.pathname === '/api/settings/rebuild'
    ).length;
    await settings.rebuildLibraryIndex();
    assert.equal(
      harness.requests.filter((request) => request.pathname === '/api/settings/rebuild').length,
      beforeApplyingGuard,
      '媒体库保存请求在途时不得发起重建'
    );
    assert.match(errors.at(-1) ?? '', /正在保存媒体库目录/);
    settings.isApplyingLibrary.value = false;

    isRebuilding = false;
    isIndexing = true;
    await settings.loadRebuildStatus();
    const before = harness.requests.filter((request) => request.pathname === '/api/settings/rebuild').length;
    await settings.rebuildLibraryIndex();
    assert.equal(
      harness.requests.filter((request) => request.pathname === '/api/settings/rebuild').length,
      before,
      '索引中不得发起重建请求'
    );
    assert.match(errors.at(-1) ?? '', /索引进行中/);

    settings.stopRebuildPolling();
  } finally {
    harness.restore();
  }
});

test('启动目录变更检测期间静默轮询，不触发 isIndexing；无变化停止轮询，有变化切入索引', async () => {
  let statusPayload = {
    rebuildInProgress: false,
    startupCheckInProgress: true,
    indexInProgress: false,
    indexPending: false,
    indexDeferredReason: '',
    lastIndexError: ''
  };
  const harness = installHarness({
    '/api/settings': () =>
      jsonResponse({
        audioDirs: ['/audio'],
        lyricsDirs: ['/lyrics'],
        videoDirs: [],
        subtitleDirs: [],
        webdavConnections: [],
        ...statusPayload
      }),
    '/api/settings/rebuild-status': () => jsonResponse(statusPayload)
  });

  try {
    const settings = createSettings();
    await settings.loadBackendSettings();
    await nextTick();

    assert.equal(settings.isIndexing.value, false, '启动检测期间不得显示媒体库索引中弹窗');
    assert.equal(settings.indexPending.value, false);
    assert.equal(harness.intervals.size, 1, '启动检测期间需保持静默状态轮询');

    // 情况 1：无变化，startupCheckInProgress 落回 false，轮询停止且不弹索引条
    statusPayload = {
      rebuildInProgress: false,
      startupCheckInProgress: false,
      indexInProgress: false,
      indexPending: false,
      indexDeferredReason: '',
      lastIndexError: ''
    };
    await harness.runIntervals();
    await nextTick();

    assert.equal(settings.isIndexing.value, false);
    assert.equal(harness.intervals.size, 0, '无变化时检测结束后必须停止轮询');

    // 情况 2：检测到变化后由检测切入增量索引
    statusPayload = {
      rebuildInProgress: false,
      startupCheckInProgress: true,
      indexInProgress: false,
      indexPending: false,
      indexDeferredReason: '',
      lastIndexError: ''
    };
    await settings.loadBackendSettings();
    await nextTick();
    assert.equal(harness.intervals.size, 1);

    statusPayload = {
      rebuildInProgress: false,
      startupCheckInProgress: false,
      indexInProgress: true,
      indexPending: false,
      indexDeferredReason: '',
      lastIndexError: ''
    };
    await harness.runIntervals();
    await nextTick();

    assert.equal(settings.isIndexing.value, true, '检测到变更后切入增量索引时应显示进度条');
    assert.equal(harness.intervals.size, 1, '索引期间保持轮询');

    settings.stopRebuildPolling();
  } finally {
    harness.restore();
  }
});

test('防抖期进入 isAutoApplyPending，backgroundPhase enrich 驱动 isEnriching 与 showEnrichBanner', async () => {
  let statusPayload = {
    rebuildInProgress: true,
    startupCheckInProgress: false,
    indexInProgress: false,
    indexPending: false,
    indexDeferredReason: '',
    lastIndexError: '',
    backgroundPhase: { active: false, step: null, processed: 0, total: 0, lastError: '' }
  };
  const harness = installHarness({
    '/api/settings/library': () =>
      jsonResponse({
        success: true,
        mode: 'index',
        deferredReason: null,
        audioDirs: ['/audio'],
        lyricsDirs: ['/lyrics'],
        videoDirs: [],
        subtitleDirs: []
      }),
    '/api/settings/rebuild': () => jsonResponse({ success: true }),
    '/api/settings/rebuild-status': () => jsonResponse(statusPayload)
  });

  try {
    const settings = createSettings();
    settings.settingsAudioDirs.value = ['/audio'];
    settings.removeAudioDir(0);
    assert.equal(settings.isAutoApplyPending.value, true, '删改目录防抖期内保存按钮应立即进入加载锁定态');

    await settings.applyLibraryPath();
    assert.equal(settings.isAutoApplyPending.value, false);

    // 模拟重建结束后切入 backgroundPhase enrich
    await settings.loadRebuildStatus();
    assert.equal(settings.isRebuilding.value, true);

    statusPayload = {
      rebuildInProgress: false,
      startupCheckInProgress: false,
      indexInProgress: false,
      indexPending: false,
      indexDeferredReason: '',
      lastIndexError: '',
      backgroundPhase: { active: true, step: 'enrich', processed: 120, total: 500, lastError: '' }
    };
    await harness.runIntervals();
    await nextTick();

    assert.equal(settings.isRebuilding.value, false);
    assert.equal(settings.isEnriching.value, true);
    assert.equal(settings.showEnrichBanner.value, true);
    assert.deepEqual(settings.enrichStatus.value, { processed: 120, total: 500 });

    statusPayload = {
      rebuildInProgress: false,
      startupCheckInProgress: false,
      indexInProgress: false,
      indexPending: false,
      indexDeferredReason: '',
      lastIndexError: '',
      backgroundPhase: { active: false, step: null, processed: 0, total: 0, lastError: '' }
    };
    await harness.runIntervals();
    await nextTick();

    assert.equal(settings.isEnriching.value, false);
    assert.equal(settings.showEnrichBanner.value, false);

    settings.stopRebuildPolling();
  } finally {
    harness.restore();
  }
});
