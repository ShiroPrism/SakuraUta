/**
 * download.ts 的单测：sha256File 必须在真实文件上**收敛**（回归：旧实现
 * pipeline 末段是生成器而非 sink，chunk 无人消费 → 永远挂起），且结果与
 * crypto 一次性计算一致。fake 数据即可，不打真网络/真引擎。
 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { sha256File } from '../src/download.js';

test('sha256File 在真实文件上收敛且与整读哈希一致（含多 chunk 大文件）', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-tts-download-'));
  try {
    // 1MB+ 的重复模式，保证走多个 read chunk（默认 highWaterMark 64KB）。
    const content = Buffer.alloc(1024 * 1024 + 123);
    for (let i = 0; i < content.length; i += 1) {
      content[i] = i % 251;
    }
    const filePath = path.join(dir, 'sample.bin');
    await writeFile(filePath, content);

    const expected = createHash('sha256').update(content).digest('hex');
    const actual = await sha256File(filePath);
    assert.equal(actual, expected);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('sha256File 空文件返回空内容的 sha256', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-tts-download-'));
  try {
    const filePath = path.join(dir, 'empty.bin');
    await writeFile(filePath, Buffer.alloc(0));
    const expected = createHash('sha256').update(Buffer.alloc(0)).digest('hex');
    assert.equal(await sha256File(filePath), expected);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
