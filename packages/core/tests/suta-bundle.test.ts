import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_SUTA_BUNDLE_BYTES,
  SUTA_BUNDLE_EXTENSION,
  SUTA_BUNDLE_FORMAT_VERSION,
  SUTA_BUNDLE_SCHEMA,
  isAudioLyricSourcePath,
  isSutaBundlePath,
  parseSutaContainer,
  serializeSutaBundle
} from '../src/index.js';

test('suta 路径谓词对扩展名大小写与点文件边界表现一致', () => {
  assert.equal(SUTA_BUNDLE_EXTENSION, '.suta');
  assert.equal(MAX_SUTA_BUNDLE_BYTES, 6 * 1024 * 1024);

  assert.equal(isSutaBundlePath('D:\\music\\Song.suta'), true);
  assert.equal(isSutaBundlePath('/music/Song.SUTA'), true);
  assert.equal(isSutaBundlePath('Song.lrc'), false);
  assert.equal(isSutaBundlePath('.suta'), false);

  assert.equal(isAudioLyricSourcePath('Song.suta'), true);
  assert.equal(isAudioLyricSourcePath('Song.LRC'), true);
  assert.equal(isAudioLyricSourcePath('Song.json'), false);
  assert.equal(isAudioLyricSourcePath('Song.ass'), false);
});

test('parseSutaContainer 支持 BOM 与序列化往返，且不校验 grammar 内部结构', () => {
  const raw = serializeSutaBundle({
    lrc: ['[ti:Test]', '[00:01.00]君の声がする'],
    grammar: { broken: true }
  });
  const parsed = parseSutaContainer(`\uFEFF${raw}`);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.deepEqual(parsed.lrcLines, ['[ti:Test]', '[00:01.00]君の声がする']);
  assert.equal(parsed.lrcText, '[ti:Test]\n[00:01.00]君の声がする');
  assert.deepEqual(parsed.rawGrammar, { broken: true });
});

test('serializeSutaBundle 输出半紧凑、稳定键序与末尾 LF', () => {
  const serialized = serializeSutaBundle({
    audioSources: {
      youtube: ['https://youtu.be/asSqfb7YP4Y'],
      netease: ['https://music.163.com/song?id=28190728']
    },
    lrc: ['[00:01.00] テスト', '[00:02.00] 二行目'],
    grammar: {
      schema: SUTA_BUNDLE_SCHEMA,
      schemaVersion: 4,
      nested: { enabled: true, values: [1, 2] }
    }
  });

  assert.equal(
    serialized,
    [
      '{',
      '  "schema": "sakurauta.lyric-study-bundle",',
      '  "formatVersion": 1,',
      '  "audioSources": {"youtube":["https://youtu.be/asSqfb7YP4Y"],"netease":["https://music.163.com/song?id=28190728"]},',
      '  "lrc": [',
      '    "[00:01.00] テスト",',
      '    "[00:02.00] 二行目"',
      '  ],',
      '  "grammar": {"schema":"sakurauta.lyric-study-bundle","schemaVersion":4,"nested":{"enabled":true,"values":[1,2]}}',
      '}',
      ''
    ].join('\n')
  );
  assert.equal(serialized.endsWith('\n'), true);
  assert.equal(serialized.includes('\r'), false);
  assert.equal(serialized.split('\n').filter((line) => line.includes('[00:')).length, 2);
});

