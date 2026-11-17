import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { scanVideoLibrary } from '../src/videoScan.js';
import type { LocalSubtitleCandidate, LocalVideoCandidate } from '../src/scanner.js';

const ASS_CONTENT = [
  '[Script Info]',
  'ScriptType: v4.00+',
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,本文',
  ''
].join('\n');

/**
 * 跨来源合并层（`scanVideoLibrary`）的本地侧边界。
 *
 * 这些用例直接喂本地候选，不经过 WebDAV fixture：要钉住的是
 * 「本地首选读不到时不得改用次选」「落选字幕读取失败不污染删除豁免」这两条
 * 与远端无关、但只在合并层才会走到的分支。
 */

async function makeRoot(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'okashi-video-scan-'));
}

test('合并层：本地首选字幕读不到时跳过条目，不降级到次选字幕', async () => {
  const root = await makeRoot();
  try {
    const videoDir = path.join(root, 'videos');
    const subtitleDir = path.join(root, 'subs');
    await mkdir(path.join(videoDir, 'Show'), { recursive: true });
    await mkdir(path.join(subtitleDir, 'Show'), { recursive: true });
    const videoPath = path.join(videoDir, 'Show', '01.mkv');
    await writeFile(videoPath, Buffer.from('dummy-video'));
    // 次选（chs）存在；首选（ja）不存在 → stat 失败。
    const fallbackPath = path.join(subtitleDir, 'Show', '01.chs.ass');
    await writeFile(fallbackPath, ASS_CONTENT, 'utf8');
    const primaryPath = path.join(subtitleDir, 'Show', '01.ja.ass');

    const video: LocalVideoCandidate = {
      songId: 'video:Show/01',
      path: videoPath,
      baseKey: 'show/01',
      root: videoDir
    };
    const subtitles: LocalSubtitleCandidate[] = [
      {
        path: primaryPath,
        baseKey: 'show/01.ja',
        format: 'ass',
        langSuffix: 'ja',
        root: subtitleDir,
        sourceRank: 0,
        fallbackOnly: false
      },
      {
        path: fallbackPath,
        baseKey: 'show/01.chs',
        format: 'ass',
        langSuffix: 'chs',
        root: subtitleDir,
        sourceRank: 0,
        fallbackOnly: false
      }
    ];

    const outcome = await scanVideoLibrary({
      localVideos: [video],
      localSubtitles: subtitles,
      remoteVideos: [],
      remoteSubtitles: [],
      cacheDir: path.join(root, 'cache')
    });

    assert.deepEqual(outcome.songs, [], '首选读不到时不得改用次选字幕入库');
    assert.deepEqual(outcome.subtitleFiles, [], '没有入库条目就不写诊断表');
    assert.deepEqual(outcome.unavailableDirs, [subtitleDir], '首选 stat 失败应豁免该根删除');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('合并层：落选字幕读不到不把根标为不可用', async () => {
  const root = await makeRoot();
  try {
    const videoDir = path.join(root, 'videos');
    const subtitleDir = path.join(root, 'subs');
    await mkdir(path.join(videoDir, 'Show'), { recursive: true });
    await mkdir(path.join(subtitleDir, 'Show'), { recursive: true });
    const videoPath = path.join(videoDir, 'Show', '01.mkv');
    await writeFile(videoPath, Buffer.from('dummy-video'));
    const primaryPath = path.join(subtitleDir, 'Show', '01.ja.ass');
    await writeFile(primaryPath, ASS_CONTENT, 'utf8');
    // 落选字幕路径不存在 → stat 失败，但它只进诊断表。
    const droppedPath = path.join(subtitleDir, 'Show', '01.chs.ass');

    const video: LocalVideoCandidate = {
      songId: 'video:Show/01',
      path: videoPath,
      baseKey: 'show/01',
      root: videoDir
    };
    const subtitles: LocalSubtitleCandidate[] = [
      {
        path: primaryPath,
        baseKey: 'show/01.ja',
        format: 'ass',
        langSuffix: 'ja',
        root: subtitleDir,
        sourceRank: 0,
        fallbackOnly: false
      },
      {
        path: droppedPath,
        baseKey: 'show/01.chs',
        format: 'ass',
        langSuffix: 'chs',
        root: subtitleDir,
        sourceRank: 0,
        fallbackOnly: false
      }
    ];

    const outcome = await scanVideoLibrary({
      localVideos: [video],
      localSubtitles: subtitles,
      remoteVideos: [],
      remoteSubtitles: [],
      cacheDir: path.join(root, 'cache')
    });

    assert.equal(outcome.songs.length, 1);
    assert.equal(outcome.songs[0].textPath, primaryPath);
    assert.deepEqual(outcome.unavailableDirs, [], '落选字幕 stat 失败不参与删除豁免');
    const primary = outcome.subtitleFiles.filter((source) => source.isPrimary);
    assert.equal(primary.length, 1);
    assert.equal(primary[0].subtitlePath, primaryPath);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
