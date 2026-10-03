import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveTrackSource, runImport } from '../src/import-runner.js';
import type { MetingClient } from '../src/providers/meting.js';
import { ImportError } from '../src/types.js';
import type { RemotePlaylist, RemoteTrack } from '../src/types.js';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'okashi-import-run-'));
}

function track(overrides: Partial<RemoteTrack> = {}): RemoteTrack {
  return {
    platform: 'netease',
    id: '1',
    urlId: 'u1',
    lyricId: 'l1',
    title: 'Song',
    artists: ['Artist'],
    playable: true,
    ...overrides
  };
}

function playlist(tracks: RemoteTrack[], name = 'MyList'): RemotePlaylist {
  return { platform: 'netease', id: 'p1', name, tracks };
}

interface MetingHandlers {
  playlist?: MetingClient['playlist'];
  url?: MetingClient['url'];
  lyric?: MetingClient['lyric'];
  search?: MetingClient['search'];
}

function mockMeting(handlers: MetingHandlers = {}): MetingClient {
  return {
    playlist: handlers.playlist ?? (async () => ({ platform: 'netease', id: 'p1', name: 'MyList', tracks: [] })),
    url: handlers.url ?? (async () => ({ url: '' })),
    lyric: handlers.lyric ?? (async () => ({ lyric: '', tlyric: '' })),
    search: handlers.search ?? (async () => [])
  };
}

function bytesFetch(bytes: number[]): typeof fetch {
  return (async () => ({
    ok: true,
    status: 200,
    body: null,
    arrayBuffer: async () => new Uint8Array(bytes).buffer
  })) as unknown as typeof fetch;
}

function hangingFetch(): typeof fetch {
  return (async (_url: string, init: { signal?: AbortSignal }) => {
    const signal = init.signal as AbortSignal;
    const body = {
      [Symbol.asyncIterator]() {
        let first = true;
        return {
          next: () => {
            if (first) {
              first = false;
              return Promise.resolve({ value: new Uint8Array([1, 2, 3]), done: false });
            }
            return new Promise((_resolve, reject) => {
              const onAbort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
              if (signal.aborted) onAbort();
              else signal.addEventListener('abort', onAbort);
            });
          }
        };
      }
    };
    return { ok: true, status: 200, body };
  }) as unknown as typeof fetch;
}

