import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { handleSettingsGetRequest, handleSettingsUiRequest } from '../src/main/handlers/settingsHandlers.ts';
import {
  loadSettingsJson,
  patchSettingsJson,
  readUiSettings,
  writeUiSettings
} from '../src/main/services/workspaceConfig.ts';
import { useSettings } from '../src/renderer/composables/useSettings.ts';
import {
  convertSimplifiedContentToTraditional,
  getUiLocale,
  resolveRendererBootstrapLocale,
  setConvertSimplifiedContentToTraditional,
  setUiLocale,
  shouldConvertSimplifiedContent
} from '../src/renderer/i18n/index.ts';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';
import zhTW from '../src/renderer/i18n/locales/zh-TW.ts';
import ja from '../src/renderer/i18n/locales/ja.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');

function makeJsonRequest(method, url, body) {
  const raw = typeof body === 'string' ? body : body === undefined ? '' : JSON.stringify(body);
  const req = Readable.from(raw ? [raw] : []);
  req.method = method;
  req.url = url;
  return req;
}

function makeResponse() {
  const res = {
    statusCode: 200,
    rawBody: '',
    writeHead(status) {
      res.statusCode = status;
    },
    end(chunk = '') {
      res.rawBody += String(chunk);
    },
    json() {
      return JSON.parse(res.rawBody);
    }
  };
  return res;
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('condition was not reached');
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function createSettingsHarness() {
  const requests = [];
  const errors = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => {
    const deferred = createDeferred();
    requests.push({ url: String(url), init, ...deferred });
    return deferred.promise;
  };
  const settings = useSettings({
    setError: (message) => errors.push(message),
    clearError: () => undefined,
    persistUiSettings: () => undefined
  });
  return {
    settings,
    requests,
    errors,
    restore: () => {
      globalThis.fetch = originalFetch;
    }
  };
}

function resetUiState() {
  setUiLocale('zh-CN');
  setConvertSimplifiedContentToTraditional(false);
}

test('renderer i18n 首帧使用浏览器系统语言并复用唯一映射', () => {
  const navigatorLanguage = typeof navigator === 'undefined' ? undefined : navigator.language;
  assert.equal(getUiLocale(), resolveRendererBootstrapLocale(navigatorLanguage));
  assert.equal(resolveRendererBootstrapLocale('zh-CN'), 'zh-CN');
  assert.equal(resolveRendererBootstrapLocale('zh-Hant-TW'), 'zh-TW');
  assert.equal(resolveRendererBootstrapLocale('en-GB'), 'en');
  assert.equal(resolveRendererBootstrapLocale('ja-JP'), 'ja');
  assert.equal(resolveRendererBootstrapLocale('fr-FR'), 'en');
});

test('POST /api/settings/ui：拒绝空 patch、未知字段与非法字段类型', async () => {
  let saved = 0;
  let notified = 0;
  const ctx = {
    saveUiSettings: async () => {
      saved += 1;
      return { locale: 'zh-CN', convertSimplifiedContentToTraditional: false };
    },
    onLocaleChanged: () => {
      notified += 1;
    }
  };

  for (const body of [
    { locale: 'fr' },
    { locale: 'en', extra: 1 },
    {},
    { convertSimplifiedContentToTraditional: 'yes' },
    { locale: 'zh-TW', convertSimplifiedContentToTraditional: 1 }
  ]) {
    const res = makeResponse();
    const handled = await handleSettingsUiRequest(makeJsonRequest('POST', '/api/settings/ui', body), res, ctx);
    assert.equal(handled, true);
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().code, 'invalid_ui_settings');
  }
  assert.equal(saved, 0);
  assert.equal(notified, 0);

  for (const malformedBody of ['{bad', 'null', '[]']) {
    const malformedRes = makeResponse();
    await handleSettingsUiRequest(makeJsonRequest('POST', '/api/settings/ui', malformedBody), malformedRes, ctx);
    assert.equal(malformedRes.statusCode, 400);
  }
});

