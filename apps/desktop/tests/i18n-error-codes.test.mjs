import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

import { WebDavError } from '@okashi/indexer';
import { LrcTimelineEditError } from '@okashi/lyric-parser';
import { ImportError } from '@okashi/music-import';

import { ApiError, apiErrorMessage, apiPost } from '../src/renderer/utils/apiClient.ts';
import { i18n } from '../src/renderer/i18n/index.ts';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';
import ja from '../src/renderer/i18n/locales/ja.ts';
import { validateLibraryPaths } from '../src/main/services/workspaceConfig.ts';
import { handleSettingsLibraryRequest, handleSettingsRebuildRequest } from '../src/main/handlers/settingsHandlers.ts';
import {
  handleTokenizerDictionaryDownloadRequest,
  handleTokenizerDictionaryRemoveRequest,
  handleTokenizerDictionaryRestoreRequest,
  handleTokenizerDictionarySelectRequest
} from '../src/main/handlers/tokenizerDictionaryHandlers.ts';
import {
  handleLyricsTimelineRequest,
  handleLyricsTimelineUndoRequest
} from '../src/main/handlers/lyricsTimelineHandlers.ts';
import { LyricsTimelineServiceError } from '../src/main/services/lyricsTimelineErrors.ts';
import { handleImportPreviewRequest, handleImportStartRequest } from '../src/main/handlers/importHandlers.ts';
import {
  handleRemotePlaylistDeleteRequest,
  handleRemotePlaylistDetailRequest,
  handleRemotePlaylistSyncRequest
} from '../src/main/handlers/remoteHandlers.ts';
import {
  handleWebDavConnectionDeleteRequest,
  handleWebDavConnectionSaveRequest,
  handleWebDavListRequest
} from '../src/main/handlers/webDavHandlers.ts';
import { WebDavConflictError, WebDavValidationError } from '../src/main/services/webDavValidationError.ts';

function makeJsonRequest(method, url, body) {
  const raw = typeof body === 'string' ? body : body === undefined ? '' : JSON.stringify(body);
  const req = Readable.from(raw ? [raw] : []);
  req.method = method;
  req.url = url;
  req.headers = { host: '127.0.0.1:3001' };
  return req;
}

