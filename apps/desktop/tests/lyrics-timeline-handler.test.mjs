/**
 * /api/lyrics-timeline 与 /api/lyrics-timeline/undo 的 handler 形状测试。
 * 服务被 stub 掉；这里只钉 transport 的参数校验与状态码映射。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LrcTimelineEditError } from '@okashi/lyric-parser';
import {
  handleLyricsTimelineRequest,
  handleLyricsTimelineUndoRequest
} from '../src/main/handlers/lyricsTimelineHandlers.ts';
import { LyricsTimelineServiceError } from '../src/main/services/lyricsTimelineErrors.ts';

const VALID_FINGERPRINT = `sha256:${'a'.repeat(64)}`;

function makeRequest({ method = 'POST', url = '/api/lyrics-timeline', body } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body ?? {});
  const chunks = [Buffer.from(raw, 'utf8')];
  return {
    method,
    url,
    headers: {},
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) {
        yield chunk;
      }
    }
  };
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

const VALID_EDIT = {
  songId: 'song-1',
  sourceFingerprint: VALID_FINGERPRINT,
  globalDeltaMs: 500,
  lineEdits: [
    {
      group: [{ lineIndex: 2, tokenIndex: 0 }],
      targetTimeMs: 1500
    }
  ]
};

test('合法保存 body → 200，原样交给服务并透传结果', async () => {
  const res = makeResponse();
  let received = null;
  const result = {
    songId: 'song-1',
    sidecar: { status: 'retimed' },
    indexQueued: true,
    undoAvailable: true,
    metadata: null
  };

  assert.equal(
    await handleLyricsTimelineRequest(makeRequest({ body: VALID_EDIT }), res, async (input) => {
      received = input;
      return result;
    }),
    true
  );
  assert.equal(res.statusCode, 200);
  assert.deepEqual(received, VALID_EDIT);
  assert.deepEqual(res.json(), result);
});

test('非法保存 body → 400，且不调用服务', async () => {
  for (const body of [
    {},
    { ...VALID_EDIT, songId: '' },
    { ...VALID_EDIT, sourceFingerprint: 'not-a-hash' },
    { ...VALID_EDIT, globalDeltaMs: 1.5 },
    { ...VALID_EDIT, lineEdits: [{ group: [], targetTimeMs: 1500 }] },
    { ...VALID_EDIT, lineEdits: [{ group: [{ lineIndex: -1, tokenIndex: 0 }], targetTimeMs: 1500 }] },
    '{not json'
  ]) {
    const res = makeResponse();
    assert.equal(
      await handleLyricsTimelineRequest(makeRequest({ body }), res, async () => {
        throw new Error('service must not be called');
      }),
      true
    );
    assert.equal(res.statusCode, 400);
    assert.equal(typeof res.json().error, 'string');
  }
});

test('服务错误映射：冲突 409、时间轴编辑 400、未预期 500', async () => {
  const conflict = makeResponse();
  await handleLyricsTimelineRequest(makeRequest({ body: VALID_EDIT }), conflict, async () => {
    throw new LyricsTimelineServiceError('conflict', '文件已被外部修改', 409);
  });
  assert.equal(conflict.statusCode, 409);
  assert.deepEqual(conflict.json(), { error: '文件已被外部修改', code: 'lyrics_timeline_conflict' });

  const invalidTime = makeResponse();
  await handleLyricsTimelineRequest(makeRequest({ body: VALID_EDIT }), invalidTime, async () => {
    throw new LrcTimelineEditError('negative-time', '时间戳不能小于 0');
  });
  assert.equal(invalidTime.statusCode, 400);
  assert.deepEqual(invalidTime.json(), { error: '时间戳不能小于 0', code: 'lyrics_timeline_invalid_edit' });

  const unexpected = makeResponse();
  await handleLyricsTimelineRequest(makeRequest({ body: VALID_EDIT }), unexpected, async () => {
    throw new Error('F:/secret/stack');
  });
  assert.equal(unexpected.statusCode, 500);
  assert.deepEqual(unexpected.json(), { error: '保存歌词时间轴失败' });
});

test('撤销：合法 body → 200；缺 songId → 400；服务错误 → 409', async () => {
  const ok = makeResponse();
  let received = '';
  await handleLyricsTimelineUndoRequest(
    makeRequest({ url: '/api/lyrics-timeline/undo', body: { songId: 'song-1' } }),
    ok,
    async (songId) => {
      received = songId;
      return { songId, indexQueued: true, metadata: null };
    }
  );
  assert.equal(ok.statusCode, 200);
  assert.equal(received, 'song-1');

  const missing = makeResponse();
  await handleLyricsTimelineUndoRequest(
    makeRequest({ url: '/api/lyrics-timeline/undo', body: {} }),
    missing,
    async () => {
      throw new Error('service must not be called');
    }
  );
  assert.equal(missing.statusCode, 400);

  const conflict = makeResponse();
  await handleLyricsTimelineUndoRequest(
    makeRequest({ url: '/api/lyrics-timeline/undo', body: { songId: 'song-1' } }),
    conflict,
    async () => {
      throw new LyricsTimelineServiceError('undo-unavailable', '没有可撤销的保存', 409);
    }
  );
  assert.equal(conflict.statusCode, 409);
});

test('非本端点 / 错误方法不接管', async () => {
  const otherPath = makeResponse();
  assert.equal(
    await handleLyricsTimelineRequest(makeRequest({ url: '/api/search' }), otherPath, async () => {
      throw new Error('must not call');
    }),
    false
  );
  assert.equal(otherPath.statusCode, null);

  const wrongMethod = makeResponse();
  assert.equal(
    await handleLyricsTimelineRequest(makeRequest({ method: 'GET' }), wrongMethod, async () => {
      throw new Error('must not call');
    }),
    false
  );
  assert.equal(wrongMethod.statusCode, null);

  const otherUndo = makeResponse();
  assert.equal(
    await handleLyricsTimelineUndoRequest(makeRequest({ url: '/api/lyrics-timeline' }), otherUndo, async () => {
      throw new Error('must not call');
    }),
    false
  );
  assert.equal(otherUndo.statusCode, null);
});
