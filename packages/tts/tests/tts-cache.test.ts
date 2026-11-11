/**
 * TtsCache 单测：临时目录，不碰仓库 data/tts-cache。
 *
 * 覆盖：set/get 回读、键敏感性（engineKey/voiceId/speed/text 任一变化 → miss）、
 * 未命中返回 null、clear 删除音频与半成品且不误删其他文件、
 * `voicevoxCacheKey` 的 engine 维度口径（`voicevox:<引擎版本>`，两端共用）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { TtsCache, edgeCacheKey, voicevoxCacheKey } from '../src/index.js';

function makeTempDir(): { dir: string; dispose: () => void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-tts-cache-'));
  return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

const BASE_KEY = {
  engineKey: 'voicevox:0.25.2',
  voiceId: '3',
  speed: 1.0,
  text: '食べる',
  extension: 'wav' as const
};

test('set 后 get 回读同一份字节；文件名是 64 位 hex + .wav', async () => {
  const tmp = makeTempDir();
  try {
    const cache = new TtsCache({ dir: tmp.dir });
    const wav = Buffer.from('RIFF-word');
    const dest = await cache.set(BASE_KEY, wav);
    assert.match(path.basename(dest), /^[0-9a-f]{64}\.wav$/);
    assert.deepEqual(await cache.get(BASE_KEY), wav);
  } finally {
    tmp.dispose();
  }
});

test('未命中返回 null（不抛错）', async () => {
  const tmp = makeTempDir();
  try {
    const cache = new TtsCache({ dir: tmp.dir });
    assert.equal(await cache.get(BASE_KEY), null);
  } finally {
    tmp.dispose();
  }
});

test('键敏感性：engineKey/voiceId/speed/text 任一变化 → miss', async () => {
  const tmp = makeTempDir();
  try {
    const cache = new TtsCache({ dir: tmp.dir });
    await cache.set(BASE_KEY, Buffer.from('RIFF-word'));

    const variants = [
      { ...BASE_KEY, engineKey: 'voicevox:0.24.0' },
      { ...BASE_KEY, voiceId: '8' },
      { ...BASE_KEY, speed: 1.5 },
      { ...BASE_KEY, text: 'たべる' }
    ];
    for (const variant of variants) {
      assert.equal(await cache.get(variant), null, `键变化后不应命中：${JSON.stringify(variant)}`);
      assert.notEqual(cache.fileName(variant), cache.fileName(BASE_KEY));
    }
  } finally {
    tmp.dispose();
  }
});

test('speed 的数字语义：1 与 1.0 同键，1.5 不同键', async () => {
  const tmp = makeTempDir();
  try {
    const cache = new TtsCache({ dir: tmp.dir });
    assert.equal(cache.fileName({ ...BASE_KEY, speed: 1 }), cache.fileName({ ...BASE_KEY, speed: 1.0 }));
    assert.notEqual(cache.fileName({ ...BASE_KEY, speed: 1.5 }), cache.fileName(BASE_KEY));
  } finally {
    tmp.dispose();
  }
});

test('clear 删除全部音频与 .part 半成品，不误删其他文件，返回数量', async () => {
  const tmp = makeTempDir();
  try {
    const cache = new TtsCache({ dir: tmp.dir });
    await cache.set(BASE_KEY, Buffer.from('a'));
    await cache.set({ ...BASE_KEY, text: 'かわいい' }, Buffer.from('b'));
    writeFileSync(path.join(tmp.dir, 'orphan.wav.part'), 'half');
    writeFileSync(path.join(tmp.dir, 'orphan.mp3.part'), 'half');
    writeFileSync(path.join(tmp.dir, 'orphan.mp3'), 'mp3');
    writeFileSync(path.join(tmp.dir, 'keep.txt'), 'not audio');
    assert.equal(readdirSync(tmp.dir).length, 6);

    const removed = await cache.clear();
    assert.equal(removed, 5);
    assert.deepEqual(readdirSync(tmp.dir), ['keep.txt']);
    assert.equal(await cache.get(BASE_KEY), null);
  } finally {
    tmp.dispose();
  }
});

test('clear 对不存在的目录返回 0', async () => {
  const tmp = makeTempDir();
  try {
    const cache = new TtsCache({ dir: path.join(tmp.dir, 'missing') });
    assert.equal(await cache.clear(), 0);
    assert.equal(existsSync(path.join(tmp.dir, 'missing')), false, 'clear 不应顺手建目录');
  } finally {
    tmp.dispose();
  }
});

// ---------------------------------------------------------------------------
// voicevoxCacheKey —— CLI 与桌面端共用的唯一构键口径。
// ---------------------------------------------------------------------------

test('voicevoxCacheKey：engine 维度 = voicevox:<引擎版本>，其余维度原样透传', () => {
  assert.deepEqual(voicevoxCacheKey({ engineVersion: '0.25.2', voiceId: '3', speed: 1.0, text: '食べる' }), {
    engineKey: 'voicevox:0.25.2',
    voiceId: '3',
    speed: 1.0,
    text: '食べる',
    extension: 'wav'
  });
});

test('voicevoxCacheKey：两端同一输入形状 → 同一文件名；引擎版本或风格 id 变化 → 失键', () => {
  const cache = new TtsCache({ dir: 'unused' });
  const cliKey = voicevoxCacheKey({ engineVersion: '0.25.2', voiceId: '3', speed: 1.0, text: '食べる' });
  const desktopKey = voicevoxCacheKey({ engineVersion: '0.25.2', voiceId: '3', speed: 1.0, text: '食べる' });
  assert.equal(cache.fileName(cliKey), cache.fileName(desktopKey), '两端共用缓存文件');
  assert.equal(cache.fileName(cliKey), cache.fileName(BASE_KEY), '与手写规范键同文件名');

  const upgraded = voicevoxCacheKey({ engineVersion: '0.26.0', voiceId: '3', speed: 1.0, text: '食べる' });
  assert.notEqual(cache.fileName(upgraded), cache.fileName(cliKey));

  const otherStyle = voicevoxCacheKey({ engineVersion: '0.25.2', voiceId: '0', speed: 1.0, text: '食べる' });
  assert.notEqual(cache.fileName(otherStyle), cache.fileName(cliKey));

  const bare = { ...cliKey, engineKey: '0.25.2' };
  assert.notEqual(cache.fileName(bare), cache.fileName(cliKey));
});

test('edgeCacheKey：edge:v1 + ShortName + speed + text，扩展名 .mp3', () => {
  const key = edgeCacheKey({ voiceId: 'ja-JP-NanamiNeural', speed: 1.0, text: '食べる' });
  assert.deepEqual(key, {
    engineKey: 'edge:v1',
    voiceId: 'ja-JP-NanamiNeural',
    speed: 1.0,
    text: '食べる',
    extension: 'mp3'
  });
  const cache = new TtsCache({ dir: 'unused' });
  assert.match(cache.fileName(key), /\.mp3$/);
  assert.notEqual(cache.fileName(key), cache.fileName({ ...key, voiceId: 'ja-JP-KeitaNeural' }));
});
