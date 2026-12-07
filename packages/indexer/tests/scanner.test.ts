import { test } from 'node:test';
import assert from 'node:assert/strict';
import fsPromises from 'node:fs/promises';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildScopedAudioSongId } from '@okashi/core';
import { DriveCircuit, hashLibraryRoot, scanLibrary, walkAndPair } from '../src/scanner.js';

const LRC_ONE_LINE = '[00:01.00]テスト行\n';

async function makeTree(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'okashi-scanner-test-'));
}

async function writeSong(dir: string, name: string): Promise<void> {
  await writeFile(path.join(dir, `${name}.mp3`), Buffer.from('dummy-audio-bytes'));
  await writeFile(path.join(dir, `${name}.lrc`), LRC_ONE_LINE, 'utf8');
}

test('walkAndPair 只返回音频+LRC 配对，忽略孤儿 lrc', async () => {
  const root = await makeTree();
  try {
    await writeSong(root, 'song1');
    await writeFile(path.join(root, 'orphan.lrc'), LRC_ONE_LINE, 'utf8');
    await writeFile(path.join(root, 'notes.txt'), 'x', 'utf8');

    const songs = await walkAndPair([root], [root]);
    assert.equal(songs.length, 1);
    assert.equal(songs[0].songId, buildScopedAudioSongId(hashLibraryRoot(root), 'song1'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('audioDir 与 lyricsDir 为同一目录树时只遍历一次（ADR-0016）', async (t) => {
  const root = await makeTree();
  try {
    await mkdir(path.join(root, 'sub'));
    await writeSong(root, 'a');
    await writeSong(path.join(root, 'sub'), 'b');

    const originalReaddir = fsPromises.readdir.bind(fsPromises);
    const readdirMock = t.mock.method(fsPromises, 'readdir', (...args: Parameters<typeof fsPromises.readdir>) =>
      originalReaddir(...args)
    );

    const songs = await walkAndPair([root], [root]);
    assert.equal(songs.length, 2);

    const callsByDir = new Map<string, number>();
    for (const call of readdirMock.mock.calls) {
      const dir = String(call.arguments[0]);
      callsByDir.set(dir, (callsByDir.get(dir) ?? 0) + 1);
    }
    assert.equal(callsByDir.size, 2, '应遍历 root 与 root/sub 两个目录');
    for (const [dir, count] of callsByDir) {
      assert.equal(count, 1, `目录 ${dir} 应只 readdir 一次`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('跨 lyricsDirs 同名文件各自独立入库并借用本地音频（ADR-0086）', async () => {
  const root = await makeTree();
  try {
    const audioDir = path.join(root, 'audio');
    const lyrics1 = path.join(root, 'lyrics1');
    const lyrics2 = path.join(root, 'lyrics2');
    for (const dir of [audioDir, lyrics1, lyrics2]) {
      await mkdir(path.join(dir, 'jp'), { recursive: true });
    }
    const audioPath = path.join(audioDir, 'jp', 'song.mp3');
    await writeFile(audioPath, Buffer.from('x'));
    await writeFile(path.join(lyrics1, 'jp', 'song.lrc'), LRC_ONE_LINE, 'utf8');
    await writeFile(path.join(lyrics2, 'jp', 'song.lrc'), LRC_ONE_LINE, 'utf8');

    const songs = await walkAndPair([audioDir], [lyrics1, lyrics2]);
    assert.equal(songs.length, 2);
    assert.deepEqual(
      songs.map((song) => song.songId).sort(),
      [
        buildScopedAudioSongId(hashLibraryRoot(lyrics1), 'jp/song'),
        buildScopedAudioSongId(hashLibraryRoot(lyrics2), 'jp/song')
      ].sort()
    );
    assert.ok(songs.every((song) => song.mediaPath === audioPath));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('根目录不存在：进入 unavailableDirs 且不抛错（ADR-0016）', async () => {
  const missing = path.join(await makeTree(), 'missing');
  await rm(path.dirname(missing), { recursive: true, force: true });

  const outcome = await scanLibrary({ audioDirs: [missing], lyricsDirs: [missing] });
  assert.equal(outcome.songs.length, 0);
  assert.deepEqual(outcome.unavailableDirs, [path.resolve(missing)]);
});

test('子目录 readdir 失败：根进入 unavailableDirs，其余歌曲正常返回（ADR-0016）', async (t) => {
  const root = await makeTree();
  try {
    await mkdir(path.join(root, 'ok'));
    await mkdir(path.join(root, 'broken'));
    await writeSong(path.join(root, 'ok'), 'a');
    await writeSong(path.join(root, 'broken'), 'b');

    const originalReaddir = fsPromises.readdir.bind(fsPromises);
    t.mock.method(fsPromises, 'readdir', async (...args: Parameters<typeof fsPromises.readdir>) => {
      const dir = String(args[0]);
      if (path.basename(dir) === 'broken') {
        throw new Error('EACCES: permission denied');
      }
      return originalReaddir(...args);
    });

    const outcome = await scanLibrary({ audioDirs: [root], lyricsDirs: [root] });
    assert.equal(outcome.songs.length, 1, '可见子目录的歌曲应正常产出');
    assert.equal(outcome.songs[0].songId, buildScopedAudioSongId(hashLibraryRoot(root), 'ok/a'));
    assert.deepEqual(outcome.unavailableDirs, [path.resolve(root)], '根应被标记为不可用');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('stat 失败：所属根进入 unavailableDirs，该歌曲本轮跳过（ADR-0016）', async (t) => {
  const root = await makeTree();
  try {
    await writeSong(root, 'a');
    await writeSong(root, 'b');

    const originalStat = fsPromises.stat.bind(fsPromises);
    t.mock.method(fsPromises, 'stat', async (...args: Parameters<typeof fsPromises.stat>) => {
      const target = String(args[0]);
      if (target.includes('b.')) {
        throw new Error('EIO: i/o error');
      }
      return originalStat(...args);
    });

    const outcome = await scanLibrary({ audioDirs: [root], lyricsDirs: [root] });
    assert.equal(outcome.songs.length, 1, 'stat 失败的歌曲应被跳过');
    assert.equal(outcome.songs[0].songId, buildScopedAudioSongId(hashLibraryRoot(root), 'a'));
    assert.deepEqual(outcome.unavailableDirs, [path.resolve(root)], 'stat 失败应把所属根标记为不可用');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('stat 池并发不超过 statConcurrency（ADR-0016 backpressure）', async (t) => {
  const root = await makeTree();
  try {
    for (let i = 0; i < 12; i += 1) {
      await writeSong(root, `song${i}`);
    }

    const originalStat = fsPromises.stat.bind(fsPromises);
    let inFlight = 0;
    let peak = 0;
    t.mock.method(fsPromises, 'stat', async (...args: Parameters<typeof fsPromises.stat>) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      try {
        return await originalStat(...args);
      } finally {
        inFlight -= 1;
      }
    });

    const outcome = await scanLibrary({ audioDirs: [root], lyricsDirs: [root], statConcurrency: 3 });
    assert.equal(outcome.songs.length, 12);
    assert.ok(peak <= 3, `峰值并发 ${peak} 应不超过 3`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('默认并发为串行：stat 峰值并发 ≤ 1（ADR-0016 对齐 SPlayer）', async (t) => {
  const root = await makeTree();
  try {
    for (let i = 0; i < 8; i += 1) {
      await writeSong(root, `song${i}`);
    }

    const originalStat = fsPromises.stat.bind(fsPromises);
    let inFlight = 0;
    let peak = 0;
    t.mock.method(fsPromises, 'stat', async (...args: Parameters<typeof fsPromises.stat>) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      try {
        return await originalStat(...args);
      } finally {
        inFlight -= 1;
      }
    });

    // 不传 statConcurrency → 默认 1（串行）
    const outcome = await scanLibrary({ audioDirs: [root], lyricsDirs: [root] });
    assert.equal(outcome.songs.length, 8);
    assert.ok(peak <= 1, `默认峰值并发 ${peak} 应不超过 1`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('DriveCircuit：连续失败达到阈值跳闸，成功复位计数，驱动器隔离（ADR-0016）', () => {
  const circuit = new DriveCircuit(3);
  circuit.recordFailure('F:\\music\\a');
  circuit.recordFailure('F:\\music\\b');
  assert.ok(!circuit.isTripped('F:\\music\\c'), '2 次连续失败不应跳闸');
  circuit.recordFailure('F:\\music\\c');
  assert.ok(circuit.isTripped('F:\\other\\d'), '同驱动器任意路径都应跳闸');
  assert.ok(!circuit.isTripped('D:\\Music\\x'), '其他驱动器不受影响');

  const resetting = new DriveCircuit(3);
  resetting.recordFailure('F:\\music\\a');
  resetting.recordFailure('F:\\music\\b');
  resetting.recordSuccess('F:\\music\\c');
  resetting.recordFailure('F:\\music\\d');
  assert.ok(!resetting.isTripped('F:\\music\\e'), '成功应复位连续失败计数');
});

test('驱动器熔断：连续 stat 失败后剩余请求快速失败，不再轰击死盘（ADR-0016）', async (t) => {
  const root = await makeTree();
  try {
    await writeSong(root, 'a');
    await writeSong(root, 'b');
    await writeSong(root, 'c');

    const originalStat = fsPromises.stat.bind(fsPromises);
    const statMock = t.mock.method(fsPromises, 'stat', async (...args: Parameters<typeof fsPromises.stat>) => {
      const target = String(args[0]);
      if (target.includes('b.') || target.includes('c.')) {
        throw new Error('EIO: i/o error');
      }
      return originalStat(...args);
    });

    // 默认串行 → 任务顺序确定：a.lrc ✓, a.mp3 ✓, b.lrc ✗(1), b.mp3 ✗(2),
    // c.lrc ✗(3) → 熔断跳闸；c.mp3 快速失败（不发起 stat）。
    const outcome = await scanLibrary({ audioDirs: [root], lyricsDirs: [root] });

    assert.equal(statMock.mock.callCount(), 5, '跳闸后不应再对死盘发起 stat');
    assert.equal(outcome.songs.length, 1, '只有 a 成功产出');
    assert.equal(outcome.songs[0].songId, buildScopedAudioSongId(hashLibraryRoot(root), 'a'));
    assert.deepEqual(outcome.unavailableDirs, [path.resolve(root)]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('空扫描根合法且不回退扫描 cwd（ADR-0085）', async () => {
  const outcome = await scanLibrary({ audioDirs: [], lyricsDirs: [] });
  assert.equal(outcome.songs.length, 0);
  assert.deepEqual(outcome.unavailableDirs, []);
});

test('同根本地音频优先于跨根借用，跨根借用优先于外链（ADR-0086）', async () => {
  const root = await makeTree();
  const rootA = path.join(root, 'rootA');
  const rootB = path.join(root, 'rootB');
  try {
    await mkdir(rootA, { recursive: true });
    await mkdir(rootB, { recursive: true });
    await writeFile(path.join(rootA, 'Shared.mp3'), Buffer.from('a'));
    await writeFile(path.join(rootA, 'Shared.lrc'), LRC_ONE_LINE, 'utf8');
    await writeFile(path.join(rootB, 'Shared.mp3'), Buffer.from('b'));
    await writeFile(path.join(rootB, 'Shared.lrc'), LRC_ONE_LINE, 'utf8');

    const songs = await walkAndPair([rootA, rootB], [rootA, rootB]);
    assert.equal(songs.length, 2);
    const byId = new Map(songs.map((song) => [song.songId, song]));
    assert.equal(
      byId.get(buildScopedAudioSongId(hashLibraryRoot(rootA), 'Shared'))?.mediaPath,
      path.join(rootA, 'Shared.mp3')
    );
    assert.equal(
      byId.get(buildScopedAudioSongId(hashLibraryRoot(rootB), 'Shared'))?.mediaPath,
      path.join(rootB, 'Shared.mp3')
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('音频字幕配对：.vtt / .srt / .ass、语言后缀、双后缀 (.wav.ja.vtt) 与优先级 .suta > .lrc > .ass > .srt > .vtt', async () => {
  const root = await makeTree();
  try {
    await writeFile(path.join(root, 'Track01.wav'), Buffer.from('wav'));
    await writeFile(path.join(root, 'Track01.wav.vtt'), 'WEBVTT\n\n00:01.000 --> 00:02.000\nfallback\n', 'utf8');
    await writeFile(path.join(root, 'Track01.wav.ja.vtt'), 'WEBVTT\n\n00:01.000 --> 00:02.000\n日本語\n', 'utf8');

    await writeFile(path.join(root, 'Track02.mp3'), Buffer.from('mp3'));
    await writeFile(path.join(root, 'Track02.vtt'), 'WEBVTT\n\n00:01.000 --> 00:02.000\nvtt\n', 'utf8');
    await writeFile(path.join(root, 'Track02.srt'), '1\n00:00:01,000 --> 00:00:02,000\nsrt\n', 'utf8');

    await writeFile(path.join(root, 'Track03.flac'), Buffer.from('flac'));
    await writeFile(path.join(root, 'Track03.vtt'), 'WEBVTT\n\n00:01.000 --> 00:02.000\nvtt\n', 'utf8');
    await writeFile(path.join(root, 'Track03.lrc'), LRC_ONE_LINE, 'utf8');

    await writeFile(path.join(root, 'Orphan.vtt'), 'WEBVTT\n\n00:01.000 --> 00:02.000\norphan\n', 'utf8');

    const songs = await walkAndPair([root], [root]);
    const h = hashLibraryRoot(root);
    assert.equal(songs.length, 3);
    const byId = new Map(songs.map((song) => [song.songId, song]));

    assert.equal(byId.get(buildScopedAudioSongId(h, 'Track01'))?.textPath, path.join(root, 'Track01.wav.ja.vtt'));
    assert.equal(byId.get(buildScopedAudioSongId(h, 'Track02'))?.textPath, path.join(root, 'Track02.srt'));
    assert.equal(byId.get(buildScopedAudioSongId(h, 'Track03'))?.textPath, path.join(root, 'Track03.lrc'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
