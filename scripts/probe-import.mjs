#!/usr/bin/env node
/**
 * 实网冒烟探针：外部歌单导入（@okashi/music-import，ADR-0041）。
 *
 * 默认 dry-run：解析 URL/ID → 拉取歌单 → 逐曲「取源 + 歌词探测」，**不写任何文件**。
 * `--out <dir>` 模式下才下载音频并写 `.lrc` 到指定目录（请用一个临时目录，探针不负责清理）。
 *
 * 用法：
 *   pnpm probe:import -- --url "https://music.163.com/playlist?id=..." [--limit 3] [--out <dir>]
 *   node scripts/probe-import.mjs --url <歌单链接或 ID> --limit 3
 *
 * 前置：先 `pnpm --filter @okashi/music-import build`（从 dist 导入）。
 *
 * ⚠️ 依赖真实网络与第三方逆向接口，环境相关 —— 归 scripts/ 而非 tests/。
 * 退出码：0 成功 / 1 参数或运行失败。
 */
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_URL = new URL('../packages/music-import/dist/index.js', import.meta.url);
const MODULE_PATH = fileURLToPath(MODULE_URL);

if (!existsSync(MODULE_PATH)) {
  console.error(`✖ 找不到构建产物：${MODULE_PATH}`);
  console.error('  请先运行：pnpm --filter @okashi/music-import build');
  process.exit(1);
}

const mod = await import(MODULE_URL.href);

const argv = process.argv.slice(2);
const flag = (name, fallback = undefined) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : fallback;
};

const url = flag('--url');
const outDir = flag('--out');
const limitRaw = flag('--limit', '3');

if (!url) {
  console.error('✖ 缺少 --url <歌单链接或 ID>');
  console.error('  用法：node scripts/probe-import.mjs --url <歌单链接或 ID> [--limit 3] [--out <dir>]');
  process.exit(1);
}

const limit = Number(limitRaw);
if (!Number.isFinite(limit) || limit < 1) {
  console.error(`✖ --limit 必须是正整数：${limitRaw}`);
  process.exit(1);
}

/** 探测单曲歌词链（粗粒度：原平台 → LRCLIB），返回人类可读结论。 */
async function probeLyrics(meting, lrclib, track) {
  try {
    const payload = await meting.lyric(track.lyricId ?? track.id, track.platform);
    if (payload.lyric && payload.lyric.trim()) {
      return `平台(${track.platform}${payload.tlyric && payload.tlyric.trim() ? '+译文' : ''})`;
    }
  } catch (error) {
    // 回落 LRCLIB
    void error;
  }
  try {
    const lrc = await lrclib.findLyrics({ title: track.title, artists: track.artists, durationMs: track.durationMs });
    if (lrc && lrc.trim()) return 'LRCLIB';
  } catch (error) {
    return `LRCLIB 失败：${error instanceof Error ? error.message : String(error)}`;
  }
  return '无';
}

async function main() {
  const playlistId = mod.parsePlaylistId(url);
  const meting = mod.createMetingClient();
  const lrclib = mod.createLrclibClient();

  console.log(`→ 解析歌单 ID：${playlistId}`);
  const playlist = await meting.playlist(playlistId);
  const tracks = playlist.tracks.slice(0, limit);

  console.log(`→ 歌单：${playlist.name}（平台=${playlist.platform}, id=${playlist.id}）`);
  console.log(`→ 曲目总数：${playlist.tracks.length}，本轮处理前 ${tracks.length} 首`);
  console.log(`→ 模式：${outDir ? `下载落盘到 ${path.resolve(process.cwd(), outDir)}` : 'dry-run（不写任何文件）'}\n`);

  if (!outDir) {
    for (const [index, track] of tracks.entries()) {
      let sourceText;
      try {
        const source = await mod.resolveTrackSource(track, meting);
        sourceText =
          source.resolvedFrom === track.platform ? `主平台(${source.resolvedFrom})` : `换源 → ${source.resolvedFrom}`;
      } catch (error) {
        sourceText = `失败：${error instanceof Error ? error.message : String(error)}`;
      }
      const lyricText = await probeLyrics(meting, lrclib, track);
      const playable = track.playable ? '' : `  [平台置灰: ${track.unplayableReason ?? 'unknown'}]`;
      console.log(
        `[${index + 1}] ${track.artists.join('、') || 'Unknown'} - ${track.title}${playable}\n` +
          `    取源: ${sourceText}\n` +
          `    歌词: ${lyricText}`
      );
    }
    console.log('\n✔ dry-run 完成：未写任何文件。');
    return;
  }

  const targetDir = path.resolve(process.cwd(), outDir);
  await mkdir(targetDir, { recursive: true });

  const result = await mod.runImport(
    { meting, lrclib, audioRoot: targetDir, lyricsRoot: targetDir },
    { ...playlist, tracks },
    {
      onProgress: (progress) => {
        if (progress.state === 'running' && progress.currentTitle) {
          console.log(`  … ${progress.currentTitle}`);
        }
      }
    }
  );

  console.log(`\n→ 结果：state=${result.state} 成功=${result.succeeded} 跳过=${result.skipped} 失败=${result.failed}`);
  for (const row of result.results) {
    const label = `${row.track.artists.join('、') || 'Unknown'} - ${row.track.title}`;
    if (row.outcome === 'imported') {
      console.log(`  ✔ ${label} → ${row.targetPath}`);
    } else if (row.outcome === 'skipped') {
      console.log(`  ⏭ ${label}（目标音频已存在）`);
    } else {
      console.log(`  ✖ ${label} → ${row.reason ?? '未知原因'}`);
    }
  }
  if (result.state === 'failed') {
    console.error(`✖ 任务级失败：${result.error ?? '未知'}`);
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  console.error(`✖ 探针失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
