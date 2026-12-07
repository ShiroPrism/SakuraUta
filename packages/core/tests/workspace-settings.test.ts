/**
 * 曲库路径解析（ADR-0038 决策 6 / 审计 A-04）单元测试。
 *
 * 这些用例守护的是**优先级本身**：改它等于改「桌面端与 CLI 读哪个库」，
 * 一旦漂移就会出现「CLI 裸跑 rebuild 清空索引」那类静默事故。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findWorkspaceRootSync, resolveWorkspacePaths, resolveWorkspaceRootSync } from '../src/workspace-settings.js';

const ROOT = process.platform === 'win32' ? 'C:\\repo' : '/repo';
const abs = (...parts: string[]) => path.resolve(ROOT, ...parts);

test('默认值：无 settings、无 env、无 runtime', () => {
  const resolved = resolveWorkspacePaths({ root: ROOT });
  assert.deepEqual(resolved.audioDirs, []);
  assert.deepEqual(resolved.lyricsDirs, []);
  assert.deepEqual(resolved.videoDirs, []);
  assert.deepEqual(resolved.subtitleDirs, []);
  assert.equal(resolved.dbPath, abs('data/okashi.sqlite'));
  assert.equal(resolved.dictionaryDbPath, abs('data/dictionaries.sqlite'));
});

test('settings.json 优先于 env（CLI 裸跑不再按默认值解析曲库）', () => {
  const resolved = resolveWorkspacePaths({
    root: ROOT,
    settings: {
      audioDirs: ['F:\\Music'],
      lyricsDirs: ['F:\\Music'],
      videoDirs: ['F:\\Videos'],
      subtitleDirs: ['F:\\Subtitles']
    },
    env: { OKASHI_AUDIO_DIR: 'D:\\other' }
  });
  assert.deepEqual(resolved.audioDirs, ['F:\\Music']);
  assert.deepEqual(resolved.lyricsDirs, ['F:\\Music']);
  assert.deepEqual(resolved.videoDirs, ['F:\\Videos']);
  assert.deepEqual(resolved.subtitleDirs, ['F:\\Subtitles']);
});

test('runtime 覆盖优先于 settings', () => {
  const resolved = resolveWorkspacePaths({
    root: ROOT,
    settings: { audioDirs: ['F:\\Music'] },
    runtime: { audioDirs: ['G:\\New'] }
  });
  assert.deepEqual(resolved.audioDirs, ['G:\\New']);
});

test('env 覆盖：多值按平台分隔符切分', () => {
  const twoDirs = ['D:\\a', 'D:\\b'].join(path.delimiter);
  const resolved = resolveWorkspacePaths({
    root: ROOT,
    env: { OKASHI_AUDIO_DIR: twoDirs, OKASHI_VIDEO_DIR: 'E:\\v', OKASHI_SUBTITLE_DIR: 'E:\\s' }
  });
  assert.deepEqual(resolved.audioDirs, ['D:\\a', 'D:\\b']);
  assert.deepEqual(resolved.videoDirs, ['E:\\v']);
  assert.deepEqual(resolved.subtitleDirs, ['E:\\s']);
});

test('findWorkspaceRootSync 与 resolveWorkspaceRootSync：优先 OKASHI_APP_ROOT，否则上溯 pnpm-workspace.yaml', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'okashi-ws-root-'));
  try {
    const nested = path.join(tmp, 'apps', 'desktop');
    await mkdir(nested, { recursive: true });
    await writeFile(path.join(tmp, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n', 'utf8');

    assert.equal(findWorkspaceRootSync(nested), tmp);
    assert.equal(resolveWorkspaceRootSync(nested, {}), tmp);
    assert.equal(
      resolveWorkspaceRootSync(nested, { OKASHI_APP_ROOT: path.join(tmp, 'custom') }),
      path.join(tmp, 'custom')
    );
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('歌词目录缺省回落到音频目录；纯歌词目录或显式空 runtime 不触发默认 data/library', () => {
  const resolved = resolveWorkspacePaths({ root: ROOT, settings: { audioDirs: ['F:\\Music'] } });
  assert.deepEqual(resolved.lyricsDirs, ['F:\\Music']);

  // audioDirs 为空而 lyricsDirs 非空：纯外链 .suta 场景，audioDirs 保持 []
  const lyricsOnly = resolveWorkspacePaths({ root: ROOT, settings: { lyricsDirs: ['F:\\Lyrics'] } });
  assert.deepEqual(lyricsOnly.audioDirs, []);
  assert.deepEqual(lyricsOnly.lyricsDirs, ['F:\\Lyrics']);

  // runtime.audioDirs 显式为空数组 = 明确「清空音频目录」（不得回落到 settings / env）
  const clearedAudio = resolveWorkspacePaths({
    root: ROOT,
    settings: { audioDirs: ['F:\\Music'] },
    runtime: { audioDirs: [] }
  });
  assert.deepEqual(clearedAudio.audioDirs, []);
  assert.deepEqual(clearedAudio.lyricsDirs, []);

  // runtime.videoDirs 显式为空数组 = 明确「不扫视频」（不得回落到 settings / env）
  const noVideo = resolveWorkspacePaths({
    root: ROOT,
    settings: { videoDirs: ['F:\\Videos'] },
    runtime: { videoDirs: [] }
  });
  assert.deepEqual(noVideo.videoDirs, []);
  assert.deepEqual(noVideo.subtitleDirs, []);
});

test('字幕目录不回落到视频目录；runtime 可显式覆盖', () => {
  const fallback = resolveWorkspacePaths({ root: ROOT, settings: { videoDirs: ['F:\\Videos'] } });
  assert.deepEqual(fallback.subtitleDirs, []);

  const overridden = resolveWorkspacePaths({
    root: ROOT,
    settings: { subtitleDirs: ['F:\\Subs'] },
    runtime: { subtitleDirs: ['G:\\Subs'] }
  });
  assert.deepEqual(overridden.subtitleDirs, ['G:\\Subs']);
});

test('dbPath / dictionaryDbPath 的 env 优先级与空白容错', () => {
  const resolved = resolveWorkspacePaths({
    root: ROOT,
    settings: { dictionaryDbPath: 'data/from-settings.sqlite' },
    env: { OKASHI_DB_PATH: 'data/custom.sqlite', OKASHI_DICTIONARY_DB_PATH: '   ' }
  });
  assert.equal(resolved.dbPath, abs('data/custom.sqlite'));
  // 空白 env 视为未设置 → 回落 settings
  assert.equal(resolved.dictionaryDbPath, abs('data/from-settings.sqlite'));
});

test('settings 里的空数组视为未提供（不是「显式关闭」）', () => {
  const resolved = resolveWorkspacePaths({
    root: ROOT,
    settings: { audioDirs: [] },
    env: { OKASHI_AUDIO_DIR: 'D:\\env' }
  });
  assert.deepEqual(resolved.audioDirs, ['D:\\env']);
});