test('POST /api/settings/ui：四语与独立转换偏好可分别或同时 patch', async () => {
  const patches = [];
  const notified = [];
  let state = { locale: 'zh-CN', convertSimplifiedContentToTraditional: false };
  const ctx = {
    saveUiSettings: async (patch) => {
      patches.push(patch);
      state = { ...state, ...patch };
      return { ...state };
    },
    onLocaleChanged: (locale) => {
      notified.push(locale);
    }
  };

  const requests = [
    { body: { locale: 'en' }, expected: { locale: 'en', convertSimplifiedContentToTraditional: false } },
    { body: { locale: 'ja' }, expected: { locale: 'ja', convertSimplifiedContentToTraditional: false } },
    { body: { locale: 'zh-TW' }, expected: { locale: 'zh-TW', convertSimplifiedContentToTraditional: false } },
    {
      body: { convertSimplifiedContentToTraditional: true },
      expected: { locale: 'zh-TW', convertSimplifiedContentToTraditional: true }
    },
    {
      body: { locale: 'zh-CN', convertSimplifiedContentToTraditional: false },
      expected: { locale: 'zh-CN', convertSimplifiedContentToTraditional: false }
    }
  ];

  for (const { body, expected } of requests) {
    const res = makeResponse();
    const handled = await handleSettingsUiRequest(makeJsonRequest('POST', '/api/settings/ui', body), res, ctx);
    assert.equal(handled, true);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { success: true, ...expected });
  }

  assert.deepEqual(
    patches,
    requests.map((item) => item.body)
  );
  assert.deepEqual(notified, ['en', 'ja', 'zh-TW', 'zh-CN']);
});

test('GET /api/settings：返回归一化后的 locale 与转换偏好', async () => {
  const res = makeResponse();
  const handled = await handleSettingsGetRequest(makeJsonRequest('GET', '/api/settings'), res, {
    getWorkspacePaths: async () => ({ audioDirs: [], lyricsDirs: [], videoDirs: [], subtitleDirs: [] }),
    getTtsSettings: async () => ({
      languages: {
        ja: { engineId: 'edge', speed: 1, voiceByEngine: {} },
        en: { engineId: 'edge', speed: 1, voiceByEngine: {} },
        zh: { engineId: 'edge', speed: 1, voiceByEngine: {} },
        ko: { engineId: 'edge', speed: 1, voiceByEngine: {} }
      },
      voicevox: { port: 50021 }
    }),
    getUiSettings: async () => ({ locale: 'zh-TW', convertSimplifiedContentToTraditional: true }),
    getWebDavConnections: async () => [],
    getStatusSnapshot: () => ({
      rebuildInProgress: false,
      rebuildProgress: {
        totalSongs: 0,
        processedSongs: 0,
        failedSongs: 0,
        currentSongId: '',
        message: '',
        completed: true,
        startedAt: 0,
        finishedAt: 0
      },
      autoIndexInProgress: false,
      autoIndexPending: false,
      watcherReady: false,
      watchedPaths: [],
      watcherError: '',
      lastLibraryChangeAt: 0,
      lastIndexStartedAt: 0,
      lastIndexFinishedAt: 0,
      lastIndexSummary: null,
      lastIndexError: '',
      indexDeferredReason: '',
      backgroundPhase: {
        active: false,
        step: null,
        startedAt: 0,
        stepStartedAt: 0,
        lastError: '',
        lastFinishedAt: 0
      }
    })
  });
  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().locale, 'zh-TW');
  assert.equal(res.json().convertSimplifiedContentToTraditional, true);
});

test('settings.json 旧配置兼容，且并发独立 patch 不互相覆盖', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'okashi-ui-settings-'));
  const previousAppRoot = process.env.OKASHI_APP_ROOT;
  try {
    await mkdir(path.join(root, 'data'), { recursive: true });
    await writeFile(
      path.join(root, 'data', 'settings.json'),
      JSON.stringify({ locale: 'en', audioDirs: ['legacy-audio'] }, null, 2),
      'utf8'
    );
    process.env.OKASHI_APP_ROOT = root;

    assert.deepEqual(await readUiSettings(), {
      locale: 'en',
      convertSimplifiedContentToTraditional: false
    });

    await Promise.all([
      writeUiSettings({ locale: 'zh-TW' }),
      writeUiSettings({ convertSimplifiedContentToTraditional: true }),
      patchSettingsJson(root, { subtitleDirs: ['legacy-subtitle'] }),
      patchSettingsJson(root, { showOnlinePlaylists: true })
    ]);

    assert.deepEqual(await readUiSettings(), {
      locale: 'zh-TW',
      convertSimplifiedContentToTraditional: true
    });
    const settings = await loadSettingsJson(root);
    assert.deepEqual(settings?.audioDirs, ['legacy-audio']);
    assert.deepEqual(settings?.subtitleDirs, ['legacy-subtitle']);
    assert.equal(settings?.showOnlinePlaylists, true);

    const settingsPath = path.join(root, 'data', 'settings.json');
    await Promise.all([
      ...Array.from({ length: 12 }, (_, index) =>
        writeUiSettings({ convertSimplifiedContentToTraditional: index % 2 === 0 })
      ),
      ...Array.from({ length: 40 }, () => fs.promises.readFile(settingsPath, 'utf8'))
    ]);
    assert.equal((await loadSettingsJson(root))?.convertSimplifiedContentToTraditional, false);
  } finally {
    if (previousAppRoot === undefined) {
      delete process.env.OKASHI_APP_ROOT;
    } else {
      process.env.OKASHI_APP_ROOT = previousAppRoot;
    }
    await rm(root, { recursive: true, force: true });
  }
});

