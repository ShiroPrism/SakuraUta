/**
 * Build kanji variant tables (ADR-0009).
 *
 * Outputs（静态资产，git 受管；消费方 packages/jp-nlp/src/kanji-variants.ts）:
 *   assets/kanji-variants/kanji-variants-trad-simp.json  — 繁→简 chars + words(≤2字)，源自 CC-CEDICT 源文本
 *   assets/kanji-variants/kanji-variants-kyushin.json    — 新字体↔旧字体，源自文化庁《常用漢字表》
 *
 * Sources:
 *   - CC-CEDICT (CC BY-SA, https://cc-cedict.org/) 源文本：
 *     https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz
 *     缓存于 data/dicts-cache/（动态缓存，gitignore），sha256 pin；缺失时自动下载。
 *   - 新↔旧字体表（assets/kanji-variants/sources/，vendored）：
 *     dahlia/shinjitai-table 抓取的文化庁常用漢字表对照（新字体 2136 字，其中 362 字有旧字体对应）。
 *
 * Usage: node scripts/build-kanji-map.mjs
 */

import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import https from 'node:https';
import { pipeline } from 'node:stream/promises';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const cacheDir = path.join(repoRoot, 'data', 'dicts-cache');
const assetsDir = path.join(repoRoot, 'assets', 'kanji-variants');

const CEDICT_URL = 'https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz';
const CEDICT_FILE = path.join(cacheDir, 'cedict_1_0_ts_utf-8_mdbg.txt.gz');
/** 快照 pin（CC-CEDICT 持续更新；更新快照需同时替换此值）。 */
const CEDICT_SHA256 = 'd722c784cab3b3b346d09672aab46533f95e0e0c163d6040854ef76ca8e9504a';

function sha256File(filePath) {
  return createHash('sha256')
    .update(new Uint8Array(readFileSync(filePath)))
    .digest('hex');
}

async function downloadFile(url, dest, redirects = 0) {
  if (redirects > 5) {
    throw new Error(`Too many redirects for ${url}`);
  }
  await new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { 'User-Agent': 'okashi-build-kanji-map' } }, (response) => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
        response.resume();
        resolve(downloadFile(response.headers.location, dest, redirects + 1));
        return;
      }
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`HTTP ${response.statusCode} for ${url}`));
        return;
      }
      pipeline(response, createWriteStream(dest)).then(resolve).catch(reject);
    });
    request.on('error', reject);
  });
}

async function ensureCedict() {
  await mkdir(cacheDir, { recursive: true });
  if (!existsSync(CEDICT_FILE)) {
    console.log(`[build-kanji-map] downloading ${CEDICT_URL} ...`);
    const partial = `${CEDICT_FILE}.part`;
    await downloadFile(CEDICT_URL, partial);
    await rename(partial, CEDICT_FILE);
  }
  const actual = sha256File(CEDICT_FILE);
  if (actual !== CEDICT_SHA256) {
    throw new Error(
      `[build-kanji-map] CC-CEDICT sha256 mismatch!\n  pinned ${CEDICT_SHA256}\n  actual ${actual}\n如为有意更新快照，请替换脚本内 CEDICT_SHA256。`
    );
  }
  return gunzipSync(readFileSync(CEDICT_FILE)).toString('utf8');
}

function buildTradSimp(cedictText) {
  const chars = new Map();
  const words = new Map();
  for (const line of cedictText.split('\n')) {
    if (!line || line.startsWith('#')) {
      continue;
    }
    const match = line.match(/^(\S+)\s+(\S+)\s+\[/);
    if (!match) {
      continue;
    }
    const [, trad, simp] = match;
    if (trad === simp) {
      continue;
    }
    if (trad.length === 1 && simp.length === 1) {
      if (!chars.has(trad)) {
        chars.set(trad, simp);
      }
    } else if (trad.length <= 2 && simp.length <= 2) {
      // 词级对照只收 ≤2 字：搜索查询以 1-2 字词为主，控制数据体积（~39k 条）
      if (!words.has(trad)) {
        words.set(trad, simp);
      }
    }
  }
  return {
    chars: Object.fromEntries(chars),
    words: Object.fromEntries(words)
  };
}

function normalizePairValue(value) {
  if (!value) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function buildKyushin() {
  const shinjitai = JSON.parse(readFileSync(path.join(assetsDir, 'sources', 'shinjitai.json'), 'utf8'));
  const kyujitai = JSON.parse(readFileSync(path.join(assetsDir, 'sources', 'kyujitai.json'), 'utf8'));

  const newToOld = {};
  for (const [shin, kyuList] of Object.entries(shinjitai)) {
    for (const kyu of normalizePairValue(kyuList)) {
      if (!newToOld[shin]) {
        newToOld[shin] = kyu;
      }
    }
  }

  const oldToNew = {};
  for (const [kyu, shinValue] of Object.entries(kyujitai)) {
    for (const shin of normalizePairValue(shinValue)) {
      if (!oldToNew[kyu]) {
        oldToNew[kyu] = shin;
      }
    }
  }

  return { newToOld, oldToNew };
}

async function main() {
  await mkdir(assetsDir, { recursive: true });
  const cedictText = await ensureCedict();

  const tradSimp = buildTradSimp(cedictText);
  const tradSimpPath = path.join(assetsDir, 'kanji-variants-trad-simp.json');
  writeFileSync(tradSimpPath, JSON.stringify(tradSimp), 'utf8');
  console.log(
    `[build-kanji-map] trad-simp: ${Object.keys(tradSimp.chars).length} chars, ` +
      `${Object.keys(tradSimp.words).length} words → ${path.relative(repoRoot, tradSimpPath)}`
  );

  const kyushin = buildKyushin();
  const kyushinPath = path.join(assetsDir, 'kanji-variants-kyushin.json');
  writeFileSync(kyushinPath, JSON.stringify(kyushin), 'utf8');
  console.log(
    `[build-kanji-map] kyushin: ${Object.keys(kyushin.newToOld).length} new→old, ` +
      `${Object.keys(kyushin.oldToNew).length} old→new → ${path.relative(repoRoot, kyushinPath)}`
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
