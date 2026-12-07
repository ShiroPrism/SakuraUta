import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextTick } from 'vue';
import { useSettings } from '../src/renderer/composables/useSettings.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');
const settings = fs.readFileSync(path.join(renderer, 'composables', 'useSettings.ts'), 'utf8');
const bindings = fs.readFileSync(path.join(renderer, 'composables', 'useViewBindings.ts'), 'utf8');

test('媒体库草稿标记初始为 false，并覆盖全部目录与 WebDAV 根草稿入口', () => {
  assert.match(settings, /const libraryDraftDirty = ref\(false\)/);
  assert.equal(
    (settings.match(/libraryDraftDirty\.value = true/g) ?? []).length,
    6,
    'browseDirInto(1) + 音频/歌词/视频/字幕移除(4) + WebDAV 目录草稿(1)'
  );
  assert.match(settings, /const browseAudioDir = \(\) => browseDirInto\(settingsAudioDirs\)/);
  assert.match(settings, /const browseLyricsDir = \(\) => browseDirInto\(settingsLyricsDirs\)/);
  assert.match(settings, /const browseVideoDir = \(\) => browseDirInto\(settingsVideoDirs\)/);
  assert.match(settings, /const browseSubtitleDir = \(\) => browseDirInto\(settingsSubtitleDirs\)/);
  assert.match(settings, /libraryDraftDirty,/);
});

test('后端读取成功与媒体库保存成功都会清除草稿标记', () => {
  const loadStart = settings.indexOf('const loadBackendSettings');
  const loadEnd = settings.indexOf('const startRebuildPolling', loadStart);
  const loadBlock = settings.slice(loadStart, loadEnd);
  assert.match(loadBlock, /libraryDraftDirty\.value = false/);
  assert.equal((loadBlock.match(/libraryDraftDirty\.value = false/g) ?? []).length, 1);

  const applyStart = settings.indexOf('const applyLibraryPath');
  const applyEnd = settings.indexOf('const browseAudioDir', applyStart);
  const applyBlock = settings.slice(applyStart, applyEnd);
  assert.match(applyBlock, /libraryDraftDirty\.value = false/);
  assert.equal((applyBlock.match(/libraryDraftDirty\.value = false/g) ?? []).length, 1);
});

test('草稿标记经 useViewBindings 投影到设置页', () => {
  assert.match(bindings, /libraryDirty: settings\.libraryDraftDirty\.value/);
});

