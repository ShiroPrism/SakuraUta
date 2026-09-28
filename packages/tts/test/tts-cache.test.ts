/**
 * TtsCache 单测：临时目录，不碰仓库 data/tts-cache。
 *
 * 覆盖：set/get 回读、键敏感性（engineKey/speakerId/speed/text 任一变化 → miss）、
 * 未命中返回 null、clear 删除 .wav 且不误删其他文件、
 * `voicevoxCacheKey` 的 engine 维度口径（`voicevox:<引擎版本>`，两端共用）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { TtsCache, voicevoxCacheKey } from '../src/index.js';

function makeTempDir(): { dir: string; dispose: () => void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-tts-cache-'));
  return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

const BASE_KEY = { engineKey: 'voicevox:0.25.2', speakerId: 3, speed: 1.0, text: '食べる' };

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

test('键敏感性：engineKey/speakerId/speed/text 任一变化 → miss', async () => {
  const tmp = makeTempDir();
  try {
    const cache = new TtsCache({ dir: tmp.dir });
    await cache.set(BASE_KEY, Buffer.from('RIFF-word'));

    const variants = [
      { ...BASE_KEY, engineKey: 'voicevox:0.24.0' },
      { ...BASE_KEY, speakerId: 8 },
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

test('clear 删除全部 .wav（含 .part 半成品），不误删其他文件，返回数量', async () => {
  const tmp = makeTempDir();
  try {
    const cache = new TtsCache({ dir: tmp.dir });
    await cache.set(BASE_KEY, Buffer.from('a'));
    await cache.set({ ...BASE_KEY, text: 'かわいい' }, Buffer.from('b'));
    writeFileSync(path.join(tmp.dir, 'orphan.wav.part'), 'half');
    writeFileSync(path.join(tmp.dir, 'keep.txt'), 'not audio');
    assert.equal(readdirSync(tmp.dir).length, 4);

    const removed = await cache.clear();
    assert.equal(removed, 3);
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
// voicevoxCacheKey —— CLI 与桌面端共用的唯一构键口径（ADR-0037 决策 6）。
// 两端各自手拼键曾导致口径分叉（desktop 用角色 UUID、CLI 用 `voicevox:<版本>`，
// 同一段文本落两份互不命中的缓存），这里把口径钉死。
// ---------------------------------------------------------------------------

test('voicevoxCacheKey：engine 维度 = voicevox:<引擎版本>，其余维度原样透传', () => {
  assert.deepEqual(voicevoxCacheKey({ engineVersion: '0.25.2', speakerId: 3, speed: 1.0, text: '食べる' }), {
    engineKey: 'voicevox:0.25.2',
    speakerId: 3,
    speed: 1.0,
    text: '食べる'
  });
});

test('voicevoxCacheKey：两端同一输入形状 → 同一文件名；引擎版本或角色 UUID 之外的维度变化 → 失键', () => {
  const cache = new TtsCache({ dir: 'unused' });
  // CLI（handleTts）与桌面端（ttsService.speak）的输入形状：版本 + styleId + 语速 + 文本。
  const cliKey = voicevoxCacheKey({ engineVersion: '0.25.2', speakerId: 3, speed: 1.0, text: '食べる' });
  const desktopKey = voicevoxCacheKey({ engineVersion: '0.25.2', speakerId: 3, speed: 1.0, text: '食べる' });
  assert.equal(cache.fileName(cliKey), cache.fileName(desktopKey), '两端共用缓存文件');
  assert.equal(cache.fileName(cliKey), cache.fileName(BASE_KEY), '与手写规范键（voicevox:<版本> 前缀）同文件名');

  // 引擎版本变化必须失键（引擎升级 → 合成结果变化 → 旧缓存不得命中）。
  const upgraded = voicevoxCacheKey({ engineVersion: '0.26.0', speakerId: 3, speed: 1.0, text: '食べる' });
  assert.notEqual(cache.fileName(upgraded), cache.fileName(cliKey));

  // 裸版本号（无 `voicevox:` 前缀）是另一种口径，不得与规范键同文件名 —— 钉死前缀。
  const bare = { ...cliKey, engineKey: '0.25.2' };
  assert.notEqual(cache.fileName(bare), cache.fileName(cliKey));
});
