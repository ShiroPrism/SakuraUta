import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useSettings } from '../src/renderer/composables/useSettings.ts';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const panel = fs.readFileSync(
  path.join(here, '..', 'src', 'renderer', 'components', 'WebDavConnectionsPanel.vue'),
  'utf8'
);
const settings = fs.readFileSync(path.join(here, '..', 'src', 'renderer', 'composables', 'useSettings.ts'), 'utf8');

test('连接状态检测只针对已保存连接，并使用 connectionId 调用 preflight', () => {
  assert.match(panel, /persistedConnections: WebDavConnectionView\[\]/);
  const guard = panel.indexOf('if (!props.persistedConnections.some((connection) => connection.id === connectionId))');
  const preflight = panel.indexOf("'/api/webdav/preflight'", guard);
  assert.ok(guard >= 0, 'checkConnection 必须以 persisted connection 作为守卫');
  assert.ok(preflight > guard, 'preflight 必须在 persisted guard 之后才可能出现');
  assert.match(panel, /\{\s*connectionId\s*\}/);
  assert.doesNotMatch(panel, /sourceId:\s*connectionId/);
});

test('保存连接后持久化快照同步，目录草稿独立标记', () => {
  assert.match(
    settings,
    /persistedWebDavConnections\.value = replace\(persistedWebDavConnections\.value, connection\)/
  );
  assert.match(panel, /persistedConnections: WebDavConnectionView\[\]/);
  assert.match(panel, /t\('webdav\.draftBadge'\)/);
  assert.match(panel, /isRootsDraft\(connection\)/);
  assert.match(panel, /t\('webdav\.subtitle'\)/);
  assert.equal(zhCN.webdav.draftBadge, '目录待保存');
  assert.equal(zhCN.webdav.subtitle, '连接单独保存；目录选择在「保存并索引」后生效。');
  assert.ok(en.webdav.draftBadge.length > 0);
  assert.ok(en.webdav.subtitle.length > 0);
});

test('目录浏览使用请求序号，过期响应不回写', () => {
  assert.match(panel, /const sequence = \+\+browseSequence/);
  assert.match(panel, /sequence !== browseSequence/);
});

test('连接保存后两个列表同步、无需重建；根草稿只留在 settings 列表', async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  const connection = {
    id: 'connection-aaaa1111',
    label: 'NAS',
    baseUrl: 'http://nas.example.test/dav',
    username: 'alice',
    roots: [],
    hasPassword: true
  };
  const jsonResponse = (payload) => ({ ok: true, status: 200, json: async () => payload });
  globalThis.window = {
    okashi: {},
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval
  };
  globalThis.fetch = async (url, init = {}) => {
    const pathname = new URL(String(url)).pathname;
    const method = init.method ?? 'GET';
    if (pathname === '/api/settings') {
      return jsonResponse({
        audioDirs: [],
        lyricsDirs: [],
        videoDirs: [],
        subtitleDirs: [],
        webdavConnections: [connection],
        rebuildInProgress: false
      });
    }
    if (pathname === '/api/webdav/connections' && method === 'POST') {
      return jsonResponse({ connection });
    }
    if (pathname === '/api/settings/rebuild-status') {
      return jsonResponse({ rebuildInProgress: false });
    }
    throw new Error(`unexpected request: ${String(url)} ${method}`);
  };

  try {
    const settings = useSettings({
      setError: () => {},
      clearError: () => {},
      persistUiSettings: () => {}
    });
    await settings.loadBackendSettings();
    assert.equal(settings.settingsWebDavConnections.value.length, 1);
    assert.deepEqual(settings.persistedWebDavConnections.value, [connection]);
    assert.equal(settings.libraryDraftDirty.value, false);

    settings.updateWebDavConnectionRoots([
      {
        ...connection,
        roots: [{ remotePath: '/动画', enabled: true, roles: ['video'] }]
      }
    ]);
    assert.equal(settings.libraryDraftDirty.value, true);
    assert.deepEqual(settings.persistedWebDavConnections.value[0].roots, [], '状态检测仍使用已保存根');

    const saved = await settings.saveWebDavConnection({
      id: connection.id,
      label: 'NAS renamed',
      baseUrl: connection.baseUrl,
      username: connection.username
    });
    assert.equal(saved.label, 'NAS');
    assert.equal(settings.persistedWebDavConnections.value.length, 1);
    assert.equal(settings.persistedWebDavConnections.value[0].label, 'NAS');
    assert.deepEqual(settings.settingsWebDavConnections.value[0].roots, [
      { remotePath: '/动画', enabled: true, roles: ['video'] }
    ]);
    assert.equal(settings.libraryDraftDirty.value, true, '保存连接不清除未保存的根草稿');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  }
});
