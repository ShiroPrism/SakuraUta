import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { buildScopedAudioSongId } from '@okashi/core';
import { StubNlpAnalyzer } from '@okashi/nlp';
import { SqliteIndexer } from '../src/index.js';
import {
  hashLibraryRoot,
  normalizeScanArgs,
  normalizeSubtitleLanguageSuffix,
  pickPrimarySubtitle,
  scanLibrary,
  walkAndPair,
  type ScanOutcome
} from '../src/scanner.js';

/**
 * 视频 × 字幕的配对与入库单测（C1 prd R3 / R4 / AC4–AC5 的可离线部分）。
 *
 * 夹具全部在临时目录里现造，不碰 `resource/`（那两份真字幕只作**解析**夹具）。
 * 配对只看文件基名，与字幕内容无关，故这里的字幕内容用最小合成文本。
 */

const VIDEO_BASE = '[SweetSub&VCB-Studio] Oniichan ha Oshimai! [01][Ma10p_1080p][x265_flac_2ac3]';

const ASS_CONTENT = [
  '[Script Info]',
  'ScriptType: v4.00+',
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.00,0:00:02.00,Text - JP,,0,0,0,,日本語の行',
  'Dialogue: 0,0:00:01.00,0:00:02.00,Text - CN,,0,0,0,,中文字幕行',
  'Dialogue: 0,0:00:03.00,0:00:04.00,Text - JP,,0,0,0,,二行目の日本語',
  'Dialogue: 0,0:00:05.00,0:00:06.00,Sign,,0,0,0,,{\\pos(0,0)\\clip(m 0 0 1 1)}片头卡',
  ''
].join('\n');

const SRT_CONTENT = ['1', '00:00:01,000 --> 00:00:02,000', '日本語のみ', ''].join('\n');

async function makeTree(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'okashi-subtitle-pairing-'));
}

async function writeVideo(dir: string, base: string, subtitleNames: string[]): Promise<void> {
  await writeFile(path.join(dir, `${base}.mkv`), Buffer.from('dummy-video-bytes'));
  for (const subtitleName of subtitleNames) {
    const content = subtitleName.endsWith('.srt') ? SRT_CONTENT : ASS_CONTENT;
    await writeFile(path.join(dir, subtitleName), content, 'utf8');
  }
}

function countRows(dbPath: string, table: string, where = '1=1'): number {
  const db = new Database(dbPath);
  try {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number };
    return Number(row.n);
  } finally {
    db.close();
  }
}

function readRows<T>(dbPath: string, sql: string): T[] {
  const db = new Database(dbPath);
  try {
    return db.prepare(sql).all() as T[];
  } finally {
    db.close();
  }
}

test('normalizeSubtitleLanguageSuffix：只剥一层语言后缀', () => {
  assert.equal(normalizeSubtitleLanguageSuffix(`${VIDEO_BASE}.chs`.toLowerCase()), VIDEO_BASE.toLowerCase());
  assert.equal(normalizeSubtitleLanguageSuffix('show.ja'), 'show');
  assert.equal(normalizeSubtitleLanguageSuffix('show.5'), 'show.5', '序号后缀不是语言后缀');
  assert.equal(normalizeSubtitleLanguageSuffix('show'), 'show');
  assert.equal(normalizeSubtitleLanguageSuffix('dir/show.cht'), 'dir/show');
});

test('pickPrimarySubtitle：.ass > .srt；ja/jp > chs/sc/zh > cht/tc > 无后缀 > 其他', () => {
  assert.equal(pickPrimarySubtitle(['show.chs.ass', 'show.cht.ass']), 'show.chs.ass');
  assert.equal(pickPrimarySubtitle(['show.ass', 'show.srt']), 'show.ass');
  assert.equal(pickPrimarySubtitle(['show.srt', 'show.chs.ass']), 'show.chs.ass');
  assert.equal(pickPrimarySubtitle(['show.chs.ass', 'show.ja.ass']), 'show.ja.ass');
  assert.equal(pickPrimarySubtitle(['show.cht.ass', 'show.chs.ass']), 'show.chs.ass');
  assert.equal(pickPrimarySubtitle(['show.eng.ass', 'show.ass']), 'show.ass');
  assert.equal(pickPrimarySubtitle(['b/show.chs.ass', 'a/show.chs.ass']), 'a/show.chs.ass', '同优先级按字典序');
});

