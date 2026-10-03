import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planImport } from '../src/planner.js';
import type { RemotePlaylist, RemoteTrack } from '../src/types.js';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'okashi-import-plan-'));
}

function track(overrides: Partial<RemoteTrack> = {}): RemoteTrack {
  return {
    platform: 'netease',
    id: '1',
    title: 'Song',
    artists: ['Artist'],
    playable: true,
    ...overrides
  };
}

function playlist(tracks: RemoteTrack[], name = 'MyList'): RemotePlaylist {
  return { platform: 'netease', id: 'p1', name, tracks };
}

test('相对路径计算：audio 与 lyrics 根不同也按相对路径配对', () => {
  const audioRoot = makeTempDir();
  const lyricsRoot = makeTempDir();
  try {
    const entries = planImport(playlist([track({ id: '1', title: 'T', artists: ['A'] })]), audioRoot, lyricsRoot);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].audioRelativeBase, '导入/网易云 - MyList/A - T');
    assert.equal(entries[0].lyricsRelative, '导入/网易云 - MyList/A - T.lrc');
    assert.ok(entries[0].audioTargetBase.startsWith(audioRoot));
    assert.ok(entries[0].lyricsTarget.startsWith(lyricsRoot));
  } finally {
    fs.rmSync(audioRoot, { recursive: true, force: true });
    fs.rmSync(lyricsRoot, { recursive: true, force: true });
  }
});

test('目标音频已存在 → skip（白名单扩展名任一命中）', () => {
  const root = makeTempDir();
  try {
    const list = playlist([track({ id: '1', title: 'Song', artists: ['A'] })]);
    const [entry] = planImport(list, root, root);
    fs.mkdirSync(path.dirname(`${entry.audioTargetBase}.flac`), { recursive: true });
    fs.writeFileSync(`${entry.audioTargetBase}.flac`, 'x');

    const [replanned] = planImport(list, root, root);
    assert.equal(replanned.action, 'skip');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('批内重名加序号 (2)/(3)', () => {
  const root = makeTempDir();
  try {
    const list = playlist([
      track({ id: '1', title: 'Same', artists: ['X'] }),
      track({ id: '2', title: 'Same', artists: ['X'] }),
      track({ id: '3', title: 'Same', artists: ['X'] })
    ]);
    const entries = planImport(list, root, root);
    assert.deepEqual(
      entries.map((entry) => entry.fileBase),
      ['X - Same', 'X - Same (2)', 'X - Same (3)']
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('同平台同 id 只处理一次', () => {
  const root = makeTempDir();
  try {
    const entries = planImport(playlist([track({ id: '1' }), track({ id: '1' })]), root, root);
    assert.equal(entries.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
