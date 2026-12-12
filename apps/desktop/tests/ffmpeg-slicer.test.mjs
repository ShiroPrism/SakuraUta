import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFfmpegSliceArgs,
  parseFfmpegVersionOutput,
  probeFfmpegVersion,
  runFfmpegAudioSlice
} from '../src/main/services/ffmpegSlicer.js';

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
    ['-ss', '0', '-i', 'a.mp3', '-y', '-acodec', 'libmp3lame', '-b:a', '192k', '-t', '2', 'b.mp3']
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