test('useSettings 串行提交语言 patch；两次失败时恢复最后确认值而非前一个乐观值', async () => {
  resetUiState();
  const harness = createSettingsHarness();
  try {
    const first = harness.settings.saveUiLocale('en');
    const second = harness.settings.saveUiLocale('zh-TW');
    assert.equal(harness.settings.uiLocale.value, 'zh-TW');
    await waitFor(() => harness.requests.length === 1);
    assert.equal(JSON.parse(harness.requests[0].init.body).locale, 'en');

    harness.requests[0].reject(new TypeError('Failed to fetch'));
    await waitFor(() => harness.requests.length === 2);
    assert.equal(JSON.parse(harness.requests[1].init.body).locale, 'zh-TW');
    harness.requests[1].reject(new TypeError('Failed to fetch'));

    assert.deepEqual(await Promise.all([first, second]), [false, false]);
    assert.equal(harness.settings.uiLocale.value, 'zh-CN');
    assert.equal(harness.errors.length, 1, '仅最后一次失败显示错误');
  } finally {
    harness.restore();
    resetUiState();
  }
});

test('useSettings 连续转换开关失败后恢复 confirmed false，不残留前一个 true 意图', async () => {
  resetUiState();
  setUiLocale('zh-TW');
  const harness = createSettingsHarness();
  try {
    const first = harness.settings.saveConvertSimplifiedContentToTraditional(true);
    const second = harness.settings.saveConvertSimplifiedContentToTraditional(false);
    assert.equal(convertSimplifiedContentToTraditional.value, false);
    await waitFor(() => harness.requests.length === 1);
    assert.deepEqual(JSON.parse(harness.requests[0].init.body), {
      convertSimplifiedContentToTraditional: true
    });

    harness.requests[0].reject(new TypeError('Failed to fetch'));
    await waitFor(() => harness.requests.length === 2);
    assert.deepEqual(JSON.parse(harness.requests[1].init.body), {
      convertSimplifiedContentToTraditional: false
    });
    harness.requests[1].reject(new TypeError('Failed to fetch'));

    assert.deepEqual(await Promise.all([first, second]), [false, false]);
    assert.equal(convertSimplifiedContentToTraditional.value, false);
    assert.equal(shouldConvertSimplifiedContent.value, false);
    assert.equal(harness.errors.length, 1);
  } finally {
    harness.restore();
    resetUiState();
  }
});

test('useSettings 保留成功请求的 confirmed 值，最后一次失败回滚到该值', async () => {
  resetUiState();
  const harness = createSettingsHarness();
  try {
    const first = harness.settings.saveUiLocale('en');
    const second = harness.settings.saveUiLocale('zh-TW');
    await waitFor(() => harness.requests.length === 1);
    harness.requests[0].resolve(jsonResponse({ success: true, locale: 'en' }));
    assert.equal(await first, true);

    await waitFor(() => harness.requests.length === 2);
    harness.requests[1].reject(new TypeError('Failed to fetch'));
    assert.equal(await second, false);
    assert.equal(harness.settings.uiLocale.value, 'en');
  } finally {
    harness.restore();
    resetUiState();
  }
});

