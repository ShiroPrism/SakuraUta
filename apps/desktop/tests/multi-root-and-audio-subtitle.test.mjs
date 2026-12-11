/**
 * 多扫描根目录归属（ADR-0086）与音频字幕元信息/行读取（.vtt）集成单测。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { serializeSutaBundle } from '@okashi/core';
import { SqliteIndexer } from '@okashi/indexer';
import { StubNlpAnalyzer } from '@okashi/nlp';

import { clearPathCaches, readLyricsMetadataFile } from '../src/main/services/fileResolver.ts';
import { closeIndexReadDbs } from '../src/main/services/indexDb.ts';
import { getAnalyzer, initializeServices } from '../src/main/services/searchRuntime.ts';
import { handleAllSongs, handleLineTokens } from '../src/main/services/songLibraryService.ts';

test('handleAllSongs 按 text_path 归属多根同名条目（跨根借用本地音频不串目录）与音频 .vtt 只读解析', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'okashi-multi-root-desktop-'));
  const previousAppRoot = process.env.OKASHI_APP_ROOT;
  const dataDir = path.join(root, 'data');
  const dbPath = path.join(dataDir, 'okashi.sqlite');
  const rootJa = path.join(root, 'ja');
  const rootJa2En = path.join(root, 'suta-lrc', 'ja2en');
  const rootAsmr = path.join(root, 'asmr');

  try {
    await mkdir(dataDir, { recursive: true });
    await mkdir(rootJa, { recursive: true });
    await mkdir(rootJa2En, { recursive: true });
    await mkdir(rootAsmr, { recursive: true });

    const audioPath = path.join(rootJa, '13.3g - 潜在的なアイ.flac');
    await writeFile(audioPath, Buffer.from('flac-bytes'));
    await writeFile(
      path.join(rootJa, '13.3g - 潜在的なアイ.suta'),
      serializeSutaBundle({
        lrc: ['[00:01.00]潜在的なアイ', '[00:01.00]潜在的爱'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );
    await writeFile(
      path.join(rootJa2En, '13.3g - 潜在的なアイ.suta'),
      serializeSutaBundle({
        audioSources: { youtube: ['https://youtu.be/LeK0WZqC-As'] },
        lrc: ['[00:01.00]潜在的なアイ', '[00:01.00]Latent Eye'],
        grammar: { schemaVersion: 4 }
      }),
      'utf8'
    );

    const wavPath = path.join(rootAsmr, 'Track01.wav');
    await writeFile(wavPath, Buffer.from('wav-bytes'));
    await writeFile(
      path.join(rootAsmr, 'Track01.wav.vtt'),
      ['WEBVTT', '', '00:01.500 --> 00:04.000', '<v 妹>ねえ、聞こえてる？</v>', ''].join('\n'),
      'utf8'
    );

    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [rootJa, rootAsmr],
      lyricsDirs: [rootJa, rootJa2En, rootAsmr],
      analyzer: new StubNlpAnalyzer()
    });
    const summary = await indexer.index();
    assert.equal(summary.indexedSongs, 3);

    process.env.OKASHI_APP_ROOT = root;
    clearPathCaches();
    await initializeServices();

    const response = await handleAllSongs([rootJa, rootAsmr], [rootJa, rootJa2En, rootAsmr]);
    assert.deepEqual(response.roots, [rootJa, rootJa2En, rootAsmr]);
    assert.equal(response.songs.length, 3);

    const jaItem = response.songs.find((item) => item.rootPath === rootJa);
    const ja2enItem = response.songs.find((item) => item.rootPath === rootJa2En);
    const asmrItem = response.songs.find((item) => item.rootPath === rootAsmr);

    assert.ok(jaItem, 'ja 根应归属同名条目');
    assert.ok(ja2enItem, 'ja2en 根应独立归属同名条目，而不是被塞进 ja');
    assert.ok(asmrItem, 'asmr 根应包含音频字幕条目');

    assert.equal(jaItem.audioPath, audioPath);
    assert.equal(ja2enItem.audioPath, audioPath, '跨根借用本地音频');
    assert.equal(ja2enItem.audioSource, 'local');
    assert.notEqual(jaItem.songId, ja2enItem.songId);

    const metadata = await readLyricsMetadataFile(dbPath, asmrItem.songId);
    assert.ok(metadata);
    assert.equal(metadata.editable, false, '音频 .vtt 字幕应只读');
    assert.deepEqual(metadata.tags, []);
    assert.equal(metadata.entries.length, 1);
    assert.equal(metadata.entries[0].rawText, 'ねえ、聞こえてる？');

    const lineTokens = await handleLineTokens(asmrItem.songId, 1.5);
    assert.ok(lineTokens);
    assert.equal(lineTokens.rawText, 'ねえ、聞こえてる？');
  } finally {
    await getAnalyzer()
      ?.terminate()
      .catch(() => undefined);
    closeIndexReadDbs();
    clearPathCaches();
    if (previousAppRoot === undefined) {
      delete process.env.OKASHI_APP_ROOT;
    } else {
      process.env.OKASHI_APP_ROOT = previousAppRoot;
    }
    await rm(root, { recursive: true, force: true });
  }
});
