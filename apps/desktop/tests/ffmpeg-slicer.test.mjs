import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildFfmpegSliceArgs,
  buildFfmpegVideoStillArgs,
  parseFfmpegVersionOutput,
  probeFfmpegVersion,
  runFfmpegAudioSlice,
  runFfmpegVideoStill
} from '../src/main/services/ffmpegSlicer.js';

async function withTempDir(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'sakurauta-ffmpeg-slicer-'));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('buildFfmpegSliceArgs omits -filter:a when volumeGain is 1 or omitted', () => {
  assert.deepEqual(
    buildFfmpegSliceArgs({
      inputPath: 'C:/music/track.flac',
      outputPath: 'C:/out/clip.mp3',
      startSec: 12.5,
      durationSec: 3.4,
      volumeGain: 1
    }),
    [
      '-ss',
      '12.5',
      '-i',
      'C:/music/track.flac',
      '-y',
      '-vn',
      '-acodec',
      'libmp3lame',
      '-b:a',
      '192k',
      '-t',
      '3.4',
      'C:/out/clip.mp3'
    ]
  );

  assert.deepEqual(
    buildFfmpegSliceArgs({
      inputPath: 'a.mp3',
      outputPath: 'b.mp3',
      startSec: 0,
      durationSec: 2
    }),
    ['-ss', '0', '-i', 'a.mp3', '-y', '-vn', '-acodec', 'libmp3lame', '-b:a', '192k', '-t', '2', 'b.mp3']
  );
});

test('buildFfmpegSliceArgs includes -filter:a volume when gain differs from 1', () => {
  assert.deepEqual(
    buildFfmpegSliceArgs({
      inputPath: 'in.mp3',
      outputPath: 'out.mp3',
      startSec: 12.5,
      durationSec: 3.4,
      volumeGain: 0.8
    }),
    [
      '-ss',
      '12.5',
      '-i',
      'in.mp3',
      '-y',
      '-vn',
      '-acodec',
      'libmp3lame',
      '-b:a',
      '192k',
      '-filter:a',
      'volume=0.8',
      '-t',
      '3.4',
      'out.mp3'
    ]
  );
});

test('runFfmpegAudioSlice invokes runner and maps ENOENT / generic errors', async () => {
  let capturedFile = '';
  let capturedArgs = [];
  await runFfmpegAudioSlice(
    { inputPath: 'in.mp3', outputPath: 'out.mp3', startSec: 1, durationSec: 2, volumeGain: 0.5 },
    async (file, args) => {
      capturedFile = file;
      capturedArgs = [...args];
    }
  );
  assert.equal(capturedFile, 'ffmpeg');
  assert.deepEqual(capturedArgs, [
    '-ss',
    '1',
    '-i',
    'in.mp3',
    '-y',
    '-vn',
    '-acodec',
    'libmp3lame',
    '-b:a',
    '192k',
    '-filter:a',
    'volume=0.5',
    '-t',
    '2',
    'out.mp3'
  ]);

  await assert.rejects(
    () =>
      runFfmpegAudioSlice({ inputPath: 'in.mp3', outputPath: 'out.mp3', startSec: 1, durationSec: 2 }, async () => {
        const err = new Error('spawn ffmpeg ENOENT');
        err.code = 'ENOENT';
        throw err;
      }),
    /ffmpeg 未找到，请先安装 ffmpeg 并确保其已添加到系统 PATH/
  );

  await assert.rejects(
    () =>
      runFfmpegAudioSlice({ inputPath: 'in.mp3', outputPath: 'out.mp3', startSec: 1, durationSec: 2 }, async () => {
        const err = new Error('Command failed with exit code 1');
        err.stderr = 'Invalid data found when processing input\n';
        throw err;
      }),
    /音频切片失败: Invalid data found when processing input/
  );
});

test('runFfmpegAudioSlice uses executablePath when provided', async () => {
  let capturedFile = '';
  await runFfmpegAudioSlice(
    {
      inputPath: 'in.mp3',
      outputPath: 'out.mp3',
      startSec: 0,
      durationSec: 1.5,
      executablePath: 'C:/SakuraUta/data/bin/ffmpeg.exe'
    },
    async (file) => {
      capturedFile = file;
    }
  );
  assert.equal(capturedFile, 'C:/SakuraUta/data/bin/ffmpeg.exe');
});

