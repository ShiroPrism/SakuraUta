/**
 * 删除在线歌单的跨层契约（ADR-0042 2026-10-18 修订注记）。
 *
 * 覆盖四件事：
 * 1. 删除成功后相邻选中的纯函数口径（中 / 末 / 唯一 / 不存在）；
 * 2. `DELETE /api/remote-playlists?id=` 的 transport 状态码与响应形状；
 * 3. UI 结构：确认弹窗包含歌单名与「不删本地文件」提示，删除中禁用三个动作。
 * 4. 删除后的陈旧异步竞态：在飞的旧详情、以及带回已删行的列表响应都不得复活被删歌单。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ref } from 'vue';

import { pickPlaylistAfterDelete } from '../src/renderer/composables/onlinePlaylistEntry.js';
import { useRemotePlaylists } from '../src/renderer/composables/useRemotePlaylists.js';
import { apiClient } from '../src/renderer/utils/apiClient.js';
import { handleRemotePlaylistDeleteRequest } from '../src/main/handlers/remoteHandlers.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');
const readSource = (relativePath) => fs.readFileSync(path.join(renderer, relativePath), 'utf8');
const readTemplate = (relativePath) => readSource(relativePath).split('<script setup')[0];

const playlist = (rowId, name = `歌单 ${rowId}`) => ({
  rowId,
  provider: 'netease',
  externalPlaylistId: String(7000 + rowId),
  name,
  coverUrl: null,
  lastSyncedAt: 1,
  createdAt: rowId,
  trackCount: rowId
});

const playlistDetail = (rowId) => ({
  playlist: { ...playlist(rowId), description: null, sourceUrl: null },
  tracks: []
});

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body
});

const waitFor = async (predicate, message) => {
  for (let index = 0; index < 100; index += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(message);
};

function makeRequest({ method = 'DELETE', url = '/api/remote-playlists?id=7' } = {}) {
  return { method, url, headers: {} };
}

function makeResponse() {
  const res = {
    statusCode: null,
    bodyText: null,
    json() {
      return JSON.parse(res.bodyText);
    },
    writeHead(code) {
      res.statusCode = code;
    },
    end(data) {
      res.bodyText = data ?? null;
    }
  };
  return res;
}

function makeCtx(overrides = {}) {
  return {
    listPlaylists: () => [],
    getPlaylistDetail: () => null,
    syncPlaylist: () => ({ ok: true }),
    deletePlaylist: async () => ({ ok: true, removedTracks: 2, retainedTracks: 1 }),
    ...overrides
  };
}

test('pickPlaylistAfterDelete：优先后一项，末项回落前一项，唯一项与空列表为空', () => {
  const remaining = [{ rowId: 11 }, { rowId: 12 }];
  assert.equal(pickPlaylistAfterDelete(0, remaining), 11, '中间项删除后选后一项');
  assert.equal(pickPlaylistAfterDelete(2, remaining), 12, '末项删除后选前一项');
  assert.equal(pickPlaylistAfterDelete(0, [{ rowId: 9 }]), 9, '删除后仍有歌单时总能落到一项');
  assert.equal(pickPlaylistAfterDelete(0, []), null, '空列表返回 null');
  assert.equal(pickPlaylistAfterDelete(-1, remaining), 11, '未知下标回落到第一项');
  assert.equal(pickPlaylistAfterDelete(0, [{ rowId: 3 }]), 3, '单个剩余项仍返回它');
});

test('DELETE handler：成功 → 200 + {deleted,removedTracks,retainedTracks}', async () => {
  const res = makeResponse();
  let received = null;
  const handled = await handleRemotePlaylistDeleteRequest(
    makeRequest(),
    res,
    makeCtx({
      deletePlaylist: async (id) => {
        received = id;
        return { ok: true, removedTracks: 4, retainedTracks: 2 };
      }
    })
  );

  assert.equal(handled, true);
  assert.equal(received, 7);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { deleted: true, removedTracks: 4, retainedTracks: 2 });
});

test('DELETE handler：缺 id / 非法 id → 400，不调用用例', async () => {
  for (const url of ['/api/remote-playlists', '/api/remote-playlists?id=abc', '/api/remote-playlists?id=0']) {
    const res = makeResponse();
    let called = 0;
    const handled = await handleRemotePlaylistDeleteRequest(
      makeRequest({ url }),
      res,
      makeCtx({
        deletePlaylist: async () => {
          called += 1;
          return { ok: true, removedTracks: 0, retainedTracks: 0 };
        }
      })
    );
    assert.equal(handled, true);
    assert.equal(res.statusCode, 400, url);
    assert.equal(called, 0);
    assert.equal(typeof res.json().error, 'string');
  }
});

test('DELETE handler：not_found → 404，busy → 409，locked → 423，failed → 500', async () => {
  const cases = [
    ['not_found', 404],
    ['busy', 409],
    ['locked', 423],
    ['failed', 500]
  ];
  for (const [code, status] of cases) {
    const res = makeResponse();
    const handled = await handleRemotePlaylistDeleteRequest(
      makeRequest(),
      res,
      makeCtx({ deletePlaylist: async () => ({ ok: false, code, message: `${code} message` }) })
    );
    assert.equal(handled, true);
    assert.equal(res.statusCode, status, code);
    assert.equal(res.json().error, `${code} message`, '服务端文案必须原样透传');
  }
});

test('DELETE handler：用例抛异常 → 500 + {error}，不泄漏成未处理拒绝', async () => {
  const res = makeResponse();
  const originalConsoleError = console.error;
  console.error = () => undefined;
  try {
    const handled = await handleRemotePlaylistDeleteRequest(
      makeRequest(),
      res,
      makeCtx({
        deletePlaylist: async () => {
          throw new Error('boom');
        }
      })
    );
    assert.equal(handled, true);
    assert.equal(res.statusCode, 500);
    assert.equal(res.json().error, 'boom');
  } finally {
    console.error = originalConsoleError;
  }
});

test('DELETE handler 不接管其它方法 / 其它路径', async () => {
  assert.equal(
    await handleRemotePlaylistDeleteRequest(makeRequest({ method: 'GET' }), makeResponse(), makeCtx()),
    false
  );
  assert.equal(
    await handleRemotePlaylistDeleteRequest(
      makeRequest({ url: '/api/remote-playlists/detail?id=1' }),
      makeResponse(),
      makeCtx()
    ),
    false
  );
});

test('确认弹窗展示歌单名，并明确本地文件与缓存不会被删除', async () => {
  const { default: zhCN } = await import('../src/renderer/i18n/locales/zh-CN.ts');
  const { default: en } = await import('../src/renderer/i18n/locales/en.ts');
  const dialog = readTemplate('components/playlists/DeleteOnlinePlaylistDialog.vue');
  assert.match(dialog, /playlistName/, '弹窗必须接收并展示歌单名');
  assert.match(dialog, /t\('playlists\.dialogs\.deleteDesc'\)/, '必须明确本地文件与缓存边界');
  assert.equal(zhCN.playlists.dialogs.deleteDesc, '仅移除歌单记录，不影响本地文件与缓存。');
  assert.ok(en.playlists.dialogs.deleteDesc.length > 0);
  assert.match(dialog, /t\('playlists\.deleting'\)/, '处理中状态必须可见');
  assert.match(dialog, /t\('playlists\.dialogs\.deleteConfirmButton'\)/, '确认按钮文案必须是「删除歌单」');
  assert.equal(zhCN.playlists.dialogs.deleteConfirmButton, '删除歌单');
  assert.match(dialog, /:disabled="isDeleting"/, '删除中必须禁用重复提交');
});

test('main 用例：忙判定覆盖导入 / 索引族，写入只经 openIndexWrite + 唯一写锁', () => {
  const source = fs.readFileSync(path.join(here, '..', 'src', 'main', 'services', 'remotePlaylistService.ts'), 'utf8');
  assert.match(source, /importService\.isRunning\(\)/, '必须拒绝导入运行中');
  assert.match(source, /getCurrentIndexTask\(\) !== null/, '必须拒绝索引族任务运行中');
  assert.match(source, /withIndexWriteLock\(input\.dbPath, 'remote-sync'/, '必须走唯一跨进程写锁');
  assert.match(source, /openIndexWrite\(input\.dbPath\)/, '必须走 indexDb 唯一写连接');
  assert.match(source, /deleteRemotePlaylistRow\(db, input\.playlistRowId\)/, '不得在 main 重写删除 SQL');
  assert.match(source, /rebuildWordStatsInBackground\(input\.dbPath\)/, '删除提交后必须交给后台 light 任务重建');
  assert.doesNotMatch(source, /rebuildWordStats\(db\)/, '主进程不得同步重建词频派生表');
  assert.match(source, /emitLibraryUpdated\('remote-delete'\)/, '成功后必须推进曲库版本');
  assert.match(source, /isIndexWriteLockedError\(error\)/, '写锁冲突必须映射为 locked');
});

test('详情头部：删除按钮与同步共用 busy 判据', () => {
  const view = readTemplate('views/PlaylistView.vue');
  const viewSource = readSource('views/PlaylistView.vue');
  assert.match(view, /class="playlist-detail-actions[\s\S]*?playlists\.deleteAction/, '详情动作区必须有删除入口');
  assert.match(viewSource, /const actionBusy = computed\(\(\) => props\.isDeleting \|\| props\.isSyncing\)/);
  assert.equal((view.match(/:disabled="actionBusy"/g) ?? []).length, 2, '同步 / 删除两个动作都必须看同一 busy 判据');
  assert.match(
    viewSource,
    /deleteTarget\.value = props\.detail\s*\?\s*\{ rowId: props\.detail\.playlist\.rowId, name: props\.detail\.playlist\.name \}/,
    '打开弹窗时必须快照目标 id 与名称'
  );
  assert.match(
    viewSource,
    /props\.onDeletePlaylist\(target\.rowId\)/,
    '确认删除必须使用打开弹窗时的目标 id，不能被外部详情切换改指'
  );
});

test('删除弹窗纳入全局弹窗互斥，打开删除会关闭登录 / 导入', () => {
  const entry = readSource('composables/useOnlinePlaylistEntry.ts');
  assert.match(entry, /isLoginDialogOpen\.value \|\| isImportDialogOpen\.value \|\| isDeleteDialogOpen\.value/);
  assert.match(
    entry,
    /const openDeleteDialog = \(\): void => \{[\s\S]*?isLoginDialogOpen\.value = false;[\s\S]*?isImportDialogOpen\.value = false;[\s\S]*?isDeleteDialogOpen\.value = true;/
  );
  assert.match(entry, /resetView[\s\S]*?isDeleteDialogOpen\.value = false/);
});

test('useRemotePlaylists：删除中间项后刷新列表/详情并选中原位置的后一项', async () => {
  const originalFetch = globalThis.fetch;
  const originalDelete = apiClient.remotePlaylistDelete;
  const fetchCalls = [];
  let lists = [[playlist(1), playlist(2), playlist(3)]];

  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url: String(url), method: init?.method ?? 'GET' });
    if (String(url).includes('/api/remote-playlists/detail')) {
      const id = Number(new URL(String(url)).searchParams.get('id'));
      return jsonResponse(200, playlistDetail(id));
    }
    if (String(url).endsWith('/api/remote-playlists')) {
      const next = lists.length > 1 ? lists.shift() : lists[0];
      return jsonResponse(200, { playlists: next });
    }
    return jsonResponse(404, { error: 'not found' });
  };
  apiClient.remotePlaylistDelete = async () => {
    lists = [[playlist(1), playlist(3)]];
    return { deleted: true, removedTracks: 1, retainedTracks: 0 };
  };

  try {
    const selectedCalls = [];
    const state = useRemotePlaylists({
      selectedId: ref(2),
      isActive: ref(true),
      selectPlaylist: (id) => selectedCalls.push(id)
    });
    await waitFor(() => state.detail.value?.playlist.rowId === 2, '初始详情未加载');

    const ok = await state.deletePlaylist(2);

    assert.equal(ok, true);
    assert.deepEqual(
      state.playlists.value.map((item) => item.rowId),
      [1, 3]
    );
    assert.deepEqual(selectedCalls, [3], '删除中间项后应写回后一项');
    assert.equal(state.detail.value?.playlist.rowId, 3, '详情应刷新为相邻歌单');
    assert.equal(state.deleteError.value, '');
    assert.ok(
      fetchCalls.some((call) => call.url.endsWith('/api/remote-playlists') && call.method === 'GET'),
      '成功后必须刷新列表'
    );
    assert.ok(
      fetchCalls.some((call) => call.url.includes('/detail?id=3')),
      '成功后必须加载相邻歌单详情'
    );
  } finally {
    globalThis.fetch = originalFetch;
    apiClient.remotePlaylistDelete = originalDelete;
  }
});

test('useRemotePlaylists：删除唯一歌单后清 detail 与失效的 query 选中', async () => {
  const originalFetch = globalThis.fetch;
  const originalDelete = apiClient.remotePlaylistDelete;
  let lists = [[playlist(9)]];

  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/remote-playlists/detail')) {
      const id = Number(new URL(String(url)).searchParams.get('id'));
      return jsonResponse(200, playlistDetail(id));
    }
    if (String(url).endsWith('/api/remote-playlists')) {
      const next = lists.length > 1 ? lists.shift() : lists[0];
      return jsonResponse(200, { playlists: next });
    }
    return jsonResponse(404, { error: 'not found' });
  };
  apiClient.remotePlaylistDelete = async () => {
    lists = [[]];
    return { deleted: true, removedTracks: 0, retainedTracks: 0 };
  };

  try {
    const selectedCalls = [];
    const state = useRemotePlaylists({
      selectedId: ref(9),
      isActive: ref(true),
      selectPlaylist: (id) => selectedCalls.push(id)
    });
    await waitFor(() => state.detail.value?.playlist.rowId === 9, '初始详情未加载');

    const ok = await state.deletePlaylist(9);

    assert.equal(ok, true);
    assert.deepEqual(state.playlists.value, []);
    assert.equal(state.detail.value, null);
    assert.equal(state.effectiveSelectedId.value, null);
    assert.deepEqual(selectedCalls, [null], '空态必须显式清掉失效的 ?id=');
  } finally {
    globalThis.fetch = originalFetch;
    apiClient.remotePlaylistDelete = originalDelete;
  }
});

test('useRemotePlaylists：删除唯一歌单后，在飞的旧详情不得把已删歌单填回详情区', async () => {
  const originalFetch = globalThis.fetch;
  const originalDelete = apiClient.remotePlaylistDelete;
  let lists = [[playlist(6)]];
  let detailRequests = 0;
  let releaseStaleDetail;
  const staleDetailGate = new Promise((resolve) => {
    releaseStaleDetail = resolve;
  });

  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/remote-playlists/detail')) {
      detailRequests += 1;
      if (detailRequests > 1) {
        await staleDetailGate;
      }
      return jsonResponse(200, playlistDetail(6));
    }
    if (String(url).endsWith('/api/remote-playlists')) {
      const next = lists.length > 1 ? lists.shift() : lists[0];
      return jsonResponse(200, { playlists: next });
    }
    return jsonResponse(404, { error: 'not found' });
  };
  apiClient.remotePlaylistDelete = async () => {
    lists = [[]];
    return { deleted: true, removedTracks: 0, retainedTracks: 0 };
  };

  try {
    const state = useRemotePlaylists({
      selectedId: ref(6),
      isActive: ref(true),
      selectPlaylist: () => undefined
    });
    await waitFor(() => state.detail.value?.playlist.rowId === 6, '初始详情未加载');

    const staleRequest = state.loadDetail(6);
    const deleted = await state.deletePlaylist(6);
    releaseStaleDetail();
    await staleRequest;

    assert.equal(deleted, true);
    assert.equal(state.detail.value, null, '删除后旧详情响应必须被作废');
    assert.equal(state.isLoadingDetail.value, false, '作废旧请求后不得卡在 loading');
  } finally {
    globalThis.fetch = originalFetch;
    apiClient.remotePlaylistDelete = originalDelete;
  }
});

test('useRemotePlaylists：删除失败保留列表/详情，只暴露可读错误', async () => {
  const originalFetch = globalThis.fetch;
  const originalDelete = apiClient.remotePlaylistDelete;

  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/remote-playlists/detail')) {
      return jsonResponse(200, playlistDetail(4));
    }
    return jsonResponse(200, { playlists: [playlist(4), playlist(5)] });
  };
  apiClient.remotePlaylistDelete = async () => {
    const { ApiError } = await import('../src/renderer/utils/apiClient.js');
    throw new ApiError('索引库正被持有', 423, '索引库正被持有');
  };

  try {
    const selectedCalls = [];
    const state = useRemotePlaylists({
      selectedId: ref(4),
      isActive: ref(true),
      selectPlaylist: (id) => selectedCalls.push(id)
    });
    await waitFor(() => state.detail.value?.playlist.rowId === 4, '初始详情未加载');

    const ok = await state.deletePlaylist(4);

    assert.equal(ok, false);
    assert.deepEqual(
      state.playlists.value.map((item) => item.rowId),
      [4, 5],
      '失败不得乐观移除'
    );
    assert.equal(state.detail.value?.playlist.rowId, 4, '失败保留当前详情');
    assert.deepEqual(selectedCalls, [], '失败不得改路由选中');
    assert.equal(state.deleteError.value, '索引库正被持有');
    assert.equal(state.isDeleting.value, false);
  } finally {
    globalThis.fetch = originalFetch;
    apiClient.remotePlaylistDelete = originalDelete;
  }
});

test('useRemotePlaylists：列表刷新回来的响应仍含已删行时，不得让它复活或把相邻选中落回它', async () => {
  const originalFetch = globalThis.fetch;
  const originalDelete = apiClient.remotePlaylistDelete;
  let releaseList;
  const listGate = new Promise((resolve) => {
    releaseList = resolve;
  });
  let listRequests = 0;

  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/remote-playlists/detail')) {
      const id = Number(new URL(String(url)).searchParams.get('id'));
      return jsonResponse(200, playlistDetail(id));
    }
    if (String(url).endsWith('/api/remote-playlists')) {
      listRequests += 1;
      // 删除后的列表请求故意返回**仍含已删行**的响应（模拟 single-flight 复用删除前请求 /
      // 后端读连接快照滞后），并卡住一拍以确保它落在删除的本地过滤之后。
      if (listRequests === 2) {
        await listGate;
      }
      return jsonResponse(200, { playlists: [playlist(1), playlist(2), playlist(3)] });
    }
    return jsonResponse(404, { error: 'not found' });
  };
  apiClient.remotePlaylistDelete = async () => ({ deleted: true, removedTracks: 1, retainedTracks: 0 });

  try {
    const selectedCalls = [];
    const state = useRemotePlaylists({
      selectedId: ref(2),
      isActive: ref(true),
      selectPlaylist: (id) => selectedCalls.push(id)
    });
    await waitFor(() => state.detail.value?.playlist.rowId === 2, '初始详情未加载');

    const deletion = state.deletePlaylist(2);
    await new Promise((resolve) => setTimeout(resolve, 10));
    releaseList();
    const ok = await deletion;

    assert.equal(ok, true);
    assert.deepEqual(
      state.playlists.value.map((item) => item.rowId),
      [1, 3],
      '陈旧列表响应带回来的已删行必须被再次过滤掉'
    );
    assert.deepEqual(selectedCalls, [3], '相邻选中不得落回刚删掉的歌单');
    assert.equal(state.detail.value?.playlist.rowId, 3);
  } finally {
    globalThis.fetch = originalFetch;
    apiClient.remotePlaylistDelete = originalDelete;
  }
});
