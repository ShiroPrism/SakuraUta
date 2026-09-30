#!/usr/bin/env node
/**
 * 视频 ↔ 外挂字幕「配对 + 首选」检查（参数化、环境无关）。
 *
 * 用途：改动 `packages/indexer/src/scanner.ts` 的字幕配对 / 首选排序后，验证
 * 「视频 + 外挂字幕」能配成条目、首选字幕选对、且没有把根标成不可用。
 *
 * 用法：
 *   node tests/video-subtitle-pairing-check.mjs                # 合成夹具模式（默认，任何机器都能跑）
 *   node tests/video-subtitle-pairing-check.mjs --root <dir>   # 真实视频根模式
 *   node tests/video-subtitle-pairing-check.mjs --help
 *
 * 退出码：0 全过 / 1 断言失败 / 2 用法错误或前置条件缺失。
 *
 * 前置：走的是 `packages/indexer/dist/scanner.js` 的真实代码（包间解析约定见 AGENTS.md），
 *       需先 `pnpm --filter @okashi/indexer build`；缺 dist 会明确报错并以 2 退出，不静默通过。
 *
 * 刻意不做：① 不复刻「修复前口径」做对拍 —— 那是一次性取证，方法与结论见 change-log/0.32.3.md；
 *           ② 不写任何绝对路径 —— 真实数据只能经 `--root` 传入。
 */
import { existsSync } from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST_SCANNER_URL = new URL('../packages/indexer/dist/scanner.js', import.meta.url);
const DIST_SCANNER = fileURLToPath(DIST_SCANNER_URL);

/** 合成夹具的基名：刻意用真实发布形态（中文全角括号 + 方括号 + 复合语言后缀）。 */
const FIXTURE_BASE = '[DBD-Raws][【我推的孩子】][01][1080P][BDRip][HEVC-10bit][FLAC]';
/** 最小合法 ASS 片段；配对只看文件名，内容不参与断言。 */
const MINIMAL_ASS = [
  '[Script Info]',
  'ScriptType: v4.00+',
  '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
  'Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1',
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,合成夹具字幕',
  ''
].join('\n');

const USAGE = `用法：
  node tests/video-subtitle-pairing-check.mjs                # 合成夹具模式（默认，环境无关）
  node tests/video-subtitle-pairing-check.mjs --root <dir>   # 真实视频根模式
  node tests/video-subtitle-pairing-check.mjs --help

退出码：0 全过 / 1 断言失败 / 2 用法错误或前置条件缺失。

说明：
  · 合成夹具模式在 mkdtemp 下现造 1 个 .mkv + 同名 .scjp.ass + 同名 .tcjp.ass，
    跑完即清理，不依赖任何固定路径。
  · 真实视频根模式对 --root 跑同一套断言；根不可读时明确报错并以 2 退出。
  · 需先 pnpm --filter @okashi/indexer build（脚本走 packages/indexer/dist/scanner.js）。`;

class UsageError extends Error {}

/**
 * 真实根前置预检的等待上限。完全离线的网络盘挂在 `stat` 上时**既不报错也不返回**
 * （本机 `Y:` alist 盘即如此），没有上限就只能等外部把它杀掉 —— 那就成了"静默不通过"。
 */
const PREFLIGHT_TIMEOUT_MS = 20_000;

/** 最小参数解析：只认 `--root <path>` / `--root=<path>` / `--help`（不引第三方依赖）。 */
function parseArgs(argv) {
  const options = { root: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--root') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new UsageError('--root 需要一个目录参数');
      }
      options.root = value;
      index += 1;
      continue;
    }
    if (arg.startsWith('--root=')) {
      const value = arg.slice('--root='.length);
      if (value === '') {
        throw new UsageError('--root= 后面要跟目录路径');
      }
      options.root = value;
      continue;
    }
    throw new UsageError(`未知参数：${arg}`);
  }
  return options;
}

const checks = [];

function check(label, passed, actual) {
  checks.push({ label, passed, actual });
}

function finish() {
  let allPass = true;
  for (const { label, passed, actual } of checks) {
    if (!passed) {
      allPass = false;
    }
    console.log(`${passed ? 'PASS' : 'FAIL'}  ${label}${actual === undefined ? '' : `  (实际 ${actual})`}`);
  }
  console.log('');
  console.log(`allPass: ${allPass}`);
  process.exitCode = allPass ? 0 : 1;
}

/** 合成夹具：mkdtemp 下现造一个「1 视频 + 2 字幕（scjp / tcjp）」的视频根。 */
async function createFixtureRoot() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'okashi-subtitle-pairing-'));
  await fsp.writeFile(path.join(root, `${FIXTURE_BASE}.mkv`), '');
  await fsp.writeFile(path.join(root, `${FIXTURE_BASE}.scjp.ass`), MINIMAL_ASS);
  await fsp.writeFile(path.join(root, `${FIXTURE_BASE}.tcjp.ass`), MINIMAL_ASS);
  return root;
}

