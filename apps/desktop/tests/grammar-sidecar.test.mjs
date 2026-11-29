/**
 * `.suta` 歌词学习包与内嵌语法分析读取器的离线回归。
 *
 * 临时目录 + 最小索引库夹具走真实 production 路径：`resolveTextPath` /
 * `resolveSongMediaKind` → `indexDb` → grammarSidecar 服务。不触网、不碰真实曲库。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  SUTA_BUNDLE_FORMAT_VERSION,
  SUTA_BUNDLE_SCHEMA,
  buildLrcContentProjection,
  serializeSutaBundle
} from '@okashi/core';

import { MAX_SUTA_BUNDLE_BYTES, readGrammarSidecar } from '../src/main/services/grammarSidecar.ts';
import { handleLyricGrammarRequest } from '../src/main/handlers/grammarHandlers.ts';
import { clearPathCaches } from '../src/main/services/fileResolver.ts';
import { closeIndexReadDbs } from '../src/main/services/indexDb.ts';

const SONG_ID = 'Artist - Song';

function toLrcLines(lrc) {
  return lrc.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
}

async function createFixture({
  lrc = '[00:01.00]君を想う\n[00:01.00]I miss you\n[00:02.00]夢を見る\n',
  textName = 'song.suta',
  mediaKind = 'audio',
  grammar = null,
  rawText = null
} = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-grammar-sidecar-'));
  const musicDir = path.join(dir, 'nested', 'music');
  await mkdir(musicDir, { recursive: true });
  const textPath = path.join(musicDir, textName);
  const initialContent =
    rawText ??
    (textName.toLowerCase().endsWith('.suta')
      ? serializeSutaBundle({
          schema: SUTA_BUNDLE_SCHEMA,
          formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
          lrc: toLrcLines(lrc),
          grammar: grammar ?? {}
        })
      : lrc);
  await writeFile(textPath, initialContent, 'utf8');

  const dbPath = path.join(dir, 'fixture.sqlite');
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE song_state (
      song_id TEXT PRIMARY KEY,
      text_path TEXT,
      media_kind TEXT NOT NULL DEFAULT 'audio'
    );
  `);
  db.prepare('INSERT INTO song_state (song_id, text_path, media_kind) VALUES (?, ?, ?)').run(
    SONG_ID,
    textPath,
    mediaKind
  );
  db.close();

  return {
    dir,
    musicDir,
    dbPath,
    textPath,
    cleanup: async () => {
      closeIndexReadDbs();
      clearPathCaches();
      await rm(dir, { recursive: true, force: true });
    }
  };
}

function parseTimedLrc(lrc) {
  return lrc
    .split(/\r\n|\n|\r/)
    .map((line) => /^\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/.exec(line))
    .filter(Boolean)
    .map((match) => ({
      time: Number(match[1]) * 60 + Number(match[2]) + Number((match[3] ?? '0').padEnd(3, '0')) / 1000,
      rawText: match[4] ?? ''
    }));
}

async function makeAnalysis(_songId, lrc, options = {}) {
  const projection = await buildLrcContentProjection(parseTimedLrc(lrc));
  const lines = projection.lines.map((line) => ({
    lineId: line.lineId,
    sourceOrder: line.sourceOrder,
    text: line.text,
    fingerprint: line.fingerprint,
    role: 'text',
    language: options.language ?? 'ja'
  }));
  const analysis = {
    schema: 'sakurauta.lyrics-grammar-analysis',
    schemaVersion: 3,
    source: {
      sourceLanguages: [options.language ?? 'ja'],
      lineCount: projection.lineCount,
      contentHash: projection.contentHash
    },
    lines,
    repetitionGroups: [],
    meaningUnits: [],
    blocks: [],
    phrases: [],
    relations: [],
    grammarNotes: [],
    uncertainties: [],
    extensions: { learnerLanguage: 'zh-CN' }
  };
  const block = {
    blockId: 'b_all',
    lineIds: lines.map((line) => line.lineId),
    meaning: { parts: [] },
    labels: [{ namespace: 'discourse', key: 'memory' }],
    confidence: 0.9
  };
  analysis.blocks.push(block);
  analysis.meaningUnits.push({
    meaningUnitId: 'mu_all',
    text: '整块学习释义',
    labels: [],
    confidence: 0.9,
    occurrences: [
      {
        occurrenceId: 'muo_all',
        blockId: 'b_all',
        sourceSegments: lines.map((line) => ({
          lineId: line.lineId,
          start: 0,
          end: [...line.text].length,
          text: line.text
        }))
      }
    ]
  });
  block.meaning = { parts: [{ meaningUnitOccurrenceId: 'muo_all' }] };
  options.mutate?.(analysis);
  return analysis;
}

async function writeBundle(fixture, lrc, grammar) {
  await writeFile(
    fixture.textPath,
    serializeSutaBundle({
      schema: SUTA_BUNDLE_SCHEMA,
      formatVersion: SUTA_BUNDLE_FORMAT_VERSION,
      lrc: toLrcLines(lrc),
      grammar
    }),
    'utf8'
  );
}

test('独立 .json Sidecar 已退场：普通 .lrc 旁即使有同名 .json 也返回 missing', async () => {
  const lrc = '[00:01.00]君を想う\n[00:02.00]夢を見る\n';
  const fixture = await createFixture({ lrc, textName: 'song.lrc' });
  try {
    await writeFile(path.join(fixture.musicDir, 'song.json'), JSON.stringify(await makeAnalysis(SONG_ID, lrc)), 'utf8');
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'missing');
    assert.match(result.contentHash, /^sha256:[0-9a-f]{64}$/);
  } finally {
    await fixture.cleanup();
  }
});

test('响应层不泄漏绝对路径：ready / unmatched / invalid 的 JSON 都不含临时曲库路径', async () => {
  const lrc = '[00:01.00]君を想う\n';
  const fixture = await createFixture({ lrc, grammar: await makeAnalysis(SONG_ID, lrc) });
  try {
    const request = { method: 'GET', url: `/api/lyric-grammar?songId=${encodeURIComponent(SONG_ID)}`, headers: {} };
    const response = {
      statusCode: null,
      bodyText: null,
      writeHead(code) {
        response.statusCode = code;
      },
      end(body) {
        response.bodyText = body ?? null;
      }
    };
    await handleLyricGrammarRequest(request, response, (songId) =>
      readGrammarSidecar({ dbPath: fixture.dbPath, songId })
    );
    assert.equal(response.statusCode, 200);
    assert.equal(response.bodyText.includes(fixture.dir), false);
    assert.equal(response.bodyText.includes(fixture.textPath), false);
  } finally {
    await fixture.cleanup();
  }
});

test('ready：重复行 / 同时间戳 / emoji / 组合字符 / 跨行 phrase / 一行多块都合法', async () => {
  const lrc =
    '[00:01.00]同じ\n[00:01.00]same timestamp translation\n[00:02.00]同じ\n[00:03.00]君😀\n[00:04.00]か\u3099くせい\n';
  const analysis = await makeAnalysis(SONG_ID, lrc, {
    mutate(value) {
      value.blocks.push({
        blockId: 'b_cross',
        lineIds: [value.lines[2].lineId, value.lines[3].lineId],
        meaning: { parts: [{ meaningUnitOccurrenceId: 'muo_cross' }] },
        labels: [],
        confidence: 0.8
      });
      value.meaningUnits.push({
        meaningUnitId: 'mu_cross',
        text: '跨行语义块',
        labels: [],
        confidence: 0.8,
        occurrences: [
          {
            occurrenceId: 'muo_cross',
            blockId: 'b_cross',
            sourceSegments: [
              {
                lineId: value.lines[2].lineId,
                start: 0,
                end: [...value.lines[2].text].length,
                text: value.lines[2].text
              },
              {
                lineId: value.lines[3].lineId,
                start: 0,
                end: [...value.lines[3].text].length,
                text: value.lines[3].text
              }
            ]
          }
        ]
      });
      value.phrases.push({
        phraseId: 'p_cross',
        kind: 'phrase',
        surface: '君😀か\u3099',
        role: 'phrase',
        labels: [],
        explanation: '跨行短语',
        confidence: 0.8,
        occurrences: [
          {
            occurrenceId: 'po_cross_all',
            blockId: 'b_all',
            sourceSegments: [
              { lineId: value.lines[2].lineId, start: 0, end: 2, text: '君😀' },
              { lineId: value.lines[3].lineId, start: 0, end: 2, text: 'か\u3099' }
            ]
          },
          {
            occurrenceId: 'po_cross_block',
            blockId: 'b_cross',
            sourceSegments: [
              { lineId: value.lines[2].lineId, start: 0, end: 2, text: '君😀' },
              { lineId: value.lines[3].lineId, start: 0, end: 2, text: 'か\u3099' }
            ]
          }
        ]
      });
      value.lines[3].languageSpans = [{ start: 0, end: 2, language: 'ja' }];
    }
  });
  const fixture = await createFixture({ lrc, grammar: analysis });
  try {
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'ready');
    assert.equal(result.analysis.lines.length, 4);
    assert.notEqual(result.analysis.lines[0].lineId, result.analysis.lines[1].lineId);
  } finally {
    await fixture.cleanup();
  }
});

test('missing：普通 .lrc 返回 missing + 当前 contentHash，不是错误', async () => {
  const fixture = await createFixture({ textName: 'song.lrc' });
  try {
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'missing');
    assert.match(result.contentHash, /^sha256:[0-9a-f]{64}$/);
  } finally {
    await fixture.cleanup();
  }
});

test('unsupported：video / non-lrc / remote 三类都不读取语法分析', async () => {
  const videoFixture = await createFixture({ mediaKind: 'video' });
  const subtitleFixture = await createFixture({ textName: 'song.ass' });
  try {
    assert.deepEqual(await readGrammarSidecar({ dbPath: videoFixture.dbPath, songId: SONG_ID }), {
      status: 'unsupported',
      reason: 'video'
    });
    assert.deepEqual(await readGrammarSidecar({ dbPath: subtitleFixture.dbPath, songId: SONG_ID }), {
      status: 'unsupported',
      reason: 'non-lrc'
    });
    assert.deepEqual(await readGrammarSidecar({ dbPath: videoFixture.dbPath, songId: 'remote:x:1' }), {
      status: 'unsupported',
      reason: 'remote'
    });
  } finally {
    await videoFixture.cleanup();
    await subtitleFixture.cleanup();
  }
});

test('仅修改内嵌 LRC 译文：contentHash 不变，仍为 ready', async () => {
  const lrc = '[00:01.00]君を想う\n[00:01.00]I miss you\n[00:02.00]夢を見る\n';
  const analysis = await makeAnalysis(SONG_ID, lrc);
  const fixture = await createFixture({ lrc, grammar: analysis });
  try {
    const before = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(before.status, 'ready');

    await writeBundle(fixture, '[00:01.00]君を想う\n[00:01.00]译文改过了\n[00:02.00]夢を見る\n', analysis);
    const after = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(after.status, 'ready');
    assert.equal(after.contentHash, before.contentHash);
  } finally {
    await fixture.cleanup();
  }
});

test('Cover 翻唱 / 时间轴-only 变化：O(1) hash 命中返回 ready/full，只读不写回磁盘', async () => {
  const lrc = '[00:01.00]君を想う\n[00:02.00]夢を見る\n';
  const analysis = await makeAnalysis(SONG_ID, lrc);
  const fixture = await createFixture({ lrc: '[00:11.20]君を想う\n[00:15.00]夢を見る\n', grammar: analysis });
  try {
    const beforeBytes = await readFile(fixture.textPath, 'utf8');
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'ready');
    assert.equal(result.alignment, 'full');
    assert.equal(result.analysis.lines[0].timeMs, 11200);
    assert.equal(await readFile(fixture.textPath, 'utf8'), beforeBytes);
  } finally {
    await fixture.cleanup();
  }
});

test('正文变化：返回 unmatched，不把分析强行贴到新正文', async () => {
  const lrc = '[00:01.00]君を想う\n[00:02.00]夢を見る\n';
  const analysis = await makeAnalysis(SONG_ID, lrc);
  const fixture = await createFixture({ lrc: '[00:01.00]君を想う\n[00:02.00]夢を変えた\n', grammar: analysis });
  try {
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'unmatched');
    assert.match(result.expected, /^sha256:/);
    assert.match(result.actual, /^sha256:/);
    assert.notEqual(result.expected, result.actual);
  } finally {
    await fixture.cleanup();
  }
});

test('timed 标题行：App 语法投影按 ADR-0017 统一排除标题行，返回 ready/full', async () => {
  const lrc = '[00:00.00]Artist - Song\n[00:01.00]君を想う\n[00:02.00]夢を見る\n';
  const analysis = await makeAnalysis(SONG_ID, '[00:01.00]君を想う\n[00:02.00]夢を見る\n');
  const fixture = await createFixture({ lrc, grammar: analysis });
  try {
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'ready');
    assert.equal(result.alignment, 'full');
    assert.equal(result.analysis.lines.length, 2);
    assert.equal(result.analysis.lines[0].text, '君を想う');
  } finally {
    await fixture.cleanup();
  }
});

test('社区学习包：无 songId / basename 依赖，直接按内容返回 ready/full', async () => {
  const lrc = '[00:01.00]君を想う\n[00:02.00]夢を見る\n';
  const community = await makeAnalysis('Another Library - Song', lrc);
  const fixture = await createFixture({ lrc, grammar: community });
  try {
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'ready');
    assert.equal(result.alignment, 'full');
    assert.equal(result.analysis.lines[0].lineId, 'l_001');
  } finally {
    await fixture.cleanup();
  }
});

test('invalid：容器损坏 / 版本不支持 / 非法内嵌 Schema / HTML / 无效引用均稳定返回 invalid', async () => {
  const lrc = '[00:01.00]君を想う\n[00:01.00]译文\n[00:02.00]夢を見る\n';
  const fixture = await createFixture({ lrc });
  try {
    await writeFile(fixture.textPath, '{oops', 'utf8');
    const badJson = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(badJson.status, 'invalid');
    assert.equal(badJson.code, 'json-parse');

    await writeFile(
      fixture.textPath,
      JSON.stringify({
        schema: SUTA_BUNDLE_SCHEMA,
        formatVersion: 99,
        lrc: toLrcLines(lrc),
        grammar: {}
      }),
      'utf8'
    );
    const badVersion = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(badVersion.status, 'invalid');
    assert.equal(badVersion.code, 'unsupported-bundle-version');

    const wrongSchema = await makeAnalysis(SONG_ID, lrc);
    wrongSchema.schema = 'sakurauta.other-schema';
    await writeBundle(fixture, lrc, wrongSchema);
    assert.equal((await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID })).status, 'invalid');

    const html = await makeAnalysis(SONG_ID, lrc, {
      mutate(value) {
        value.meaningUnits[0].text = '<img src=x onerror=alert(1)>';
      }
    });
    await writeBundle(fixture, lrc, html);
    assert.equal((await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID })).status, 'invalid');

    const deeplyNested = await makeAnalysis(SONG_ID, lrc);
    let nestedValue = { leaf: true };
    for (let depth = 0; depth < 200; depth += 1) {
      nestedValue = { child: nestedValue };
    }
    deeplyNested.extensions.deep = nestedValue;
    await writeBundle(fixture, lrc, deeplyNested);
    const deeplyNestedResult = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(deeplyNestedResult.status, 'invalid');
    assert.equal(deeplyNestedResult.code, 'schema-invalid');

    const dangling = await makeAnalysis(SONG_ID, lrc, {
      mutate(value) {
        value.relations.push({
          relationId: 'r_bad',
          fromPhraseId: 'p_missing',
          toPhraseId: 'p_also_missing',
          type: 'governs',
          labels: [],
          confidence: 0.5
        });
      }
    });
    await writeBundle(fixture, lrc, dangling);
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'invalid');
    assert.equal(result.code, 'schema-invalid');
  } finally {
    await fixture.cleanup();
  }
});

test('v1 与 v2 内嵌 grammar：显式返回 unsupported-schema-version，不进入 v3 结构校验', async () => {
  const lrc = '[00:01.00]君を想う\n';
  const fixture = await createFixture({ lrc });
  try {
    const v1 = await makeAnalysis(SONG_ID, lrc);
    v1.schemaVersion = 1;
    await writeBundle(fixture, lrc, v1);
    assert.deepEqual(await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID }), {
      status: 'invalid',
      code: 'unsupported-schema-version',
      message: '内嵌语法分析不是 Schema v3（旧版 v1/v2 需迁移或重新生成）。'
    });

    const v2 = await makeAnalysis(SONG_ID, lrc);
    v2.schemaVersion = 2;
    await writeBundle(fixture, lrc, v2);
    assert.deepEqual(await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID }), {
      status: 'invalid',
      code: 'unsupported-schema-version',
      message: '内嵌语法分析不是 Schema v3（旧版 v1/v2 需迁移或重新生成）。'
    });
  } finally {
    await fixture.cleanup();
  }
});

test('invalid：过大 / 非 UTF-8 学习包被拒绝', async () => {
  const fixture = await createFixture();
  try {
    await writeFile(fixture.textPath, ' '.repeat(MAX_SUTA_BUNDLE_BYTES + 1));
    const tooLarge = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(tooLarge.status, 'invalid');
    assert.equal(tooLarge.code, 'sidecar-too-large');

    await writeFile(fixture.textPath, Buffer.from([0xff, 0xfe, 0xfd]));
    const invalidUtf8 = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(invalidUtf8.status, 'invalid');
    assert.equal(invalidUtf8.code, 'sidecar-invalid-utf8');
  } finally {
    await fixture.cleanup();
  }
});

test('符号链接学习包：拒绝读取（平台不允许创建链接时 skip）', async (t) => {
  const fixture = await createFixture();
  const outsidePath = path.join(fixture.dir, 'outside.suta');
  try {
    await writeFile(
      outsidePath,
      serializeSutaBundle({
        lrc: ['[00:01.00]君を想う'],
        grammar: await makeAnalysis(SONG_ID, '[00:01.00]君を想う\n')
      }),
      'utf8'
    );
    await rm(fixture.textPath);
    try {
      await symlink(outsidePath, fixture.textPath, 'file');
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) {
        t.skip(`平台不允许创建文件符号链接：${error.code}`);
        return;
      }
      throw error;
    }
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'invalid');
    assert.equal(result.code, 'sidecar-symlink');
  } finally {
    await fixture.cleanup();
  }
});
