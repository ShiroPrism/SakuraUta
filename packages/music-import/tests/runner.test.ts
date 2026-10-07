import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveTrackSource, runImport } from '../src/import-runner.js';
import { ImportError } from '../src/types.js';
import { mockGdstudio, mockMeting, playlist, track } from './mock-meting.js';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'okashi-import-run-'));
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

// ── ADR-0043：gdstudio 独立取源腿与失败归类 ─────────────────────────────────

test('ADR-0043：playable=false 时走 gdstudio 通道（不进换源）', async () => {
  const meting = mockMeting({
    // 换源搜索被调用即视为失败 —— gdstudio 命中后不该再撞库。
    search: async () => {
      throw new Error('不应触达换源');
    }
  });
  const gdstudio = mockGdstudio(async () => ({ url: 'https://gst.example/full.flac' }));

  const resolved = await resolveTrackSource(track({ playable: false, unplayableReason: 'vip' }), meting, {
    meting,
    gdstudio
  });
  assert.equal(resolved.url, 'https://gst.example/full.flac');
  assert.equal(resolved.channel, 'gdstudio', '通道必须标记为 gdstudio（播放期据此沿用同一通道）');
  assert.equal(resolved.resolvedFrom, 'netease', '仍是网易云的曲目，只是换了取源通道');
});

test('ADR-0043：playable=true 时不碰 gdstudio（直链可用的免费曲不受影响）', async () => {
  let gdstudioCalls = 0;
  const meting = mockMeting({ url: async () => ({ url: 'https://cdn.example/free.mp3' }) });
  const gdstudio = mockGdstudio(async () => {
    gdstudioCalls += 1;
    return { url: 'https://gst.example/full.flac' };
  });

  const resolved = await resolveTrackSource(track(), meting, { meting, gdstudio });
  assert.equal(resolved.channel, 'platform');
  assert.equal(gdstudioCalls, 0, '免费曲直链可用，不该多打一次第三方接口');
});

test('ADR-0043：gdstudio 失败后仍降级到换源（通道故障不吞）', async () => {
  const meting = mockMeting({
    url: async (_id, platform) => (platform === 'kuwo' ? { url: 'https://cdn.example/k.mp3' } : { url: '' }),
    search: async () => [track({ platform: 'kuwo', id: 'k1', urlId: 'k1', lyricId: 'k1' })]
  });
  const gdstudio = mockGdstudio(async () => {
    throw new Error('上游随机故障（503）');
  });

  const resolved = await resolveTrackSource(track({ playable: false, unplayableReason: 'vip' }), meting, {
    meting,
    gdstudio
  });
  assert.equal(resolved.resolvedFrom, 'kuwo');
});

test('ADR-0043：全部通道失败时 error 带 no_match / no_url 归类', async () => {
  // 未标记不可播（playable=true）但直链空 + 换源无命中 → no_match（最深的失败）
  const noMatch = mockMeting({ url: async () => ({ url: '' }), search: async () => [] });
  await assert.rejects(
    () => resolveTrackSource(track(), noMatch),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.code, 'no_source');
      assert.equal(error.failure?.reason, 'no_match');
      return true;
    }
  );

  // 换源命中但直链空 → no_url
  const noUrl = mockMeting({
    url: async () => ({ url: '' }),
    search: async () => [track({ platform: 'kuwo', id: 'k1', urlId: 'k1', lyricId: 'k1' })]
  });
  await assert.rejects(
    () => resolveTrackSource(track(), noUrl),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.failure?.reason, 'no_url');
      return true;
    }
  );
});

test('ADR-0043：platform_marked 是根因，优先于换源失败（实机验证抓到的死计数缺陷）', async () => {
  // 平台标记不可播 + gdstudio 空 + 换源无命中：三类都记了，但 platform_marked 是根因。
  // 若把它排最后，它会被换源段的 no_match 覆盖 → 恒为 0 → 死计数。
  const meting = mockMeting({ url: async () => ({ url: '' }), search: async () => [] });

  await assert.rejects(
    () =>
      resolveTrackSource(track({ playable: false, unplayableReason: 'vip' }), meting, {
        meting,
        gdstudio: mockGdstudio(async () => ({ url: '' }))
      }),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.failure?.reason, 'platform_marked', '平台标记不可取源是根因，不该被换源的 no_match 覆盖');
      return true;
    }
  );
});

test('2026-10-07：gdstudio 重试耗尽仍空时，尝试摘要须写明「重试过」（区别于首次即空）', async () => {
  // 「该通道真的没这曲」是重要结论，不该与「这次没出 url」混成一句「直链为空」。
  const meting = mockMeting({ url: async () => ({ url: '' }), search: async () => [] });

  const withRetries = await resolveTrackSource(track({ playable: false, unplayableReason: 'vip' }), meting, {
    meting,
    gdstudio: mockGdstudio(async () => ({ url: '', emptyRetries: 3 }))
  }).then(
    () => null,
    (error: unknown) => error as ImportError
  );

  assert.ok(withRetries instanceof ImportError);
  assert.match(withRetries.failure!.detail, /尝试 3 次均无直链/, '摘要须显式说明尝试过几次');
  assert.doesNotMatch(withRetries.failure!.detail, /GD音乐台：直链为空/, '不该再落回笼统的「直链为空」');
});