test('草稿标记由媒体库动作实际驱动，并且只在成功读写后清除', async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  let failSave = false;
  let failLoad = false;
  let saveRequests = 0;

  const jsonResponse = (payload, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload
  });

  globalThis.window = {
    okashi: {
      pickLibraryDirectory: async () => '/picked/folder'
    },
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval
  };
  globalThis.fetch = async (url, init = {}) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname === '/api/settings/library') {
      saveRequests += 1;
      if (failSave) {
        return jsonResponse({ error: '保存失败' }, 400);
      }
      return jsonResponse({
        mode: 'index',
        deferredReason: null,
        audioDirs: ['/saved/audio'],
        lyricsDirs: ['/saved/lyrics'],
        videoDirs: [],
        subtitleDirs: [],
        webdavConnections: []
      });
    }
    if (pathname === '/api/webdav/connections') {
      return jsonResponse({ success: true });
    }
    if (pathname === '/api/settings/rebuild-status') {
      return jsonResponse({ rebuildInProgress: false });
    }
    if (pathname === '/api/settings') {
      if (failLoad) {
        return jsonResponse({ error: '读取失败' }, 500);
      }
      return jsonResponse({
        audioDirs: ['/loaded/audio'],
        lyricsDirs: ['/loaded/lyrics'],
        videoDirs: [],
        subtitleDirs: [],
        webdavConnections: [],
        rebuildInProgress: false
      });
    }
    throw new Error(`unexpected request: ${String(url)} ${init.method ?? 'GET'}`);
  };

  try {
    const settings = useSettings({
      setError: () => {},
      clearError: () => {},
      persistUiSettings: () => {}
    });

    for (const [method, field] of [
      ['browseAudioDir', 'settingsAudioDirs'],
      ['browseLyricsDir', 'settingsLyricsDirs'],
      ['browseVideoDir', 'settingsVideoDirs'],
      ['browseSubtitleDir', 'settingsSubtitleDirs']
    ]) {
      settings[field].value = [];
      settings.libraryDraftDirty.value = false;
      await settings[method]();
      assert.equal(settings.libraryDraftDirty.value, true, `${method} 应触发草稿标记`);
      assert.deepEqual(settings[field].value, ['/picked/folder']);
    }

    for (const [method, field] of [
      ['removeAudioDir', 'settingsAudioDirs'],
      ['removeLyricsDir', 'settingsLyricsDirs'],
      ['removeVideoDir', 'settingsVideoDirs'],
      ['removeSubtitleDir', 'settingsSubtitleDirs']
    ]) {
      settings[field].value = ['/remove'];
      settings.libraryDraftDirty.value = false;
      settings[method](0);
      assert.equal(settings.libraryDraftDirty.value, true, `${method} 应触发草稿标记`);
      assert.deepEqual(settings[field].value, []);
    }

    const connection = {
      id: 'source-1',
      label: '视频库',
      baseUrl: 'http://127.0.0.1:5244/dav',
      username: '',
      hasPassword: false,
      roots: [{ remotePath: '/', enabled: true, roles: ['video', 'subtitle'] }]
    };
    settings.settingsWebDavConnections.value = [connection];
    settings.persistedWebDavConnections.value = [connection];
    settings.libraryDraftDirty.value = false;
    settings.updateWebDavConnectionRoots([
      { ...connection, roots: [{ remotePath: '/新根', enabled: true, roles: ['video'] }] }
    ]);
    assert.equal(settings.libraryDraftDirty.value, true, '根目录草稿应触发媒体库草稿标记');

    settings.libraryDraftDirty.value = false;
    await settings.removeWebDavConnection(connection.id);
    assert.equal(settings.libraryDraftDirty.value, false, '连接删除立即生效，不应伪装成待保存草稿');
    assert.deepEqual(settings.settingsWebDavConnections.value, []);

    settings.settingsAudioDirs.value = ['/audio'];
    settings.settingsLyricsDirs.value = ['/lyrics'];
    settings.libraryDraftDirty.value = true;
    await settings.applyLibraryPath();
    assert.equal(settings.libraryDraftDirty.value, false, '保存成功应清除草稿标记');

    settings.libraryDraftDirty.value = true;
    failSave = true;
    await settings.applyLibraryPath();
    assert.equal(settings.libraryDraftDirty.value, true, '保存失败应保留草稿标记');

    settings.libraryDraftDirty.value = true;
    settings.isRebuilding.value = true;
    const beforeBlockedSave = saveRequests;
    await settings.applyLibraryPath();
    assert.equal(settings.libraryDraftDirty.value, true, '重建中保存被拦截时应保留草稿');
    assert.equal(saveRequests, beforeBlockedSave, '重建中不得发出保存请求');
    settings.isRebuilding.value = false;

    settings.libraryDraftDirty.value = true;
    await settings.loadBackendSettings();
    assert.equal(settings.libraryDraftDirty.value, false, '重新读取成功后应清除草稿标记');

    settings.libraryDraftDirty.value = true;
    failLoad = true;
    await settings.loadBackendSettings();
    assert.equal(settings.libraryDraftDirty.value, true, '重新读取失败应保留草稿标记');

    settings.stopRebuildPolling();
    await nextTick();
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  }
});

test('增删文件夹后自动防抖保存并清除草稿标记（无需手动点击保存）', async () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  let saveRequests = 0;

  globalThis.window = {
    okashi: {
      pickLibraryDirectory: async () => '/picked/auto'
    },
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval
  };
  globalThis.fetch = async (url, init = {}) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname === '/api/settings/library') {
      saveRequests += 1;
      const body = JSON.parse(String(init.body ?? '{}'));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          mode: 'index',
          deferredReason: null,
          audioDirs: body.audioDirs ?? [],
          lyricsDirs: body.lyricsDirs ?? [],
          videoDirs: body.videoDirs ?? [],
          subtitleDirs: body.subtitleDirs ?? [],
          webdavConnections: []
        })
      };
    }
    if (pathname === '/api/settings/rebuild-status') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ rebuildInProgress: false, indexInProgress: false })
      };
    }
    throw new Error(`unexpected request: ${String(url)}`);
  };

  try {
    const settings = useSettings({
      setError: () => {},
      clearError: () => {},
      persistUiSettings: () => {}
    });

    await settings.browseAudioDir();
    settings.settingsAudioDirs.value = ['/keep', '/drop'];
    settings.removeAudioDir(1);
    assert.equal(saveRequests, 0, '短防抖窗口内连续改动应合并为一次保存');

    await new Promise((resolve) => setTimeout(resolve, 750));
    assert.equal(saveRequests, 1, '防抖到期后应自动保存并索引');
    assert.equal(settings.libraryDraftDirty.value, false, '自动保存成功后应清除草稿标记');
    assert.deepEqual(settings.settingsAudioDirs.value, ['/keep']);

    settings.stopRebuildPolling();
    await nextTick();
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  }
});