/** 两种模式共用的断言：不可用根为空、条目齐全、每集恰 1 份首选字幕。 */
function assertPairing(outcome, { minSongs }) {
  check(
    `unavailableDirs 为空`,
    outcome.unavailableDirs.length === 0,
    outcome.unavailableDirs.length === 0 ? '[]' : outcome.unavailableDirs.join(', ')
  );
  check(`视频条目数 ≥ ${minSongs}`, outcome.songs.length >= minSongs, outcome.songs.length);
  check(
    '全部条目都是视频条目',
    outcome.songs.every((song) => song.mediaKind === 'video'),
    outcome.songs.map((song) => song.mediaKind).join(',') || '(无条目)'
  );

  const primaryCounts = new Map();
  for (const source of outcome.subtitleFiles) {
    if (source.isPrimary) {
      primaryCounts.set(source.songId, (primaryCounts.get(source.songId) ?? 0) + 1);
    }
  }
  const wrongPrimaryCounts = outcome.songs.filter((song) => primaryCounts.get(song.songId) !== 1);
  check(
    '每个条目恰有 1 份首选字幕',
    wrongPrimaryCounts.length === 0,
    wrongPrimaryCounts.length === 0
      ? '全部 1 份'
      : wrongPrimaryCounts.map((song) => `${song.songId}=${primaryCounts.get(song.songId) ?? 0}`).join(', ')
  );
}

/** 合成夹具模式：断言可以精确到「名字形态 → 配对结果」的每一步。 */
function assertSyntheticPairing(outcome) {
  const expectedSongId = `video:${FIXTURE_BASE}`;
  const primaries = outcome.subtitleFiles.filter((source) => source.isPrimary);

  check('songs.length === 1', outcome.songs.length === 1, outcome.songs.length);
  check('songs[0].mediaKind === "video"', outcome.songs[0]?.mediaKind === 'video', outcome.songs[0]?.mediaKind);
  check(
    `songs[0].songId === "${expectedSongId}"`,
    outcome.songs[0]?.songId === expectedSongId,
    `"${outcome.songs[0]?.songId ?? ''}"`
  );
  check('subtitleFiles.length === 2', outcome.subtitleFiles.length === 2, outcome.subtitleFiles.length);
  check('首选字幕恰 1 条', primaries.length === 1, primaries.length);
  check(
    '首选字幕以 .scjp.ass 结尾',
    (primaries[0]?.subtitlePath ?? '').endsWith('.scjp.ass'),
    primaries[0] ? path.basename(primaries[0].subtitlePath) : '(无首选)'
  );
  const suffixes = outcome.subtitleFiles.map((source) => source.langSuffix).sort();
  check(
    'langSuffix 集合为 {scjp, tcjp}',
    suffixes.length === 2 && suffixes[0] === 'scjp' && suffixes[1] === 'tcjp',
    `{${suffixes.join(', ')}}`
  );
}

/** 真实根前置预检：能读到目录条目才算「可读」；超时也按不可读取（见 PREFLIGHT_TIMEOUT_MS）。 */
async function preflightRoot(root) {
  let timer;
  try {
    await Promise.race([
      (async () => {
        const stats = await fsp.stat(root);
        if (!stats.isDirectory()) {
          throw new Error('不是目录');
        }
        await fsp.readdir(root);
      })(),
      new Promise((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`等待 ${PREFLIGHT_TIMEOUT_MS / 1000}s 无响应（离线的网络盘？）`)),
          PREFLIGHT_TIMEOUT_MS
        );
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return; // exit 0
  }

  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`用法错误：${error.message}`);
      console.error('');
      console.error(USAGE);
      process.exitCode = 2;
      return;
    }
    throw error;
  }

  if (!existsSync(DIST_SCANNER)) {
    console.error(`缺少构建产物：${DIST_SCANNER}`);
    console.error('请先运行 pnpm --filter @okashi/indexer build');
    process.exitCode = 2;
    return;
  }
  // 静态 import 会被 ESM 提前解析 —— dist 缺失时它先崩（错误信息与退出码都不是这里要的），
  // 所以前置探测之后才动态等价加载：
  //   import { scanLibrary } from '../packages/indexer/dist/scanner.js';
  const { scanLibrary } = await import(DIST_SCANNER_URL.href);

  let root = options.root;
  let synthetic = false;
  if (root === null) {
    root = await createFixtureRoot();
    synthetic = true;
  } else {
    // 真实模式：根不可读必须明确报错（exit 2），不得静默通过。
    try {
      await preflightRoot(root);
    } catch (error) {
      console.error(`根不可读：${root}（${error.message}）`);
      // 预检超时时那次 stat 仍挂在事件循环里（离线网络盘），所以硬退出而不是只设 exitCode。
      process.exit(2);
    }
  }

  try {
    if (synthetic) {
      console.log(`mode: synthetic — 已用合成夹具验证（${root}）`);
    } else {
      console.log(`mode: real-root — 已用真实视频根验证（${root}）`);
    }
    console.log('');

    const outcome = await scanLibrary({ audioDirs: [], lyricsDirs: [], videoDirs: [root] });

    if (synthetic) {
      assertSyntheticPairing(outcome);
    }
    assertPairing(outcome, { minSongs: 1 });
    if (!synthetic) {
      console.log(`信息：本轮视频条目 ${outcome.songs.length} 个、字幕记录 ${outcome.subtitleFiles.length} 条`);
      for (const source of outcome.subtitleFiles.filter((item) => item.isPrimary)) {
        console.log(`  [${source.langSuffix ?? '无后缀'}] ${path.basename(source.subtitlePath)}`);
      }
      console.log('');
    }

    finish();
  } finally {
    if (synthetic) {
      await fsp.rm(root, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  console.error('检查脚本崩溃：', error);
  process.exitCode = 1;
});
