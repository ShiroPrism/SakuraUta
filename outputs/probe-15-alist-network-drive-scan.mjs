// probe-15：诊断 alist 网络挂载盘上的「视频 + 外挂字幕」为什么扫不到。
// 目的：分离三件事 —— ① 文件系统层（readdir / Dirent 类型 / stat）
//                        ② 扩展名白名单
//                        ③ 配对规则（基名剥离语言后缀后必须与视频基名完全相等）
import fsp from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
// 真实代码验收：走 packages/indexer 的产物，而不是本文件里复刻的同口径实现。
// （本文件 [0]–[4] 段是「文件系统层」诊断，[5] 段才是配对口径的真验收。）
import { scanLibrary } from '../packages/indexer/dist/scanner.js';

const ROOT = String.raw`Y:\夸克网盘\アニメ\[DBD-Raws][【我推的孩子】][01-11TV全集+特典映像][1080P][BDRip][HEVC-10bit][简繁日双语外挂][FLAC][MKV]`;

const VIDEO_EXT = new Set(['.mkv', '.mp4']);
const SUB_EXT = new Set(['.ass', '.srt']);
const SUB_LANG = new Set(['chs', 'cht', 'sc', 'tc', 'zh', 'ja', 'jp', 'jpn', 'chi', 'eng']);

function log(...args) {
  console.log(...args);
}

// 与 scanner.ts buildRelativeBaseKey / normalizeSubtitleLanguageSuffix 同口径
function relBaseKey(root, filePath, ext) {
  const rel = path.relative(root, filePath).split(path.sep).join('/');
  return rel.slice(0, -ext.length).toLowerCase().normalize('NFC');
}
function stripLangSuffix(baseKey) {
  const m = /\.([a-z0-9]+)$/.exec(baseKey);
  if (!m) return { key: baseKey, suffix: null };
  if (!SUB_LANG.has(m[1])) return { key: baseKey, suffix: null };
  return { key: baseKey.slice(0, -(m[1].length + 1)), suffix: m[1] };
}