/**
 * 复合语言后缀（`.scjp.ass` = 简体+日语 / `.tcjp.ass` = 繁体+日语）：
 * 末位 token 只要是**语言码的组合**就整段剥掉。
 * 真实反例：`[DBD-Raws][…][01][1080P][BDRip][HEVC-10bit][FLAC].scjp.ass`（修复前配对成功 0 份）。
 */
test('normalizeSubtitleLanguageSuffix：复合语言后缀整体剥离，非语言 token 一律不剥', () => {
  assert.equal(normalizeSubtitleLanguageSuffix('show.scjp'), 'show');
  assert.equal(normalizeSubtitleLanguageSuffix('show.tcjp'), 'show');
  assert.equal(normalizeSubtitleLanguageSuffix('show.jpsc'), 'show', '反序组合同样成立');
  assert.equal(normalizeSubtitleLanguageSuffix('show.jpn'), 'show', 'jpn 不得被切成 jp + n');
  assert.equal(normalizeSubtitleLanguageSuffix('dir/show.scjp'), 'dir/show');

  assert.equal(normalizeSubtitleLanguageSuffix('show.01'), 'show.01', '序号后缀不是语言后缀');
  assert.equal(normalizeSubtitleLanguageSuffix('show.pv'), 'show.pv');
  assert.equal(normalizeSubtitleLanguageSuffix('show.720p'), 'show.720p');
  assert.equal(normalizeSubtitleLanguageSuffix('show.x265'), 'show.x265');
  assert.equal(normalizeSubtitleLanguageSuffix('show.scn'), 'show.scn', 'scn = sc + n，n 不是码');
  assert.equal(normalizeSubtitleLanguageSuffix('show.jap'), 'show.jap', 'jap = ja + p，p 不是码');

  assert.equal(normalizeSubtitleLanguageSuffix('show.ja.chs'), 'show.ja', '只剥一层，不递归');
});

test('pickPrimarySubtitle：复合后缀按语言优先级向量排序（ja > scjp > tcjp > 无后缀）', () => {
  assert.equal(pickPrimarySubtitle(['show.scjp.ass', 'show.tcjp.ass']), 'show.scjp.ass');
  assert.equal(pickPrimarySubtitle(['show.ja.ass', 'show.scjp.ass']), 'show.ja.ass');
  assert.equal(pickPrimarySubtitle(['show.scjp.ass', 'show.ass']), 'show.scjp.ass', '无后缀不得压过双语轨');
  assert.equal(
    pickPrimarySubtitle(['b/show.scjp.ass', 'a/show.tcjp.ass']),
    'b/show.scjp.ass',
    'scjp 胜 tcjp 由向量决定，与路径字典序无关'
  );
  assert.equal(pickPrimarySubtitle(['show.scjp.srt', 'show.cht.ass']), 'show.cht.ass', '.ass > .srt 仍优先于语言');

  // 完整优先级阶梯：ja > scjp > tcjp > chs > cht > 无后缀 > eng（ADR-0027 §4 的向量推广）
  const ladder = [
    'show.ja.ass',
    'show.scjp.ass',
    'show.tcjp.ass',
    'show.chs.ass',
    'show.cht.ass',
    'show.ass',
    'show.eng.ass'
  ];
  for (let index = 0; index + 1 < ladder.length; index += 1) {
    assert.equal(
      pickPrimarySubtitle([ladder[index + 1], ladder[index]]),
      ladder[index],
      `${ladder[index]} 应优先于 ${ladder[index + 1]}`
    );
  }
  // `jpn` 必须切成 ['jpn']（rank 0）而不是 ['jp','n']：后者切分失败会落成「无后缀」而输给 ja
  assert.equal(pickPrimarySubtitle(['a/show.jpn.ass', 'b/show.ja.ass']), 'a/show.jpn.ass', 'jpn 与 ja 同档，按字典序');
});