function makeResponse() {
  const res = {
    statusCode: 200,
    rawBody: '',
    writeHead(status) {
      res.statusCode = status;
      return res;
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

function assertErrorCodeDefined(code) {
  assert.ok(Object.hasOwn(zhCN.errors, code), `zh-CN.errors missing key: ${code}`);
  assert.ok(Object.hasOwn(en.errors, code), `en.errors missing key: ${code}`);
  assert.ok(Object.hasOwn(ja.errors, code), `ja.errors missing key: ${code}`);
}

test('ApiError 与 apiErrorMessage：按当前 locale 翻译 code + params，未知 code 回落 detail', () => {
  const prevLocale = i18n.global.locale.value;
  try {
    const err = new ApiError(
      '音频路径必须是绝对路径: ./music',
      400,
      '音频路径必须是绝对路径: ./music',
      'library_audio_path_not_absolute',
      {
        dir: './music'
      }
    );
    i18n.global.locale.value = 'zh-CN';
    assert.equal(apiErrorMessage(err, 'fallback'), '音频路径必须是绝对路径：./music');

    i18n.global.locale.value = 'en';
    assert.equal(apiErrorMessage(err, 'fallback'), 'Audio folder path must be absolute: ./music');

    i18n.global.locale.value = 'ja';
    assert.equal(apiErrorMessage(err, 'fallback'), '音声パスは絶対パスである必要があります：./music');

    const unknownCodeErr = new ApiError('raw server error', 400, 'raw server error', 'nonexistent_error_code');
    assert.equal(apiErrorMessage(unknownCodeErr, 'fallback'), 'raw server error');

    const noDetailErr = new ApiError('fallback（HTTP 500）', 500, null, null);
    assert.equal(apiErrorMessage(noDetailErr, 'fallback'), 'fallback');
  } finally {
    i18n.global.locale.value = prevLocale;
  }
});

test('apiPost：网络异常与服务端 code/params 透传到 ApiError', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    await assert.rejects(
      () => apiPost('/api/test', {}, '请求失败'),
      (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.code, 'network_interrupted');
        return true;
      }
    );

    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          error: 'Anki 中找不到笔记类型「Custom」',
          code: 'anki_model_not_found',
          params: { noteType: 'Custom' }
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    await assert.rejects(
      () => apiPost('/api/test', {}, '请求失败'),
      (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.code, 'anki_model_not_found');
        assert.deepEqual(error.params, { noteType: 'Custom' });
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('validateLibraryPaths：四类目录允许为空且仅对非空项校验绝对路径与可访问性', async () => {
  const emptyAll = await validateLibraryPaths({ audioDirs: [], lyricsDirs: [], videoDirs: [], subtitleDirs: [] });
  assert.equal(emptyAll.ok, true);

  const emptyDirs = await validateLibraryPaths({
    audioDirs: [process.cwd()],
    lyricsDirs: [process.cwd()],
    videoDirs: [],
    subtitleDirs: []
  });
  assert.equal(emptyDirs.ok, true);

  const relAudio = await validateLibraryPaths({
    audioDirs: ['relative-dir'],
    lyricsDirs: ['Z:/lrc'],
    videoDirs: [],
    subtitleDirs: []
  });
  assert.equal(relAudio.ok, false);
  assert.equal(relAudio.code, 'library_audio_path_not_absolute');
  assert.deepEqual(relAudio.params, { dir: 'relative-dir' });
  assert.equal(relAudio.message, '音频路径必须是绝对路径: relative-dir');
  assertErrorCodeDefined(relAudio.code);

  const relLyrics = await validateLibraryPaths({
    audioDirs: [process.cwd()],
    lyricsDirs: ['relative-lrc'],
    videoDirs: [],
    subtitleDirs: []
  });
  assert.equal(relLyrics.ok, false);
  assert.equal(relLyrics.code, 'library_lyrics_path_not_absolute');
  assert.deepEqual(relLyrics.params, { dir: 'relative-lrc' });
  assertErrorCodeDefined(relLyrics.code);

  const relVideo = await validateLibraryPaths({
    audioDirs: [process.cwd()],
    lyricsDirs: [process.cwd()],
    videoDirs: ['relative-vid'],
    subtitleDirs: []
  });
  assert.equal(relVideo.ok, false);
  assert.equal(relVideo.code, 'library_video_path_not_absolute');
  assert.deepEqual(relVideo.params, { dir: 'relative-vid' });
  assertErrorCodeDefined(relVideo.code);
});

test('settingsHandlers：重建/索引冲突与路径校验返回结构化 code', async () => {
  const busyRes = makeResponse();
  await handleSettingsLibraryRequest(makeJsonRequest('POST', '/api/settings/library', {}), busyRes, {
    getRebuildInProgress: () => true,
    updateWorkspacePaths: async () => ({ ok: true, indexed: 0, lyricsFound: 0 }),
    getWebDavConnections: async () => [],
    saveWebDavConnections: async () => {}
  });
  assert.equal(busyRes.statusCode, 409);
  assert.equal(busyRes.json().code, 'rebuild_in_progress');
  assertErrorCodeDefined(busyRes.json().code);

  const rebuildRes = makeResponse();
  await handleSettingsRebuildRequest(makeJsonRequest('POST', '/api/settings/rebuild', {}), rebuildRes, {
    getRebuildInProgress: () => false,
    getAutoIndexInProgress: () => true,
    requestRebuildCurrent: async () => {}
  });
  assert.equal(rebuildRes.statusCode, 409);
  assert.equal(rebuildRes.json().code, 'index_or_rebuild_in_progress');
  assertErrorCodeDefined(rebuildRes.json().code);
});

test('tokenizerDictionaryHandlers：409 冲突全部返回可翻译 code', async () => {
  const baseCtx = {
    getStatus: async () => ({ activeId: 'ipadic', dictionaries: [] }),
    startDownload: () => ({ started: false, reason: 'blocked' }),
    select: async () => ({ ok: false, reason: 'blocked' }),
    remove: async () => ({ removed: false, reason: 'blocked' }),
    restore: async () => ({ restored: false, reason: 'blocked' }),
    isDownloading: () => false,
    isRebuilding: () => false,
    isIndexTaskRunning: () => false,
    isIndexing: () => false
  };

  const dlRebuild = makeResponse();
  await handleTokenizerDictionaryDownloadRequest(
    makeJsonRequest('POST', '/api/tokenizer-dictionaries/download', { id: 'unidic' }),
    dlRebuild,
    { ...baseCtx, isRebuilding: () => true }
  );
  assert.equal(dlRebuild.statusCode, 409);
  assert.equal(dlRebuild.json().code, 'tokenizer_download_blocked_by_rebuild');
  assertErrorCodeDefined(dlRebuild.json().code);

  const dlActive = makeResponse();
  await handleTokenizerDictionaryDownloadRequest(
    makeJsonRequest('POST', '/api/tokenizer-dictionaries/download', { id: 'unidic' }),
    dlActive,
    { ...baseCtx, isDownloading: () => true }
  );
  assert.equal(dlActive.statusCode, 409);
  assert.equal(dlActive.json().code, 'tokenizer_download_in_progress');
  assertErrorCodeDefined(dlActive.json().code);

  const selBusy = makeResponse();
  await handleTokenizerDictionarySelectRequest(
    makeJsonRequest('POST', '/api/tokenizer-dictionaries/select', { id: 'unidic' }),
    selBusy,
    { ...baseCtx, isRebuilding: () => true }
  );
  assert.equal(selBusy.statusCode, 409);
  assert.equal(selBusy.json().code, 'tokenizer_select_blocked_by_index');
  assertErrorCodeDefined(selBusy.json().code);

  for (const [override, expectedCode] of [
    [{ isDownloading: () => true }, 'tokenizer_remove_blocked_by_download'],
    [{ isRebuilding: () => true }, 'tokenizer_remove_blocked_by_rebuild'],
    [{ isIndexing: () => true }, 'tokenizer_remove_blocked_by_index']
  ]) {
    const rmRes = makeResponse();
    await handleTokenizerDictionaryRemoveRequest(
      makeJsonRequest('POST', '/api/tokenizer-dictionaries/remove', { id: 'unidic' }),
      rmRes,
      { ...baseCtx, ...override }
    );
    assert.equal(rmRes.statusCode, 409);
    assert.equal(rmRes.json().code, expectedCode);
    assertErrorCodeDefined(expectedCode);
  }
});

test('tokenizerDictionaryHandlers：随包词典恢复返回成功响应', async () => {
  const response = makeResponse();
  const context = {
    getStatus: async () => ({ items: [] }),
    startDownload: () => ({ started: false }),
    select: async () => ({ ok: false, reason: 'blocked' }),
    remove: async () => ({ removed: false, reason: 'blocked' }),
    restore: async (id) => ({ restored: true, id }),
    isDownloading: () => false,
    isRebuilding: () => false,
    isIndexTaskRunning: () => false,
    isIndexing: () => false
  };
  await handleTokenizerDictionaryRestoreRequest(
    makeJsonRequest('POST', '/api/tokenizer-dictionaries/restore', { id: 'ipadic' }),
    response,
    context
  );
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { restored: true, id: 'ipadic' });
});

test('lyricsTimelineHandlers：service error / edit error / 400 返回结构化 code', async () => {
  const editTimeline = async () => {
    throw new LyricsTimelineServiceError('conflict', '歌词文件已在外部变更', 409);
  };
  const undoTimeline = async () => {
    throw new LrcTimelineEditError('negative-time', '时间戳不能小于 0');
  };

  const badBody = makeResponse();
  await handleLyricsTimelineRequest(makeJsonRequest('POST', '/api/lyrics-timeline', '[]'), badBody, editTimeline);
  assert.equal(badBody.statusCode, 400);
  assert.equal(badBody.json().code, 'lyrics_timeline_invalid_request');
  assertErrorCodeDefined(badBody.json().code);

  const validEditBody = {
    songId: 'song-1',
    sourceFingerprint: `sha256:${'a'.repeat(64)}`,
    globalDeltaMs: 100,
    lineEdits: []
  };
  const conflictRes = makeResponse();
  await handleLyricsTimelineRequest(
    makeJsonRequest('POST', '/api/lyrics-timeline', validEditBody),
    conflictRes,
    editTimeline
  );
  assert.equal(conflictRes.statusCode, 409);
  assert.equal(conflictRes.json().code, 'lyrics_timeline_conflict');
  assertErrorCodeDefined(conflictRes.json().code);

  const badUndo = makeResponse();
  await handleLyricsTimelineUndoRequest(
    makeJsonRequest('POST', '/api/lyrics-timeline/undo', {}),
    badUndo,
    undoTimeline
  );
  assert.equal(badUndo.statusCode, 400);
  assert.equal(badUndo.json().code, 'lyrics_timeline_invalid_request');

  const editErrUndo = makeResponse();
  await handleLyricsTimelineUndoRequest(
    makeJsonRequest('POST', '/api/lyrics-timeline/undo', { songId: 'song-1' }),
    editErrUndo,
    undoTimeline
  );
  assert.equal(editErrUndo.statusCode, 400);
  assert.equal(editErrUndo.json().code, 'lyrics_timeline_invalid_edit');
  assertErrorCodeDefined(editErrUndo.json().code);
});

test('importHandlers / remoteHandlers / webDavHandlers：返回完整结构化错误码', async () => {
  const impBusy = makeResponse();
  await handleImportPreviewRequest(makeJsonRequest('POST', '/api/import/preview', { url: 'x' }), impBusy, {
    isRunning: () => true,
    hasPreview: () => false,
    preview: async () => ({}),
    start: () => {},
    getStatus: () => ({ mode: 'landing', state: 'idle' }),
    cancel: () => false
  });
  assert.equal(impBusy.json().code, 'import_already_running');
  assertErrorCodeDefined('import_already_running');

  const impNoUrl = makeResponse();
  await handleImportPreviewRequest(makeJsonRequest('POST', '/api/import/preview', { url: '  ' }), impNoUrl, {
    isRunning: () => false,
    hasPreview: () => false,
    preview: async () => ({}),
    start: () => {},
    getStatus: () => ({ mode: 'landing', state: 'idle' }),
    cancel: () => false
  });
  assert.equal(impNoUrl.json().code, 'import_url_required');
  assertErrorCodeDefined('import_url_required');

  const impBadInput = makeResponse();
  await handleImportPreviewRequest(makeJsonRequest('POST', '/api/import/preview', { url: 'bad' }), impBadInput, {
    isRunning: () => false,
    hasPreview: () => false,
    preview: async () => {
      throw new ImportError('bad_input', 'bad');
    },
    start: () => {},
    getStatus: () => ({ mode: 'landing', state: 'idle' }),
    cancel: () => false
  });
  assert.equal(impBadInput.json().code, 'import_bad_input');
  assertErrorCodeDefined('import_bad_input');

  const impNoPreview = makeResponse();
  await handleImportStartRequest(makeJsonRequest('POST', '/api/import/start', {}), impNoPreview, {
    isRunning: () => false,
    hasPreview: () => false,
    preview: async () => ({}),
    start: () => {},
    getStatus: () => ({ mode: 'landing', state: 'idle' }),
    cancel: () => false
  });
  assert.equal(impNoPreview.json().code, 'import_preview_required');
  assertErrorCodeDefined('import_preview_required');

  const remoteCtx = {
    listPlaylists: () => [],
    getPlaylistDetail: () => null,
    deletePlaylist: async () => ({ ok: false, code: 'locked', message: 'locked' }),
    syncPlaylist: () => ({ ok: false, code: 'needs_login', message: 'need login' })
  };
  const rDetail = makeResponse();
  await handleRemotePlaylistDetailRequest(
    makeJsonRequest('GET', '/api/remote-playlists/detail?id=99'),
    rDetail,
    remoteCtx
  );
  assert.equal(rDetail.json().code, 'remote_playlist_not_found');
  assertErrorCodeDefined('remote_playlist_not_found');

  const rDel = makeResponse();
  await handleRemotePlaylistDeleteRequest(makeJsonRequest('DELETE', '/api/remote-playlists?id=99'), rDel, remoteCtx);
  assert.equal(rDel.json().code, 'remote_playlist_delete_locked');
  assertErrorCodeDefined('remote_playlist_delete_locked');

  const rSync = makeResponse();
  await handleRemotePlaylistSyncRequest(
    makeJsonRequest('POST', '/api/remote-playlists/sync', { id: 99 }),
    rSync,
    remoteCtx
  );
  assert.equal(rSync.json().code, 'remote_login_required');
  assertErrorCodeDefined('remote_login_required');

  const davListAuth = makeResponse();
  await handleWebDavListRequest(
    makeJsonRequest('POST', '/api/webdav/list', {
      baseUrl: 'https://dav.example.com',
      username: 'u',
      password: 'p',
      path: '/'
    }),
    davListAuth,
    {
      testConnection: async () => ({ ok: true }),
      listDirectory: async () => {
        throw new WebDavError('auth', 'Unauthorized', 401);
      },
      preflight: async () => ({ ok: true }),
      saveConnection: async () => ({ id: '1' }),
      removeConnection: async () => {},
      isIndexBusy: () => false
    }
  );
  assert.equal(davListAuth.statusCode, 401);
  assert.equal(davListAuth.json().code, 'webdav_auth_failed');
  assertErrorCodeDefined('webdav_auth_failed');

  const davBusySave = makeResponse();
  await handleWebDavConnectionSaveRequest(makeJsonRequest('POST', '/api/webdav/connections', {}), davBusySave, {
    testConnection: async () => ({ ok: true }),
    listDirectory: async () => ({ path: '/', entries: [] }),
    preflight: async () => ({ ok: true }),
    saveConnection: async () => ({ id: '1' }),
    removeConnection: async () => {},
    isIndexBusy: () => true
  });
  assert.equal(davBusySave.statusCode, 409);
  assert.equal(davBusySave.json().code, 'webdav_blocked_by_index');
  assertErrorCodeDefined('webdav_blocked_by_index');

  const davValidation = makeResponse();
  await handleWebDavConnectionSaveRequest(
    makeJsonRequest('POST', '/api/webdav/connections', { baseUrl: 'x', username: 'u' }),
    davValidation,
    {
      testConnection: async () => ({ ok: true }),
      listDirectory: async () => ({ path: '/', entries: [] }),
      preflight: async () => ({ ok: true }),
      saveConnection: async () => {
        throw new WebDavValidationError('bad dav');
      },
      removeConnection: async () => {},
      isIndexBusy: () => false
    }
  );
  assert.equal(davValidation.statusCode, 400);
  assert.equal(davValidation.json().code, 'webdav_validation_failed');
  assertErrorCodeDefined('webdav_validation_failed');

  const davConflictDel = makeResponse();
  await handleWebDavConnectionDeleteRequest(
    makeJsonRequest('DELETE', '/api/webdav/connections?id=c1'),
    davConflictDel,
    {
      testConnection: async () => ({ ok: true }),
      listDirectory: async () => ({ path: '/', entries: [] }),
      preflight: async () => ({ ok: true }),
      saveConnection: async () => ({ id: '1' }),
      removeConnection: async () => {
        throw new WebDavConflictError('conflict');
      },
      isIndexBusy: () => false
    }
  );
  assert.equal(davConflictDel.statusCode, 409);
  assert.equal(davConflictDel.json().code, 'webdav_conflict');
  assertErrorCodeDefined('webdav_conflict');
});
