/**
 * 远程缓存维护的离线用例（`remoteAudioCacheService.runMaintenance`，ADR-0042 决策 6）。
 *
 * 环境无关：夹具全部在 `fs.mkdtemp(os.tmpdir())` 下；**零网络**（只测维护/清理，
 * 下载路径由 E2E 冒烟覆盖）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runMaintenance } from '../src/main/services/remoteAudioCacheService.ts';

async function makeFixture() {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-remote-cache-'));
  const dbPath = path.join(dir, 'okashi.sqlite');
  const audioDir = path.join(dir, 'cache', 'remote-audio');
  const coverDir = path.join(dir, 'cache', 'covers');
  await mkdir(audioDir, { recursive: true });
  await mkdir(coverDir, { recursive: true });
  return { dir, dbPath, audioDir, coverDir };
}

async function writeEntry(audioDir, key, songId, bytes, mtimeMs) {
  const file = path.join(audioDir, `${key}.bin`);
  await writeFile(file, Buffer.alloc(bytes, 1));
  await writeFile(
    path.join(audioDir, `${key}.meta.json`),
    JSON.stringify({ key, songId, contentType: 'audio/mpeg', size: bytes, createdAt: Date.now() }),
    'utf8'
  );
  if (mtimeMs) {
    await utimes(file, new Date(mtimeMs), new Date(mtimeMs));
  }
  return file;
}

test('runMaintenance：清 .part、清失效条目（缺文件/坏 meta）、按远程曲目判孤儿', async () => {
  const { dbPath, audioDir } = await makeFixture();

  // 正常条目（song 存在）→ 保留；孤儿（song 不存在）→ 删除；缺文件 / 坏 meta → 删除。
  const keep = await writeEntry(audioDir, 'aaaaaaaaaaaaaaaa', 'remote:netease:1', 4);
  const orphan = await writeEntry(audioDir, 'bbbbbbbbbbbbbbbb', 'remote:netease:2', 4);
  await writeFile(path.join(audioDir, 'cccccccccccccccc.meta.json'), '{"key":"cccccccccccccccc"}', 'utf8'); // 缺 .bin
  await writeFile(path.join(audioDir, 'dddddddddddddddd.bin'), Buffer.alloc(4)); // 缺 meta
  await writeFile(path.join(audioDir, 'eeeeeeeeeeeeeeee.bin.part'), Buffer.alloc(4));

  await runMaintenance(dbPath, () => ['remote:netease:1']);

  assert.equal(existsSync(keep), true, '仍被引用的条目必须保留');
  assert.equal(existsSync(orphan), false, '曲目已不存在的孤儿应删除');
  assert.equal(existsSync(path.join(audioDir, 'cccccccccccccccc.meta.json')), false);
  assert.equal(existsSync(path.join(audioDir, 'dddddddddddddddd.bin')), false);
  assert.equal(existsSync(path.join(audioDir, 'eeeeeeeeeeeeeeee.bin.part')), false, '.part 残留应清理');

  await rm(path.dirname(dbPath), { recursive: true, force: true });
});

test('runMaintenance：loader 返回 null（无法判定）时跳过孤儿清理，只清结构残留', async () => {
  const { dbPath, audioDir } = await makeFixture();

  const entry = await writeEntry(audioDir, 'ffffffffffffffff', 'remote:netease:9', 4);
  await writeFile(path.join(audioDir, '0123456789abcdef.bin.part'), Buffer.alloc(4));

  await runMaintenance(dbPath, () => null);

  assert.equal(existsSync(entry), true, '无法判定时不得把条目当孤儿删掉');
  assert.equal(existsSync(path.join(audioDir, '0123456789abcdef.bin.part')), false);

  await rm(path.dirname(dbPath), { recursive: true, force: true });
});

test('runMaintenance：封面目录清 .part，超 90 天未用条目删除', async () => {
  const { dbPath, coverDir } = await makeFixture();

  const fresh = path.join(coverDir, 'aaaaaaaaaaaaaaaa.bin');
  await writeFile(fresh, Buffer.alloc(4));
  const stale = path.join(coverDir, 'bbbbbbbbbbbbbbbb.bin');
  await writeFile(stale, Buffer.alloc(4));
  const old = Date.now() - 100 * 24 * 60 * 60 * 1000;
  await utimes(stale, new Date(old), new Date(old));
  await writeFile(path.join(coverDir, 'cccccccccccccccc.bin.part'), Buffer.alloc(4));

  await runMaintenance(dbPath, () => []);

  assert.equal(existsSync(fresh), true);
  assert.equal(existsSync(stale), false, '超期封面应删除');
  assert.equal(existsSync(path.join(coverDir, 'cccccccccccccccc.bin.part')), false);

  await rm(path.dirname(dbPath), { recursive: true, force: true });
});