test('parseSutaContainer 拒绝非法 JSON、不支持的版本、额外顶层键、缺失或非法 lrc', () => {
  const badJson = parseSutaContainer('{bad');
  assert.equal(badJson.ok, false);
  if (!badJson.ok) assert.equal(badJson.code, 'json-parse');

  const wrongVersion = parseSutaContainer(
    JSON.stringify({
      schema: SUTA_BUNDLE_SCHEMA,
      formatVersion: 2,
      lrc: ['[00:01.00]a'],
      grammar: {}
    })
  );
  assert.equal(wrongVersion.ok, false);
  if (!wrongVersion.ok) assert.equal(wrongVersion.code, 'unsupported-bundle-version');

  const extraKey = parseSutaContainer(
    JSON.stringify({
      schema: SUTA_BUNDLE_SCHEMA,
      formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
      lrc: ['[00:01.00]a'],
      grammar: {},
      extra: 1
    })
  );
  assert.equal(extraKey.ok, false);
  if (!extraKey.ok) assert.equal(extraKey.code, 'bundle-invalid');

  const missingGrammar = parseSutaContainer(
    JSON.stringify({
      schema: SUTA_BUNDLE_SCHEMA,
      formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
      lrc: ['[00:01.00]a']
    })
  );
  assert.equal(missingGrammar.ok, false);
  if (!missingGrammar.ok) assert.equal(missingGrammar.code, 'bundle-invalid');

  const newlineInLrc = parseSutaContainer(
    JSON.stringify({
      schema: SUTA_BUNDLE_SCHEMA,
      formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
      lrc: ['[00:01.00]a\nb'],
      grammar: {}
    })
  );
  assert.equal(newlineInLrc.ok, false);
  if (!newlineInLrc.ok) assert.equal(newlineInLrc.code, 'bundle-invalid');

  const blankLrc = parseSutaContainer(
    JSON.stringify({
      schema: SUTA_BUNDLE_SCHEMA,
      formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
      lrc: ['   ', ''],
      grammar: {}
    })
  );
  assert.equal(blankLrc.ok, false);
  if (!blankLrc.ok) assert.equal(blankLrc.code, 'bundle-invalid');
});

test('audioSources 保留原始数组、归一化读者视图，仅省略真正空对象', () => {
  const originalAudioSources = {
    youtube: ['  https://youtu.be/Y_I_NOHVwzI  ', '  https://youtu.be/dQw4w9WgXcQ  '],
    netease: ['  https://music.163.com/#/song?id=123456  '],
    empty_platform: []
  };
  const serialized = serializeSutaBundle({
    audioSources: originalAudioSources,
    lrc: ['[00:01.00] テスト'],
    grammar: { ok: true }
  });
  const parsed = parseSutaContainer(serialized);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.audioSources, {
      youtube: ['https://youtu.be/Y_I_NOHVwzI', 'https://youtu.be/dQw4w9WgXcQ'],
      netease: ['https://music.163.com/#/song?id=123456']
    });
    assert.deepEqual(parsed.rawAudioSources, originalAudioSources);
    assert.equal(Object.keys(JSON.parse(serialized)).join(','), 'schema,formatVersion,audioSources,lrc,grammar');
    assert.deepEqual(JSON.parse(serialized).audioSources, originalAudioSources);
    assert.equal(
      serializeSutaBundle({
        audioSources: parsed.rawAudioSources,
        lrc: parsed.lrcLines,
        grammar: parsed.rawGrammar
      }),
      serialized
    );
  }

  const withoutAudioSources = serializeSutaBundle({
    audioSources: {},
    lrc: ['[00:01.00] テスト'],
    grammar: {}
  });
  assert.equal(Object.hasOwn(JSON.parse(withoutAudioSources), 'audioSources'), false);

  const emptyObject = parseSutaContainer(
    JSON.stringify({
      schema: SUTA_BUNDLE_SCHEMA,
      formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
      audioSources: {},
      lrc: ['[00:01.00] テスト'],
      grammar: {}
    })
  );
  assert.equal(emptyObject.ok, true);
  if (emptyObject.ok) {
    assert.equal(emptyObject.audioSources, undefined);
    assert.equal(emptyObject.rawAudioSources, undefined);
  }

  const invalidKey = parseSutaContainer(
    JSON.stringify({
      schema: SUTA_BUNDLE_SCHEMA,
      formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
      audioSources: { YouTube: ['https://youtu.be/Y_I_NOHVwzI'] },
      lrc: ['[00:01.00] テスト'],
      grammar: {}
    })
  );
  assert.equal(invalidKey.ok, false);
  if (!invalidKey.ok) assert.equal(invalidKey.code, 'bundle-invalid');

  const invalidValue = parseSutaContainer(
    JSON.stringify({
      schema: SUTA_BUNDLE_SCHEMA,
      formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
      audioSources: { youtube: ['   '] },
      lrc: ['[00:01.00] テスト'],
      grammar: {}
    })
  );
  assert.equal(invalidValue.ok, false);
  if (!invalidValue.ok) assert.equal(invalidValue.code, 'bundle-invalid');
});