test('parseFfmpegVersionOutput & probeFfmpegVersion extract version or return null on failure', async () => {
  assert.equal(
    parseFfmpegVersionOutput('ffmpeg version 6.1.1-essentials_build Copyright (c) 2000-2023\nbuilt with gcc'),
    '6.1.1-essentials_build'
  );
  assert.equal(parseFfmpegVersionOutput('   \n  '), null);

  assert.equal(await probeFfmpegVersion('C:/bin/ffmpeg.exe', async () => 'ffmpeg version 6.1.1 Copyright'), '6.1.1');
  assert.equal(
    await probeFfmpegVersion('missing-ffmpeg', async () => {
      throw new Error('ENOENT');
    }),
    null
  );
});

test('buildFfmpegVideoStillArgs seeks to timeSec and emits one bounded JPEG from a real video stream', () => {
  assert.deepEqual(
    buildFfmpegVideoStillArgs({
      inputPath: 'C:/videos/episode.mkv',
      outputPath: 'C:/temp/still.jpg',
      timeSec: 83.25
    }),
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostdin',
      '-ss',
      '83.25',
      '-i',
      'C:/videos/episode.mkv',
      '-map',
      '0:V:0',
      '-an',
      '-sn',
      '-dn',
      '-frames:v',
      '1',
      '-vf',
      "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease",
      '-c:v',
      'mjpeg',
      '-q:v',
      '2',
      '-update',
      '1',
      '-f',
      'image2',
      '-y',
      'C:/temp/still.jpg'
    ]
  );
});

test('runFfmpegVideoStill uses executablePath, passes a timeout, and accepts a non-empty output', async () => {
  await withTempDir(async (directory) => {
    const outputPath = path.join(directory, 'still.jpg');
    let capturedFile = '';
    let capturedArgs = [];
    let capturedOptions;

    await runFfmpegVideoStill(
      {
        inputPath: 'D:/media/clip.mkv',
        outputPath,
        timeSec: 12.5,
        executablePath: 'C:/SakuraUta/data/bin/ffmpeg.exe'
      },
      async (file, args, options) => {
        capturedFile = file;
        capturedArgs = [...args];
        capturedOptions = options;
        await writeFile(outputPath, 'jpeg-bytes');
      }
    );

    assert.equal(capturedFile, 'C:/SakuraUta/data/bin/ffmpeg.exe');
    assert.deepEqual(
      capturedArgs,
      buildFfmpegVideoStillArgs({ inputPath: 'D:/media/clip.mkv', outputPath, timeSec: 12.5 })
    );
    assert.equal(capturedOptions.timeoutMs, 15000);
  });
});

test('runFfmpegVideoStill rejects missing output even when a stale file existed before extraction', async () => {
  await withTempDir(async (directory) => {
    const outputPath = path.join(directory, 'still.jpg');
    await writeFile(outputPath, 'stale-image');

    await assert.rejects(
      () => runFfmpegVideoStill({ inputPath: 'D:/media/clip.mkv', outputPath, timeSec: 99 }, async () => {}),
      /视频截图失败: 所选时间点没有可用的画面/
    );

    await assert.rejects(
      () =>
        runFfmpegVideoStill({ inputPath: 'D:/media/clip.mkv', outputPath, timeSec: 99 }, async () => {
          await writeFile(outputPath, '');
        }),
      /视频截图失败: 所选时间点没有可用的画面/
    );
  });
});

test('runFfmpegVideoStill maps missing executable, timeout, corrupt input, and invalid time', async () => {
  let runnerCalled = false;
  await assert.rejects(
    () =>
      runFfmpegVideoStill({ inputPath: 'in.mkv', outputPath: 'out.jpg', timeSec: -1 }, async () => {
        runnerCalled = true;
      }),
    /视频截图失败: 取帧时间无效/
  );
  assert.equal(runnerCalled, false);

  await assert.rejects(
    () =>
      runFfmpegVideoStill({ inputPath: 'in.mkv', outputPath: 'out.jpg', timeSec: 0 }, async () => {
        const error = new Error('spawn ffmpeg ENOENT');
        error.code = 'ENOENT';
        throw error;
      }),
    /ffmpeg 未找到，请先安装 ffmpeg 并确保其已添加到系统 PATH/
  );

  await assert.rejects(
    () =>
      runFfmpegVideoStill({ inputPath: 'in.mkv', outputPath: 'out.jpg', timeSec: 0 }, async () => {
        const error = new Error('Command failed: ffmpeg -ss 0 -i in.mkv');
        error.killed = true;
        error.signal = 'SIGKILL';
        throw error;
      }),
    /视频截图失败: FFmpeg 取帧超时/
  );

  await assert.rejects(
    () =>
      runFfmpegVideoStill({ inputPath: 'in.mkv', outputPath: 'out.jpg', timeSec: 0 }, async () => {
        const error = new Error('Command failed with exit code 1');
        error.stderr = 'Invalid data found when processing input\n';
        throw error;
      }),
    /视频截图失败: Invalid data found when processing input/
  );
});