test('useSettings 忽略晚到的启动 GET，不覆盖用户已提交的界面语言', async () => {
  resetUiState();
  const harness = createSettingsHarness();
  try {
    const loading = harness.settings.loadBackendSettings();
    await waitFor(() => harness.requests.length === 1);
    const saving = harness.settings.saveUiLocale('zh-TW');
    await waitFor(() => harness.requests.length === 2);

    harness.requests[1].resolve(jsonResponse({ success: true, locale: 'zh-TW' }));
    assert.equal(await saving, true);
    harness.requests[0].resolve(jsonResponse({ locale: 'en', convertSimplifiedContentToTraditional: true }));
    await loading;

    assert.equal(harness.settings.uiLocale.value, 'zh-TW');
    assert.equal(harness.settings.convertSimplifiedContentToTraditional.value, true);
    assert.equal(shouldConvertSimplifiedContent.value, true);
    assert.equal(harness.settings.isBackendSettingsLoaded.value, true);
  } finally {
    harness.restore();
    resetUiState();
  }
});

test('useSettings 启动 GET 的持久化语言优先于 renderer 系统语言首帧', async () => {
  resetUiState();
  setUiLocale('zh-CN');
  const harness = createSettingsHarness();
  try {
    const loading = harness.settings.loadBackendSettings();
    await waitFor(() => harness.requests.length === 1);
    harness.requests[0].resolve(jsonResponse({ locale: 'en', convertSimplifiedContentToTraditional: false }));
    await loading;

    assert.equal(harness.settings.uiLocale.value, 'en');
    assert.equal(getUiLocale(), 'en');
  } finally {
    harness.restore();
    resetUiState();
  }
});

test('SettingsGeneralSection 使用四语 Select，并仅在 zh-TW 显示内容转换 Switch', () => {
  const source = fs.readFileSync(path.join(renderer, 'components', 'settings', 'SettingsGeneralSection.vue'), 'utf8');
  assert.match(source, /<Select\s+:model-value="uiLocale"/);
  assert.match(source, /<SelectTrigger[^>]+class="w-\[128px\]"[^>]+aria-label="t\('settings\.general\.language'\)"/);
  assert.match(source, /<SelectItem value="zh-CN">\{\{ t\('settings\.general\.languageZhCn'\)/);
  assert.match(source, /<SelectItem value="zh-TW">\{\{ t\('settings\.general\.languageZhTw'\)/);
  assert.match(source, /<SelectItem value="en">\{\{ t\('settings\.general\.languageEn'\)/);
  assert.match(source, /<SelectItem value="ja">\{\{ t\('settings\.general\.languageJa'\)/);
  assert.match(source, /v-if="uiLocale === 'zh-TW'"/);
  assert.match(source, /:model-value="convertSimplifiedContentToTraditional"/);
  assert.match(source, /onUpdateConvertSimplifiedContentToTraditional\(Boolean\(v\)\)/);
  assert.doesNotMatch(source, /跟随系统/);
});

test('语言选项使用各自文字形，转换开关与说明在四份语言包中完整', () => {
  for (const messages of [zhCN, zhTW, en, ja]) {
    assert.equal(messages.settings.general.languageZhCn, '简体中文');
    assert.equal(messages.settings.general.languageZhTw, '繁體中文');
    assert.equal(messages.settings.general.languageEn, 'English');
    assert.equal(messages.settings.general.languageJa, '日本語');
    assert.ok(messages.settings.general.convertSimplifiedContentToTraditional);
    assert.ok(messages.settings.general.convertSimplifiedContentToTraditionalHint);
    assert.ok(messages.errors.invalid_ui_settings);
    assert.ok(messages.errors.save_ui_settings_failed);
  }
});

test('useSettings 切换到 ja 时更新 getUiLocale 且不启用简繁转换', async () => {
  resetUiState();
  setConvertSimplifiedContentToTraditional(true);
  const harness = createSettingsHarness();
  try {
    const saving = harness.settings.saveUiLocale('ja');
    await waitFor(() => harness.requests.length === 1);
    assert.equal(JSON.parse(harness.requests[0].init.body).locale, 'ja');
    harness.requests[0].resolve(jsonResponse({ success: true, locale: 'ja' }));
    assert.equal(await saving, true);
    assert.equal(harness.settings.uiLocale.value, 'ja');
    assert.equal(getUiLocale(), 'ja');
    assert.equal(shouldConvertSimplifiedContent.value, false);
  } finally {
    harness.restore();
    resetUiState();
  }
});