async function main() {
  log('=== probe-15 alist 网络盘扫描诊断 ===');
  log('ROOT =', ROOT);
  log('');

  // ---- 0. 根目录 stat ----
  let t = performance.now();
  try {
    const st = await fsp.stat(ROOT);
    log(`[0] stat(ROOT)          OK  isDirectory=${st.isDirectory()}  用时 ${(performance.now() - t).toFixed(0)}ms`);
  } catch (err) {
    log(`[0] stat(ROOT)          失败 (${(performance.now() - t).toFixed(0)}ms)：${err.code} ${err.message}`);
    log('    → 根目录不可访问：扫描会把该根标为 unavailable 并整根跳过。');
    return;
  }

  // ---- 1. 递归遍历（与 walkRootSerially 同构：readdir withFileTypes + isDirectory/isFile）----
  const allFiles = [];
  const allDirs = [];
  const untyped = []; // 既不是 file 也不是 directory 的条目（网络盘经典症状）
  const readdirErrors = [];
  const statFailures = [];
  const tWalk = performance.now();
  let readdirCount = 0;

  async function walk(dir) {
    let entries;
    const t0 = performance.now();
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      readdirErrors.push({ dir, code: err.code, message: err.message, ms: performance.now() - t0 });
      return;
    }
    readdirCount += 1;
    const ms = performance.now() - t0;
    if (ms > 1000) {
      log(`    ⏱ readdir 慢 ${ms.toFixed(0)}ms : ${dir}`);
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        allDirs.push(full);
        await walk(full);
        continue;
      }
      if (entry.isFile()) {
        allFiles.push(full);
        continue;
      }
      untyped.push({ path: full, name: entry.name, isSymbolicLink: entry.isSymbolicLink() });
    }
  }

  await walk(ROOT);
  log('');
  log(`[1] 递归遍历完成，用时 ${(performance.now() - tWalk).toFixed(0)}ms，readdir 调用 ${readdirCount} 次`);
  log(`    目录 ${allDirs.length} 个 / 文件 ${allFiles.length} 个 / 无法判型 ${untyped.length} 个`);
  if (readdirErrors.length) {
    log(`    ⚠️ readdir 失败 ${readdirErrors.length} 处（每一处都会让整根被标记 unavailable，且熔断器计数 +1）：`);
    for (const e of readdirErrors.slice(0, 10)) {
      log(`       ${e.code} ${e.message}\n         ${e.dir}`);
    }
  }
  if (untyped.length) {
    log(`    ⚠️ 无法判型 ${untyped.length} 个 —— 这些条目会被 walkRootSerially 直接忽略（既不入目录也不入文件）：`);
    for (const u of untyped.slice(0, 10)) log(`       ${u.name}`);
  }
  log('');

  // ---- 2. 扩展名分布 ----
  const byExt = new Map();
  for (const f of allFiles) {
    const ext = path.extname(f).toLowerCase();
    byExt.set(ext, (byExt.get(ext) ?? 0) + 1);
  }
  log('[2] 扩展名分布（按数量）：');
  for (const [ext, n] of [...byExt.entries()].sort((a, b) => b[1] - a[1])) {
    log(`    ${(ext || '(无扩展名)').padEnd(12)} ${n}`);
  }
  const videos = allFiles.filter((f) => VIDEO_EXT.has(path.extname(f).toLowerCase()));
  const subs = allFiles.filter((f) => SUB_EXT.has(path.extname(f).toLowerCase()));
  log(`    → 白名单内视频 ${videos.length} 个；白名单内字幕 ${subs.length} 个`);
  const otherSubLike = allFiles.filter((f) => /\.(ass|srt)$/i.test(f) === false && /\.(ssa|vtt|sub|idx)$/i.test(f));
  if (otherSubLike.length) {
    log(`    ⚠️ 存在白名单外的字幕类文件 ${otherSubLike.length} 个（不会被收录）：`);
    for (const f of otherSubLike.slice(0, 5)) log(`       ${path.basename(f)}`);
  }
  log('');

  // ---- 3. 配对键对照 ----
  const videoKeys = new Map();
  for (const f of videos) {
    videoKeys.set(relBaseKey(ROOT, f, path.extname(f).toLowerCase()), f);
  }
  const subKeys = new Map();
  for (const f of subs) {
    subKeys.set(relBaseKey(ROOT, f, path.extname(f).toLowerCase()), f);
  }
  log('[3] 修复前口径的**复刻对照**（枚举白名单；预期 0 配对 —— 本 bug 的根因快照）：');
  log('    ⇒ 真实修复效果看 [5] 段（那里走 packages/indexer 的 scanLibrary，不是这里的复刻）');
  log(`    视频 ${videoKeys.size} 个键 / 字幕 ${subKeys.size} 个键`);
  let matched = 0;
  const orphanSubs = [];
  for (const [subKey, subPath] of subKeys) {
    const { key: videoKey, suffix } = stripLangSuffix(subKey);
    if (videoKeys.has(videoKey)) {
      matched += 1;
    } else {
      orphanSubs.push({ subKey, suffix, subPath });
    }
  }
  log(
    `    → 配对成功 ${matched} 份：配对失败 ${orphanSubs.length} 份（孤儿字幕会被直接丢弃，视频条目也就不存在 → 搜索搜不到）`
  );
  for (const o of orphanSubs.slice(0, 12)) {
    const videoKey = stripLangSuffix(o.subKey).key;
    log(`    ✗ 字幕: ${path.basename(o.subPath)}`);
    log(`        剥后缀(${o.suffix ?? '无'}) → ${videoKey}`);
    log(
      `        最近视频键        → ${[...videoKeys.keys()].find((k) => k.startsWith(videoKey.slice(0, 30))) ?? '(无)'}`
    );
  }
  // 视频侧完全没有字幕的
  const videoWithNoSub = [];
  for (const [vk, vp] of videoKeys) {
    const has = [...subKeys.keys()].some((sk) => stripLangSuffix(sk).key === vk);
    if (!has) videoWithNoSub.push(vp);
  }
  if (videoWithNoSub.length) {
    log(`    ⚠️ 没有任何字幕配上的视频 ${videoWithNoSub.length} 个（这类视频不会成为视频条目，搜不到）：`);
    for (const v of videoWithNoSub.slice(0, 8)) log(`       ${path.basename(v)}`);
  }
  log('');

  // ---- 4. stat 侧（慢盘/超时的直接证据）----
  log('[4] stat 抽样（网络盘最容易在这里超时；失败会让整根被标记 unavailable）：');
  const sample = [...videos.slice(0, 3), ...subs.slice(0, 3)];
  for (const f of sample) {
    const t1 = performance.now();
    try {
      const st = await fsp.stat(f);
      log(
        `    OK   ${(performance.now() - t1).toFixed(0).padStart(6)}ms  ${st.size.toString().padStart(12)}  ${path.basename(f)}`
      );
    } catch (err) {
      statFailures.push(f);
      log(
        `    FAIL ${(performance.now() - t1).toFixed(0).padStart(6)}ms  ${err.code}: ${err.message}  ${path.basename(f)}`
      );
    }
  }
  log('');

  // ---- 5. 真实代码验收：scanLibrary（不是本文件里复刻的口径）----
  log('[5] 真实代码验收 —— scanLibrary({videoDirs:[ROOT]})：');
  const outcome = await scanLibrary({ audioDirs: [], lyricsDirs: [], videoDirs: [ROOT] });
  const videoSongs = outcome.songs.filter((song) => song.mediaKind === 'video');
  const primarySubs = outcome.subtitleFiles.filter((source) => source.isPrimary);
  log(`    视频条目 songs          : ${videoSongs.length}`);
  log(`    song_subtitles 记录     : ${outcome.subtitleFiles.length}（首选 ${primarySubs.length}）`);
  log(`    不可用根 unavailableDirs: ${outcome.unavailableDirs.length}`);
  log('    首选字幕明细：');
  for (const source of primarySubs.slice(0, 14)) {
    log(`      [${source.langSuffix ?? '无'}] ${path.basename(source.subtitlePath)}`);
  }
  if (primarySubs.length > 14) {
    log(`      … 共 ${primarySubs.length} 条`);
  }

  // ---- 判定：本探针的 PASS 条件（用于「旧行为对拍」时确认它会变红）----
  const EXPECTED_EPISODES = 11;
  const EXPECTED_SUBTITLES = 22;
  const checks = [
    ['有字幕的视频条目 = 11 集', videoSongs.length === EXPECTED_EPISODES, videoSongs.length],
    ['song_subtitles = 22 份', outcome.subtitleFiles.length === EXPECTED_SUBTITLES, outcome.subtitleFiles.length],
    ['每集都有且只有 1 份首选', primarySubs.length === EXPECTED_EPISODES, primarySubs.length],
    ['不可用根为 0', outcome.unavailableDirs.length === 0, outcome.unavailableDirs.length],
    [
      '复合后缀被识别为语言后缀',
      primarySubs.some((s) => s.langSuffix === 'scjp'),
      primarySubs.map((s) => s.langSuffix).join(',')
    ]
  ];

  // ---- 6. 结论 ----
  log('');
  log('=== 结论速览 ===');
  log(`    根可读            : yes`);
  log(`    readdir 失败      : ${readdirErrors.length}`);
  log(`    无法判型条目      : ${untyped.length}`);
  log(`    白名单视频发现    : ${videos.length}`);
  log(`    白名单字幕发现    : ${subs.length}`);
  log(`    不可用根          : ${outcome.unavailableDirs.length}`);
  log(`    stat 失败         : ${statFailures.length}`);
  log('');
  log('=== 探针判定（真实代码 scanLibrary）===');
  let allPass = true;
  for (const [label, ok, actual] of checks) {
    if (!ok) {
      allPass = false;
    }
    log(`    ${ok ? 'PASS' : 'FAIL'}  ${label}  (实际 ${actual})`);
  }
  log('');
  log(`allPass: ${allPass}`);
  process.exitCode = allPass ? 0 : 1;
}

main().catch((err) => {
  console.error('probe-15 崩溃：', err);
  process.exitCode = 1;
});
