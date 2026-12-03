import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { handleSettingsGetRequest, handleSettingsUiRequest } from '../src/main/handlers/settingsHandlers.ts';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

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

test('POST /api/settings/ui：拒绝未知字段与非法 locale（400 + code: invalid_locale）', async () => {
  let saved = 0;
  let notified = 0;
  const ctx = {
    saveUiLocale: async (locale) => {
      saved += 1;
      return locale;
    },
    onLocaleChanged: () => {
      notified += 1;
    }
  };

  for (const body of [{ locale: 'ja' }, { locale: 'zh-TW' }, { locale: 'en', extra: 1 }, {}]) {
    const res = makeResponse();
    const handled = await handleSettingsUiRequest(makeJsonRequest('POST', '/api/settings/ui', body), res, ctx);
    assert.equal(handled, true);
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().code, 'invalid_locale');
  }
  assert.equal(saved, 0);
  assert.equal(notified, 0);

  const badJsonRes = makeResponse();
  await handleSettingsUiRequest(makeJsonRequest('POST', '/api/settings/ui', '{bad'), badJsonRes, ctx);
  assert.equal(badJsonRes.statusCode, 400);
});

test('POST /api/settings/ui：接受 zh-CN 与 en、落盘并同步通知主进程壳', async () => {
  const persisted = [];
  const notified = [];
  const ctx = {
    saveUiLocale: async (locale) => {
      persisted.push(locale);
      return locale;
    },
    onLocaleChanged: (locale) => {
      notified.push(locale);
    }
  };

  for (const locale of ['en', 'zh-CN']) {
    const res = makeResponse();
    const handled = await handleSettingsUiRequest(makeJsonRequest('POST', '/api/settings/ui', { locale }), res, ctx);
    assert.equal(handled, true);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { success: true, locale });
  }
  assert.deepEqual(persisted, ['en', 'zh-CN']);
  assert.deepEqual(notified, ['en', 'zh-CN']);
});

test('GET /api/settings：返回当前 locale', async () => {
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
    getUiLocale: async () => 'en',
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
  assert.equal(res.json().locale, 'en');
});

test('SettingsGeneralSection 仅提供简体中文与 English 切换，不含「跟随系统」', () => {
  const source = fs.readFileSync(path.join(renderer, 'components', 'settings', 'SettingsGeneralSection.vue'), 'utf8');
  assert.match(source, /t\('settings\.general\.languageZhCn'\)/);
  assert.match(source, /t\('settings\.general\.languageEn'\)/);
  assert.equal(zhCN.settings.general.languageZhCn, '简体中文');
  assert.equal(zhCN.settings.general.languageEn, 'English');
  assert.equal(en.settings.general.languageZhCn, '简体中文');
  assert.equal(en.settings.general.languageEn, 'English');
  assert.match(source, /onUpdateUiLocale\('zh-CN'\)/);
  assert.match(source, /onUpdateUiLocale\('en'\)/);
  assert.doesNotMatch(source, /跟随系统/);
});