test('主平台成功：音频 + 合并译文歌词落盘', async () => {
  const root = makeTempDir();
  try {
    const meting = mockMeting({
      url: async () => ({ url: 'https://cdn.example/u1.mp3' }),
      lyric: async () => ({ lyric: '[00:01.00]歌', tlyric: '[00:01.00]译文' })
    });
    let events = 0;

    const progress = await runImport(
      {
        meting,
        lrclib: { findLyrics: async () => null },
        audioRoot: root,
        lyricsRoot: root,
        fetch: bytesFetch([1, 2, 3, 4]),
        now: () => 1000
      },
      playlist([track()]),
      { onProgress: () => (events += 1) }
    );

    assert.equal(progress.state, 'done');
    assert.equal(progress.total, 1);
    assert.equal(progress.succeeded, 1);
    assert.equal(progress.completed, 1);
    assert.equal(progress.results[0].outcome, 'imported');
    assert.ok(progress.results[0].targetPath?.endsWith('.mp3'));
    assert.ok(fs.existsSync(progress.results[0].targetPath as string));

    const lrcPath = path.join(root, '导入', '网易云 - MyList', 'Artist - Song.lrc');
    assert.ok(fs.existsSync(lrcPath));
    const lrcText = fs.readFileSync(lrcPath, 'utf8');
    assert.ok(lrcText.includes('[00:01.00]译文'));
    assert.ok(events > 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('置灰换源命中：记录 resolvedFrom=kuwo', async () => {
  const root = makeTempDir();
  try {
    const searched: string[] = [];
    const meting = mockMeting({
      url: async (_id, platform) => (platform === 'kuwo' ? { url: 'https://cdn.example/k.mp3' } : { url: '' }),
      search: async (_keyword, platform) => {
        searched.push(platform);
        return platform === 'kuwo' ? [track({ platform: 'kuwo', id: 'k1', urlId: 'k1', lyricId: 'k1' })] : [];
      },
      lyric: async () => ({ lyric: '[00:01.00]k', tlyric: '' })
    });

    const progress = await runImport(
      { meting, audioRoot: root, lyricsRoot: root, fetch: bytesFetch([9]), now: () => 1 },
      playlist([track({ playable: false, unplayableReason: 'vip' })])
    );

    assert.equal(progress.results[0].outcome, 'imported');
    assert.equal(progress.results[0].resolvedFrom, 'kuwo');
    assert.deepEqual(searched, ['kuwo']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('全失败：换源未命中 → failed 且无落盘', async () => {
  const root = makeTempDir();
  try {
    const meting = mockMeting({ url: async () => ({ url: '' }), search: async () => [] });
    const progress = await runImport(
      { meting, audioRoot: root, lyricsRoot: root, fetch: bytesFetch([1]), now: () => 1 },
      playlist([track({ playable: false })])
    );

    assert.equal(progress.results[0].outcome, 'failed');
    assert.ok(progress.results[0].reason?.includes('无法获取可下载音源'));
    assert.deepEqual(fs.readdirSync(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('无歌词不落盘：全歌词链失败 → failed，无音频/.part/.lrc', async () => {
  const root = makeTempDir();
  try {
    const meting = mockMeting({
      url: async () => ({ url: 'https://cdn.example/a.mp3' }),
      lyric: async () => {
        throw new ImportError('network', 'lyric down');
      }
    });
    const progress = await runImport(
      {
        meting,
        lrclib: { findLyrics: async () => null },
        audioRoot: root,
        lyricsRoot: root,
        fetch: bytesFetch([1]),
        now: () => 1
      },
      playlist([track()])
    );

    assert.equal(progress.results[0].outcome, 'failed');
    assert.ok(progress.results[0].reason?.includes('未找到可用歌词'));

    const dir = path.join(root, '导入', '网易云 - MyList');
    if (fs.existsSync(dir)) {
      const files = fs.readdirSync(dir);
      assert.equal(files.filter((name) => name.endsWith('.part')).length, 0);
      assert.equal(files.filter((name) => name.endsWith('.lrc')).length, 0);
      assert.equal(files.filter((name) => name.endsWith('.mp3')).length, 0);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('取消：中止在飞下载、清理 .part、状态 cancelled', async () => {
  const root = makeTempDir();
  try {
    const meting = mockMeting({
      url: async () => ({ url: 'https://cdn.example/a.mp3' }),
      lyric: async () => ({ lyric: '[00:00.00]x', tlyric: '' })
    });
    const controller = new AbortController();

    const runPromise = runImport(
      { meting, audioRoot: root, lyricsRoot: root, fetch: hangingFetch(), now: () => 1 },
      playlist([track()]),
      { signal: controller.signal }
    );
    setTimeout(() => controller.abort(), 30);

    const progress = await runPromise;
    assert.equal(progress.state, 'cancelled');
    assert.equal(progress.completed, 0);

    const dir = path.join(root, '导入', '网易云 - MyList');
    if (fs.existsSync(dir)) {
      assert.equal(fs.readdirSync(dir).filter((name) => name.endsWith('.part')).length, 0);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('resolveTrackSource：主平台直链为空时换源', async () => {
  const meting = mockMeting({
    url: async (_id, platform) => (platform === 'kuwo' ? { url: 'https://cdn.example/k.mp3' } : { url: '' }),
    search: async () => [track({ platform: 'kuwo', id: 'k1', urlId: 'k1', lyricId: 'k1' })]
  });

  const resolved = await resolveTrackSource(track(), meting);
  assert.equal(resolved.url, 'https://cdn.example/k.mp3');
  assert.equal(resolved.resolvedFrom, 'kuwo');
  assert.equal(resolved.lyricId, 'k1');
});
