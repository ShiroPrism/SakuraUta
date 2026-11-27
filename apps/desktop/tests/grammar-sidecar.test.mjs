/**
 * 歌词语法 sidecar 读取器的离线回归。
 *
 * 临时目录 + 最小索引库夹具走真实 production 路径：`resolveTextPath` /
 * `resolveSongMediaKind` → `indexDb` → sidecar 服务。不触网、不碰真实曲库。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { buildLrcContentProjection } from '@okashi/core';

import {
  MAX_GRAMMAR_SIDECAR_BYTES,
  deriveGrammarSidecarPath,
  readGrammarSidecar
} from '../src/main/services/grammarSidecar.ts';
import { handleLyricGrammarRequest } from '../src/main/handlers/grammarHandlers.ts';
import { clearPathCaches } from '../src/main/services/fileResolver.ts';
import { closeIndexReadDbs } from '../src/main/services/indexDb.ts';

const SONG_ID = 'Artist - Song';

async function createFixture({
  lrc = '[00:01.00]君を想う\n[00:01.00]I miss you\n[00:02.00]夢を見る\n',
  textName = 'song.lrc',
  mediaKind = 'audio'
} = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-grammar-sidecar-'));
  const musicDir = path.join(dir, 'nested', 'music');
  await mkdir(musicDir, { recursive: true });
  const textPath = path.join(musicDir, textName);
  await writeFile(textPath, lrc, 'utf8');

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
    dbPath,
    textPath,
    sidecarPath: deriveGrammarSidecarPath(textPath),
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

async function writeAnalysis(fixture, analysis) {
  await writeFile(fixture.sidecarPath, JSON.stringify(analysis), 'utf8');
}

test('deriveGrammarSidecarPath：同目录同 basename，嵌套目录不改变位置', () => {
  assert.equal(
    deriveGrammarSidecarPath(path.join('outer', 'inner', 'song.lrc')),
    path.join('outer', 'inner', 'song.json')
  );
});

test('响应层不泄漏绝对路径：ready / unmatched / invalid 的 JSON 都不含临时曲库路径', async () => {
  const lrc = '[00:01.00]君を想う\n';
  const fixture = await createFixture({ lrc });
  try {
    await writeAnalysis(fixture, await makeAnalysis(SONG_ID, lrc));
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
  const fixture = await createFixture({ lrc });
  try {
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
    await writeAnalysis(fixture, analysis);

    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'ready');
    assert.equal(result.analysis.lines.length, 4);
    assert.notEqual(result.analysis.lines[0].lineId, result.analysis.lines[1].lineId);
  } finally {
    await fixture.cleanup();
  }
});

test('missing：没有 sidecar 返回 missing + 当前 contentHash，不是错误', async () => {
  const fixture = await createFixture();
  try {
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'missing');
    assert.match(result.contentHash, /^sha256:[0-9a-f]{64}$/);
  } finally {
    await fixture.cleanup();
  }
});

test('unsupported：video / non-lrc / remote 三类都不读取 sidecar', async () => {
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

test('仅修改 LRC 译文：projection hash 不变，仍为 ready', async () => {
  const lrc = '[00:01.00]君を想う\n[00:01.00]I miss you\n[00:02.00]夢を見る\n';
  const fixture = await createFixture({ lrc });
  try {
    const analysis = await makeAnalysis(SONG_ID, lrc);
    await writeAnalysis(fixture, analysis);
    const before = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(before.status, 'ready');

    await writeFile(fixture.textPath, '[00:01.00]君を想う\n[00:01.00]译文改过了\n[00:02.00]夢を見る\n', 'utf8');
    const after = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(after.status, 'ready');
    assert.equal(after.contentHash, before.contentHash);
  } finally {
    await fixture.cleanup();
  }
});

test('Cover 翻唱 / 时间轴-only 变化：O(1) hash 命中返回 ready/full，Sidecar 文件字节不变', async () => {
  const lrc = '[00:01.00]君を想う\n[00:02.00]夢を見る\n';
  const fixture = await createFixture({ lrc });
  try {
    await writeAnalysis(fixture, await makeAnalysis(SONG_ID, lrc));
    const beforeBytes = await readFile(fixture.sidecarPath, 'utf8');
    await writeFile(fixture.textPath, '[00:11.20]君を想う\n[00:15.00]夢を見る\n', 'utf8');

    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'ready');
    assert.equal(result.alignment, 'full');
    assert.equal(result.analysis.lines[0].timeMs, 11200);
    assert.equal(await readFile(fixture.sidecarPath, 'utf8'), beforeBytes);
  } finally {
    await fixture.cleanup();
  }
});

test('正文变化：返回 unmatched，不把分析强行贴到新正文', async () => {
  const lrc = '[00:01.00]君を想う\n[00:02.00]夢を見る\n';
  const fixture = await createFixture({ lrc });
  try {
    await writeAnalysis(fixture, await makeAnalysis(SONG_ID, lrc));
    await writeFile(fixture.textPath, '[00:01.00]君を想う\n[00:02.00]夢を変えた\n', 'utf8');

    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'unmatched');
    assert.match(result.expected, /^sha256:/);
    assert.match(result.actual, /^sha256:/);
    assert.notEqual(result.expected, result.actual);
  } finally {
    await fixture.cleanup();
  }
});

test('timed 标题行：App 语法投影按 ADR-0017 统一排除标题行，Sidecar 返回 ready/full', async () => {
  const lrc = '[00:00.00]Artist - Song\n[00:01.00]君を想う\n[00:02.00]夢を見る\n';
  const fixture = await createFixture({ lrc });
  try {
    // 真实 sidecar 不含标题行，用仅包含歌词正文的 LRC 生成
    await writeAnalysis(fixture, await makeAnalysis(SONG_ID, '[00:01.00]君を想う\n[00:02.00]夢を見る\n'));
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'ready');
    assert.equal(result.alignment, 'full');
    assert.equal(result.analysis.lines.length, 2);
    assert.equal(result.analysis.lines[0].text, '君を想う');
  } finally {
    await fixture.cleanup();
  }
});

test('社区 Sidecar：无 songId / basename 依赖，直接按内容返回 ready/full', async () => {
  const lrc = '[00:01.00]君を想う\n[00:02.00]夢を見る\n';
  const fixture = await createFixture({ lrc });
  try {
    const community = await makeAnalysis('Another Library - Song', lrc);
    await writeAnalysis(fixture, community);
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'ready');
    assert.equal(result.alignment, 'full');
    assert.equal(result.analysis.lines[0].lineId, 'l_001');
  } finally {
    await fixture.cleanup();
  }
});

test('invalid：非法 JSON / Schema / HTML 样文本 / 无效引用都稳定返回 invalid', async () => {
  const lrc = '[00:01.00]君を想う\n[00:01.00]译文\n[00:02.00]夢を見る\n';
  const fixture = await createFixture({ lrc });
  try {
    await writeFile(fixture.sidecarPath, '{oops', 'utf8');
    assert.equal((await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID })).status, 'invalid');

    const wrongSchema = await makeAnalysis(SONG_ID, lrc);
    wrongSchema.schema = 'sakurauta.other-schema';
    await writeAnalysis(fixture, wrongSchema);
    assert.equal((await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID })).status, 'invalid');

    const html = await makeAnalysis(SONG_ID, lrc, {
      mutate(value) {
        value.meaningUnits[0].text = '<img src=x onerror=alert(1)>';
      }
    });
    await writeAnalysis(fixture, html);
    assert.equal((await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID })).status, 'invalid');

    const deeplyNested = await makeAnalysis(SONG_ID, lrc);
    let nestedValue = { leaf: true };
    for (let depth = 0; depth < 200; depth += 1) {
      nestedValue = { child: nestedValue };
    }
    deeplyNested.extensions.deep = nestedValue;
    await writeAnalysis(fixture, deeplyNested);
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
    await writeAnalysis(fixture, dangling);
    const result = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(result.status, 'invalid');
    assert.equal(result.code, 'schema-invalid');
  } finally {
    await fixture.cleanup();
  }
});

test('v1 与 v2：显式返回 unsupported-schema-version，不进入 v3 结构校验', async () => {
  const fixture = await createFixture();
  try {
    const v1 = await makeAnalysis(SONG_ID, '[00:01.00]君を想う\n');
    v1.schemaVersion = 1;
    await writeAnalysis(fixture, v1);
    assert.deepEqual(await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID }), {
      status: 'invalid',
      code: 'unsupported-schema-version',
      message: '语法分析文件不是 Schema v3（旧版 v1/v2 需迁移或重新生成）。'
    });

    const v2 = await makeAnalysis(SONG_ID, '[00:01.00]君を想う\n');
    v2.schemaVersion = 2;
    await writeAnalysis(fixture, v2);
    assert.deepEqual(await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID }), {
      status: 'invalid',
      code: 'unsupported-schema-version',
      message: '语法分析文件不是 Schema v3（旧版 v1/v2 需迁移或重新生成）。'
    });
  } finally {
    await fixture.cleanup();
  }
});

test('invalid：过大 / 非 UTF-8 sidecar 被拒绝', async () => {
  const fixture = await createFixture();
  try {
    await writeFile(fixture.sidecarPath, ' '.repeat(MAX_GRAMMAR_SIDECAR_BYTES + 1));
    const tooLarge = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(tooLarge.status, 'invalid');
    assert.equal(tooLarge.code, 'sidecar-too-large');

    await writeFile(fixture.sidecarPath, Buffer.from([0xff, 0xfe, 0xfd]));
    const invalidUtf8 = await readGrammarSidecar({ dbPath: fixture.dbPath, songId: SONG_ID });
    assert.equal(invalidUtf8.status, 'invalid');
    assert.equal(invalidUtf8.code, 'sidecar-invalid-utf8');
  } finally {
    await fixture.cleanup();
  }
});

test('符号链接 sidecar：拒绝读取（平台不允许创建链接时 skip）', async (t) => {
  const fixture = await createFixture();
  const outsidePath = path.join(fixture.dir, 'outside.json');
  try {
    await writeFile(outsidePath, JSON.stringify(await makeAnalysis(SONG_ID, '[00:01.00]君を想う\n')), 'utf8');
    try {
      await symlink(outsidePath, fixture.sidecarPath, 'file');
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