test('配对：scjp.ass + tcjp.ass + .mkv → 1 个候选、2 条字幕记录、首选 scjp', async () => {
  const COMPOUND_BASE = '[DBD-Raws][Oshi no Ko][01][1080P][BDRip][HEVC-10bit][FLAC]';
  const root = await makeTree();
  try {
    await writeVideo(root, COMPOUND_BASE, [`${COMPOUND_BASE}.tcjp.ass`, `${COMPOUND_BASE}.scjp.ass`]);

    const outcome = await scanLibrary({ audioDirs: [], lyricsDirs: [], videoDirs: [root] });
    assert.equal(outcome.songs.length, 1);
    assert.equal(outcome.songs[0].songId, `video:${COMPOUND_BASE}`);
    assert.equal(outcome.songs[0].mediaKind, 'video');
    assert.ok(outcome.songs[0].textPath.endsWith('.scjp.ass'), '首选是 scjp');

    assert.equal(outcome.subtitleFiles.length, 2);
    const primary = outcome.subtitleFiles.filter((source) => source.isPrimary);
    assert.equal(primary.length, 1);
    assert.equal(primary[0].langSuffix, 'scjp');
    assert.deepEqual(outcome.subtitleFiles.map((source) => source.langSuffix).sort(), ['scjp', 'tcjp']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('配对：chs.ass + cht.ass + .mkv → 1 个候选、首选 chs、落选 1 条', async () => {
  const root = await makeTree();
  try {
    await writeVideo(root, VIDEO_BASE, [`${VIDEO_BASE}.chs.ass`, `${VIDEO_BASE}.cht.ass`]);

    const outcome = await scanLibrary({ audioDirs: [], lyricsDirs: [], videoDirs: [root] });
    assert.equal(outcome.songs.length, 1);
    assert.equal(outcome.songs[0].mediaKind, 'video');
    assert.equal(outcome.songs[0].songId, `video:${VIDEO_BASE}`);
    assert.ok(outcome.songs[0].textPath.endsWith('.chs.ass'), '首选必须是 chs');
    assert.ok(outcome.songs[0].mediaPath.endsWith('.mkv'));

    assert.equal(outcome.subtitleFiles.length, 2);
    const primary = outcome.subtitleFiles.filter((source) => source.isPrimary);
    const nonPrimary = outcome.subtitleFiles.filter((source) => !source.isPrimary);
    assert.equal(primary.length, 1);
    assert.equal(nonPrimary.length, 1);
    assert.equal(primary[0].langSuffix, 'chs');
    assert.equal(primary[0].format, 'ass');
    assert.equal(nonPrimary[0].langSuffix, 'cht');
    assert.equal(primary[0].songId, `video:${VIDEO_BASE}`);
    assert.ok(primary[0].sizeBytes > 0, '首选字幕应从主 stat 带上 size');
    assert.ok(nonPrimary[0].sizeBytes > 0, '落选字幕也应探测到 size（诊断表用）');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('配对：只有 .srt → 首选它（无 .ass 时的降级）', async () => {
  const root = await makeTree();
  try {
    await writeVideo(root, VIDEO_BASE, [`${VIDEO_BASE}.srt`]);

    const outcome = await scanLibrary({ audioDirs: [], lyricsDirs: [], videoDirs: [root] });
    assert.equal(outcome.songs.length, 1);
    assert.ok(outcome.songs[0].textPath.endsWith('.srt'));
    assert.equal(outcome.subtitleFiles.length, 1);
    assert.equal(outcome.subtitleFiles[0].isPrimary, true);
    assert.equal(outcome.subtitleFiles[0].langSuffix, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('配对：字幕无视频 → 0 个候选（孤儿字幕丢弃）', async () => {
  const root = await makeTree();
  try {
    await writeFile(path.join(root, `${VIDEO_BASE}.chs.ass`), ASS_CONTENT, 'utf8');

    const outcome = await scanLibrary({ audioDirs: [], lyricsDirs: [], videoDirs: [root] });
    assert.equal(outcome.songs.length, 0);
    assert.equal(outcome.subtitleFiles.length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('配对：视频无字幕 → 0 个候选（没有可搜文本）', async () => {
  const root = await makeTree();
  try {
    await writeFile(path.join(root, `${VIDEO_BASE}.mkv`), Buffer.from('dummy-video-bytes'));

    const outcome = await scanLibrary({ audioDirs: [], lyricsDirs: [], videoDirs: [root] });
    assert.equal(outcome.songs.length, 0);
    assert.equal(outcome.subtitleFiles.length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('配对：视频根里同时有音频/LRC 时两组各自独立产出（video: 前缀不撞 songId）', async () => {
  const root = await makeTree();
  try {
    await writeVideo(root, VIDEO_BASE, [`${VIDEO_BASE}.chs.ass`]);
    await writeFile(path.join(root, 'song1.mp3'), Buffer.from('dummy-audio'));
    await writeFile(path.join(root, 'song1.lrc'), '[00:01.00]テスト\n', 'utf8');

    const outcome = await scanLibrary({
      audioDirs: [root],
      lyricsDirs: [root],
      videoDirs: [root]
    });
    assert.deepEqual(
      outcome.songs.map((song) => [song.songId, song.mediaKind]).sort(),
      [
        [buildScopedAudioSongId(hashLibraryRoot(root), 'song1'), 'audio'],
        [`video:${VIDEO_BASE}`, 'video']
      ].sort()
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('配对：不传 videoDirs 时扫描结果与改动前一致（音频零回归）', async () => {
  const root = await makeTree();
  try {
    await writeVideo(root, VIDEO_BASE, [`${VIDEO_BASE}.chs.ass`]);
    await writeFile(path.join(root, 'song1.mp3'), Buffer.from('dummy-audio'));
    await writeFile(path.join(root, 'song1.lrc'), '[00:01.00]テスト\n', 'utf8');

    const songs = await walkAndPair([root], [root]);
    assert.deepEqual(
      songs.map((song) => song.songId),
      [buildScopedAudioSongId(hashLibraryRoot(root), 'song1')]
    );

    const outcome = await scanLibrary({ audioDirs: [root], lyricsDirs: [root] });
    assert.equal(outcome.songs.length, 1);
    assert.deepEqual(outcome.subtitleFiles, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('normalizeScanArgs：videoDirs 缺省为空数组，显式传入时透传', () => {
  assert.deepEqual(normalizeScanArgs('/lib'), {
    audioDirs: ['/lib'],
    lyricsDirs: ['/lib'],
    videoDirs: [],
    subtitleDirs: []
  });
  assert.deepEqual(
    normalizeScanArgs({
      audioDirs: ['/a'],
      lyricsDirs: ['/l'],
      videoDirs: ['/v1', '  ', '/v2'],
      subtitleDirs: ['/s1', ' ', '/s2']
    }),
    {
      audioDirs: ['/a'],
      lyricsDirs: ['/l'],
      videoDirs: ['/v1', '/v2'],
      subtitleDirs: ['/s1', '/s2']
    }
  );
});

// ── 入库（R4）：只有 role='text' 的正文轨进 song_lyrics，译文轨零入库 ──

function makeVideoIndexer(dir: string, dbPath: string): SqliteIndexer {
  return new SqliteIndexer({
    dbPath,
    audioDirs: [dir],
    lyricsDirs: [dir],
    videoDirs: [dir],
    analyzer: new StubNlpAnalyzer()
  });
}

test('视频入库：只写正文轨、写 media_kind=video、落选字幕只进 song_subtitles', async () => {
  const root = await makeTree();
  const dbPath = path.join(root, 'test.sqlite');
  try {
    await writeVideo(root, VIDEO_BASE, [`${VIDEO_BASE}.chs.ass`, `${VIDEO_BASE}.srt`]);

    const indexer = makeVideoIndexer(root, dbPath);
    await indexer.rebuild();

    const songId = `video:${VIDEO_BASE}`;
    assert.equal(countRows(dbPath, 'song_state'), 1);
    assert.equal(countRows(dbPath, 'song_state', "media_kind = 'video'"), 1);
    assert.equal(countRows(dbPath, 'song_lyrics'), 2, 'ASS 里 2 条正文轨（Sign 卡被排除）');
    assert.equal(countRows(dbPath, 'song_lyrics', "media_kind = 'video'"), 2);

    const texts = readRows<{ original_text: string }>(
      dbPath,
      'SELECT original_text FROM song_lyrics ORDER BY timestamp'
    ).map((row) => row.original_text);
    assert.deepEqual(texts, ['日本語の行', '二行目の日本語']);
    assert.equal(countRows(dbPath, 'song_lyrics', "original_text LIKE '%中文字幕行%'"), 0, '译文轨不入库');

    const state = readRows<{ text_path: string; media_path: string }>(
      dbPath,
      'SELECT text_path, media_path FROM song_state'
    )[0];
    assert.ok(state.text_path.endsWith('.chs.ass'), 'text_path 存首选字幕');
    assert.ok(state.media_path.endsWith('.mkv'), 'media_path 存视频');

    const subtitleFiles = readRows<{ subtitle_path: string; is_primary: number; lang_suffix: string | null }>(
      dbPath,
      'SELECT subtitle_path, is_primary, lang_suffix FROM song_subtitles ORDER BY is_primary DESC, subtitle_path'
    );
    assert.equal(subtitleFiles.length, 2);
    assert.equal(subtitleFiles.filter((row) => row.is_primary === 1).length, 1);
    assert.equal(subtitleFiles.filter((row) => row.is_primary === 0).length, 1);
    assert.ok(subtitleFiles.find((row) => row.is_primary === 0)?.subtitle_path.endsWith('.srt'));

    // 字幕走的是同一条两阶段分词链（兜底 token）
    assert.ok(countRows(dbPath, 'lyric_tokens') > 0);
    assert.equal(countRows(dbPath, 'song_lyrics', `song_id = '${songId.replace(/'/g, "''")}'`), 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('UTF-16LE + Dial-CH + 同一事件双语：入库只留日文正文', async () => {
  const root = await makeTree();
  const dbPath = path.join(root, 'test.sqlite');
  const base = '[Test] UTF16 Bilingual';
  const ass = [
    '[Script Info]',
    'ScriptType: v4.00+',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize',
    'Style: Dial-JP,Arial,48',
    'Style: Dial-CH,Arial,48',
    'Style: *Default,Arial,48',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Dial-JP,,0,0,0,,日本語の行',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Dial-CH,,0,0,0,,中文字幕行',
    'Dialogue: 0,0:00:03.00,0:00:04.00,*Default,,0,0,0,,似たような毎日\\N{\\fn方正中倩简体}相似的每一天'
  ].join('\r\n');

  try {
    await writeFile(path.join(root, `${base}.mkv`), Buffer.from('dummy-video'));
    const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(ass, 'utf16le')]);
    await writeFile(path.join(root, `${base}.JPSC.ass`), utf16le);

    await makeVideoIndexer(root, dbPath).rebuild();

    const rows = readRows<{ original_text: string; end_sec: number | null }>(
      dbPath,
      'SELECT original_text, end_sec FROM song_lyrics ORDER BY timestamp'
    );
    assert.deepEqual(
      rows.map((row) => [row.original_text, row.end_sec]),
      [
        ['日本語の行', 2],
        ['似たような毎日', 4]
      ]
    );
    assert.equal(countRows(dbPath, 'song_lyrics', "original_text LIKE '%中文字幕行%'"), 0);
    assert.equal(countRows(dbPath, 'song_lyrics', "original_text LIKE '%相似的每一天%'"), 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/**
 * 字幕**自带**结束时间入库（ADR-0032）：它是"视频命中行只播一句"的地基。
 * 三面一起锁：字幕行写 end_sec、同时间戳正文轨合并后取 max、`.lrc` 行恒 NULL（不得伪造）。
 */
test('字幕自带结束时间入库：写 end_sec、同时间戳取 max、LRC 行恒 NULL（ADR-0032）', async () => {
  const root = await makeTree();
  const dbPath = path.join(root, 'test.sqlite');
  const MERGED_BASE = '[Test] Merged Text Track';
  const MERGED_ASS = [
    '[Script Info]',
    'ScriptType: v4.00+',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    // 同一 Start 的两条**正文轨**（同时说话）：上游解析器合并为一行、endTime 取 max。
    'Dialogue: 0,0:00:01.00,0:00:02.00,Text - JP,,0,0,0,,同時発話A',
    'Dialogue: 0,0:00:01.00,0:00:03.50,Text - JP,,0,0,0,,同時発話B',
    ''
  ].join('\n');

  try {
    await writeVideo(root, VIDEO_BASE, [`${VIDEO_BASE}.chs.ass`]);
    await writeFile(path.join(root, `${MERGED_BASE}.mkv`), Buffer.from('dummy-video-bytes'));
    await writeFile(path.join(root, `${MERGED_BASE}.ass`), MERGED_ASS, 'utf8');
    // 同树再放一首音频 + LRC：`.lrc` 格式没有结束时间 → 该列必须保持 NULL。
    await writeFile(path.join(root, 'song1.mp3'), Buffer.from('dummy-audio-bytes'));
    await writeFile(path.join(root, 'song1.lrc'), '[00:01.00]最初の行\n[00:02.50]二番目の行\n', 'utf8');

    await makeVideoIndexer(root, dbPath).rebuild();

    // ASS 夹具的正文轨：1.0→2.0、3.0→4.0（Sign 卡与译文轨不入库）
    const videoEnds = readRows<{ timestamp: number; end_sec: number | null }>(
      dbPath,
      `SELECT timestamp, end_sec FROM song_lyrics WHERE media_kind = 'video' AND song_id = 'video:${VIDEO_BASE}' ORDER BY timestamp`
    );
    assert.deepEqual(
      videoEnds.map((row) => [Number(row.timestamp), row.end_sec]),
      [
        [1, 2],
        [3, 4]
      ]
    );

    // 合并行：一行、endTime 取 max（3.5 而不是 2.0）
    const mergedRows = readRows<{ timestamp: number; original_text: string; end_sec: number | null }>(
      dbPath,
      `SELECT timestamp, original_text, end_sec FROM song_lyrics WHERE song_id = 'video:${MERGED_BASE}'`
    );
    assert.equal(mergedRows.length, 1, '同时间戳正文轨在入库前已合并为一行');
    assert.equal(Number(mergedRows[0].timestamp), 1);
    assert.equal(mergedRows[0].end_sec, 3.5);
    assert.equal(mergedRows[0].original_text, '同時発話A\n同時発話B');

    const audioEnds = readRows<{ end_sec: number | null }>(
      dbPath,
      "SELECT end_sec FROM song_lyrics WHERE media_kind = 'audio'"
    );
    assert.equal(audioEnds.length, 2);
    assert.ok(
      audioEnds.every((row) => row.end_sec === null),
      'LRC 行不得被写入结束时间（推断口径留在消费侧）'
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('视频增量：字幕 mtime 变化会重跑该条目，视频补齐后条目出现', async () => {
  const root = await makeTree();
  const dbPath = path.join(root, 'test.sqlite');
  try {
    const subtitlePath = path.join(root, `${VIDEO_BASE}.chs.ass`);
    await writeVideo(root, VIDEO_BASE, [`${VIDEO_BASE}.chs.ass`]);

    const indexer = makeVideoIndexer(root, dbPath);
    const first = await indexer.index();
    assert.equal(first.indexedSongs, 1);
    assert.equal(countRows(dbPath, 'song_lyrics'), 2);

    const second = await indexer.index();
    assert.equal(second.indexedSongs, 0, '未变化时应跳过');
    assert.equal(second.skippedSongs, 1);

    // 改字幕内容 + 钉一个新的 mtime → 必须重跑（R4.4）
    await writeFile(
      subtitlePath,
      `${ASS_CONTENT}Dialogue: 0,0:00:07.00,0:00:08.00,Text - JP,,0,0,0,,追加の行\n`,
      'utf8'
    );
    const now = new Date(Date.now() + 5000);
    await utimes(subtitlePath, now, now);
    const third = await indexer.index();
    assert.equal(third.indexedSongs, 1, '字幕变化应触发重索引');
    assert.equal(countRows(dbPath, 'song_lyrics'), 3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('视频删除：整条记录（song_state / song_lyrics / song_subtitles）一并移除', async () => {
  const root = await makeTree();
  const dbPath = path.join(root, 'test.sqlite');
  try {
    await writeVideo(root, VIDEO_BASE, [`${VIDEO_BASE}.chs.ass`, `${VIDEO_BASE}.cht.ass`]);
    const indexer = makeVideoIndexer(root, dbPath);
    await indexer.index();
    assert.equal(countRows(dbPath, 'song_state'), 1);
    assert.equal(countRows(dbPath, 'song_subtitles'), 2);

    await rm(path.join(root, `${VIDEO_BASE}.mkv`));
    const summary = await indexer.index();
    assert.equal(summary.removedSongs, 1);
    assert.equal(countRows(dbPath, 'song_state'), 0);
    assert.equal(countRows(dbPath, 'song_lyrics'), 0);
    assert.equal(countRows(dbPath, 'song_subtitles'), 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('子目录里的视频与字幕同样按相对路径配对并生成分层 songId', async () => {
  const root = await makeTree();
  try {
    const seasonDir = path.join(root, 'Season 1');
    await mkdir(seasonDir, { recursive: true });
    await writeVideo(seasonDir, VIDEO_BASE, [`${VIDEO_BASE}.chs.ass`]);

    const outcome: ScanOutcome = await scanLibrary({ audioDirs: [], lyricsDirs: [], videoDirs: [root] });
    assert.equal(outcome.songs.length, 1);
    assert.equal(outcome.songs[0].songId, `video:Season 1/${VIDEO_BASE}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('独立字幕文件夹：按相对基名配视频，视频根内无同名字幕也可以', async () => {
  const root = await makeTree();
  const videoRoot = path.join(root, 'videos');
  const subtitleRoot = path.join(root, 'subs');
  try {
    await mkdir(path.join(videoRoot, 'Show'), { recursive: true });
    await mkdir(path.join(subtitleRoot, 'Show'), { recursive: true });
    await writeFile(path.join(videoRoot, 'Show', '01.mkv'), Buffer.from('dummy-video'));
    await writeFile(path.join(subtitleRoot, 'Show', '01.ass'), ASS_CONTENT, 'utf8');

    const outcome = await scanLibrary({
      audioDirs: [],
      lyricsDirs: [],
      videoDirs: [videoRoot],
      subtitleDirs: [subtitleRoot]
    });
    assert.equal(outcome.songs.length, 1);
    assert.equal(outcome.songs[0].songId, 'video:Show/01');
    assert.equal(outcome.songs[0].textPath, path.join(subtitleRoot, 'Show', '01.ass'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('subtitleDirs 为空或未命中时，视频同目录字幕仍参与配对', async () => {
  const root = await makeTree();
  const videoRoot = path.join(root, 'videos');
  const emptySubtitleRoot = path.join(root, 'subs');
  try {
    await mkdir(videoRoot, { recursive: true });
    await mkdir(emptySubtitleRoot, { recursive: true });
    await writeVideo(videoRoot, VIDEO_BASE, [`${VIDEO_BASE}.ass`]);

    const empty = await scanLibrary({ audioDirs: [], lyricsDirs: [], videoDirs: [videoRoot] });
    assert.equal(empty.songs.length, 1);

    const unmatched = await scanLibrary({
      audioDirs: [],
      lyricsDirs: [],
      videoDirs: [videoRoot],
      subtitleDirs: [emptySubtitleRoot]
    });
    assert.equal(unmatched.songs.length, 1);
    assert.ok(unmatched.songs[0].textPath.endsWith('.ass'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('字幕来源优先级：显式 subtitleDirs 压过视频同目录的更高格式字幕', async () => {
  const root = await makeTree();
  const videoRoot = path.join(root, 'videos');
  const subtitleRoot = path.join(root, 'subs');
  try {
    await mkdir(videoRoot, { recursive: true });
    await mkdir(subtitleRoot, { recursive: true });
    await writeVideo(videoRoot, VIDEO_BASE, [`${VIDEO_BASE}.ass`]);
    await writeFile(path.join(subtitleRoot, `${VIDEO_BASE}.srt`), SRT_CONTENT, 'utf8');

    const outcome = await scanLibrary({
      audioDirs: [],
      lyricsDirs: [],
      videoDirs: [videoRoot],
      subtitleDirs: [subtitleRoot]
    });
    assert.equal(outcome.songs.length, 1);
    assert.ok(outcome.songs[0].textPath.endsWith(`${VIDEO_BASE}.srt`), '显式字幕根优先');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('嵌套字幕根：baseKey 相对最具体的字幕根计算', async () => {
  const root = await makeTree();
  const videoRoot = path.join(root, 'videos');
  const subtitleRoot = path.join(videoRoot, 'subs');
  try {
    await mkdir(path.join(videoRoot, 'Show'), { recursive: true });
    await mkdir(path.join(subtitleRoot, 'Show'), { recursive: true });
    await writeFile(path.join(videoRoot, 'Show', '01.mkv'), Buffer.from('dummy-video'));
    await writeFile(path.join(subtitleRoot, 'Show', '01.ass'), ASS_CONTENT, 'utf8');

    const outcome = await scanLibrary({
      audioDirs: [],
      lyricsDirs: [],
      videoDirs: [videoRoot],
      subtitleDirs: [subtitleRoot]
    });
    assert.equal(outcome.songs.length, 1);
    assert.ok(outcome.songs[0].textPath.endsWith(path.join('subs', 'Show', '01.ass')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('pickPrimarySubtitle 与视频/音频字幕入库支持 .vtt 且写 end_sec（ADR-0086）', async () => {
  assert.equal(pickPrimarySubtitle(['show.vtt', 'show.srt']), 'show.srt');
  assert.equal(pickPrimarySubtitle(['show.vtt', 'show.ass']), 'show.ass');
  assert.equal(pickPrimarySubtitle(['show.ja.vtt', 'show.chs.vtt']), 'show.ja.vtt');

  const root = await makeTree();
  const dbPath = path.join(root, 'test.sqlite');
  try {
    const vtt = ['WEBVTT', '', '00:01.000 --> 00:03.250', 'ささやき声', ''].join('\n');
    await writeFile(path.join(root, 'asmr01.wav'), Buffer.from('dummy-wav'));
    await writeFile(path.join(root, 'asmr01.wav.vtt'), vtt, 'utf8');
    await writeFile(path.join(root, 'clip01.mkv'), Buffer.from('dummy-mkv'));
    await writeFile(path.join(root, 'clip01.vtt'), vtt, 'utf8');

    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [root],
      lyricsDirs: [root],
      videoDirs: [root],
      analyzer: new StubNlpAnalyzer()
    });
    await indexer.rebuild();

    const audioSongId = buildScopedAudioSongId(hashLibraryRoot(root), 'asmr01');
    const audioRows = readRows<{ original_text: string; end_sec: number | null; media_kind: string }>(
      dbPath,
      `SELECT original_text, end_sec, media_kind FROM song_lyrics WHERE song_id = '${audioSongId}'`
    );
    assert.deepEqual(audioRows, [{ original_text: 'ささやき声', end_sec: 3.25, media_kind: 'audio' }]);

    const videoRows = readRows<{ original_text: string; end_sec: number | null; media_kind: string }>(
      dbPath,
      `SELECT original_text, end_sec, media_kind FROM song_lyrics WHERE song_id = 'video:clip01'`
    );
    assert.deepEqual(videoRows, [{ original_text: 'ささやき声', end_sec: 3.25, media_kind: 'video' }]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
