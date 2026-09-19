/**
 * 批次 A 实证脚本（只读，不改任何库）：在真实数据上跑通本批次改动的两处代码路径。
 *
 * 覆盖：
 *   1. scanLibrary（含 `StatJob.jobKind` 的构造与消费）→ 对 F:\music\jp + D:\temp 真跑一次阶段一
 *   2. media_kind 取值域断言（`isMediaKind`）→ 对 data/okashi.sqlite 的全部取值
 *
 * 刻意不碰 data/okashi.sqlite（只读打开），也不做任何写入 / DDL。
 * 注意：字段名仍是 `lrcPath` / `audioPath` —— 改名属于批次 B（ADR-0030 §2），本脚本**故意**用旧名，
 * 这样批次 B 改名后本脚本必须同步更新，形同一次天然的键位检查。
 * 用法：node outputs/verify-batch-a.mjs
 */

import Database from 'better-sqlite3';
import { isMediaKind, MEDIA_KINDS } from '../packages/core/dist/index.js';
import { scanLibrary } from '../packages/indexer/dist/scanner.js';

const DB = 'data/okashi.sqlite';
const AUDIO_DIR = 'F:\\music\\jp';
const VIDEO_DIR = 'D:\\temp';

console.log('=== 1. media_kind 取值域（读真实库，只读）===');
const db = new Database(DB, { readonly: true });
const kinds = db
  .prepare('SELECT media_kind, COUNT(*) AS c FROM song_state GROUP BY media_kind ORDER BY media_kind')
  .all();
let bad = 0;
for (const row of kinds) {
  const ok = isMediaKind(row.media_kind);
  if (!ok) bad += 1;
  console.log(`  ${JSON.stringify(row.media_kind)} × ${row.c} → isMediaKind=${ok}`);
}
console.log(`  合法取值集合 = ${MEDIA_KINDS.join(' / ')}；非法取值 ${bad} 个`);
const nullKinds = db.prepare('SELECT COUNT(*) AS c FROM song_state WHERE media_kind IS NULL').get().c;
console.log(`  media_kind IS NULL 行数 = ${nullKinds}（NOT NULL 列，应为 0）`);
db.close();

console.log('\n=== 2. scanLibrary 实跑（阶段一：遍历 → 配对 → stat；不写库）===');
const started = Date.now();
const outcome = await scanLibrary({
  audioDirs: [AUDIO_DIR],
  lyricsDirs: [AUDIO_DIR],
  videoDirs: [VIDEO_DIR]
});
const elapsed = ((Date.now() - started) / 1000).toFixed(1);

const audioSongs = outcome.songs.filter((s) => s.mediaKind === 'audio');
const videoSongs = outcome.songs.filter((s) => s.mediaKind === 'video');
console.log(`  含 mediaKind 的歌曲 = ${outcome.songs.length}`);
console.log(`    audio = ${audioSongs.length}`);
console.log(`    video = ${videoSongs.length}   ← 期望 11（第 08 集 .ass 与 [v2].mp4 基名不同，天然不配对）`);
console.log(`  subtitleSources（本轮字幕源，含落选者）= ${outcome.subtitleSources.length}`);
console.log(`  不可用根 = ${outcome.unavailableDirs.length}`);
console.log(`  scan.ts = ${elapsed}s`);

const orphanCheck = videoSongs.filter((s) => !s.lrcPath || !s.audioPath);
console.log(`  video 条目里 lrcPath/audioPath 为空的 = ${orphanCheck.length}（应为 0）`);
console.log(`  样例 video 条目：${videoSongs[0]?.songId ?? '(无)'}`);
console.log(`    lrcPath   = ${videoSongs[0]?.lrcPath ?? ''}   ← 视频条目下存的是字幕`);
console.log(`    audioPath = ${videoSongs[0]?.audioPath ?? ''}   ← 视频条目下存的是视频`);

const fail = bad > 0 || nullKinds > 0 || orphanCheck.length > 0 || videoSongs.length !== 11;
console.log(`\n结果：${fail ? '❌ 有断言不满足' : '✅ 全部断言满足'}`);
process.exit(fail ? 1 : 0);
