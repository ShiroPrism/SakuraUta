/**
 * Fetch pre-built Lindera dictionaries from GitHub Releases.
 *
 * Dictionaries are external assets (not npm packages): each is a zip archive
 * pinned by version + sha256, extracted into data/dicts/lindera-<name>/.
 * Downloaded zips are cached under data/dicts-cache/ so re-runs and offline
 * environments can reuse them.
 *
 * Usage:
 *   node scripts/fetch-lindera-dicts.mjs              # fetch all (ipadic, ko-dic, cc-cedict)
 *   node scripts/fetch-lindera-dicts.mjs ipadic       # fetch a subset
 *
 * See ADR-0008 / doc/plan/分词功能优化.md.
 */

import { createWriteStream, existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, rename, rm, stat, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import https from "node:https";
import { execFileSync } from "node:child_process";
import { pipeline } from "node:stream/promises";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const dictsDir = path.resolve(repoRoot, "data", "dicts");
const cacheDir = path.resolve(repoRoot, "data", "dicts-cache");

/** Pinned release version of the lindera monorepo. */
const LINDERA_VERSION = "5.0.1";

/**
 * sha256 pins. A value of null means "not pinned yet" — the script will
 * compute and print the hash on first download so it can be committed here.
 */
const DICTIONARIES = [
  {
    name: "ipadic",
    label: "Japanese (IPADIC)",
    zip: `lindera-ipadic-${LINDERA_VERSION}.zip`,
    sha256: "f499256b8a1b24b5cedbb1ff6fc3358356bdd0f108dbbfe68119da348e5145c8"
  },
  {
    name: "ko-dic",
    label: "Korean (ko-dic)",
    zip: `lindera-ko-dic-${LINDERA_VERSION}.zip`,
    sha256: "69885c6d6d573dc8a8f004b0d23e6c3b6a012e49701552366647767c9a4e4df7"
  },
  {
    name: "cc-cedict",
    label: "Chinese (CC-CEDICT)",
    zip: `lindera-cc-cedict-${LINDERA_VERSION}.zip`,
    sha256: "5d69b526c52f0ebca18469918931607befca76d900cd27c62ee176b5d404acd8"
  }
];

function releaseUrl(zip) {
  return `https://github.com/lindera/lindera/releases/download/v${LINDERA_VERSION}/${zip}`;
}

function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(new Uint8Array(readFileSync(filePath)));
  return hash.digest("hex");
}

async function downloadFile(url, dest, redirects = 0) {
  if (redirects > 5) {
    throw new Error(`Too many redirects for ${url}`);
  }
  await new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { "User-Agent": "okashi-fetch-dicts" } }, (response) => {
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
    request.on("error", reject);
  });
}

/**
 * Extract a zip archive.
 * - Windows: PowerShell Expand-Archive（系统 tar 可能是 GNU tar，不认 zip）
 * - Unix: unzip，回退 bsdtar（macOS/Linux 的 tar 支持 zip）
 */
function extractZip(zipPath, outDir) {
  if (process.platform === "win32") {
    const command = `Expand-Archive -LiteralPath '${zipPath.replaceAll("'", "''")}' -DestinationPath '${outDir.replaceAll("'", "''")}' -Force`;
    execFileSync("powershell", ["-NoProfile", "-Command", command], { stdio: "pipe" });
    return;
  }

  try {
    execFileSync("unzip", ["-q", zipPath, "-d", outDir], { stdio: "pipe" });
  } catch {
    execFileSync("tar", ["-xf", zipPath, "-C", outDir], { stdio: "pipe" });
  }
}

async function ensureDict(dict) {
  const targetDir = path.join(dictsDir, `lindera-${dict.name}`);
  const markerFile = path.join(targetDir, ".okashi-dict-pin");
  const pin = `${LINDERA_VERSION}:${dict.sha256 ?? "unpinned"}`;

  if (existsSync(markerFile)) {
    const existing = (await readFile(markerFile, "utf8")).trim();
    if (existing === pin) {
      console.log(`[fetch-dicts] ${dict.label}: up-to-date (${targetDir})`);
      return;
    }
    // Version/hash changed — replace the directory.
    await rm(targetDir, { recursive: true, force: true });
  }

  await mkdir(cacheDir, { recursive: true });
  await mkdir(dictsDir, { recursive: true });

  const zipPath = path.join(cacheDir, dict.zip);
  if (!existsSync(zipPath)) {
    console.log(`[fetch-dicts] ${dict.label}: downloading ${releaseUrl(dict.zip)} ...`);
    const partial = `${zipPath}.part`;
    await downloadFile(releaseUrl(dict.zip), partial);
    await rename(partial, zipPath);
  } else {
    console.log(`[fetch-dicts] ${dict.label}: using cached zip ${zipPath}`);
  }

  const actualHash = sha256File(zipPath);
  if (dict.sha256 && actualHash !== dict.sha256) {
    await rm(zipPath, { force: true });
    throw new Error(
      `[fetch-dicts] ${dict.label}: sha256 mismatch!\n  expected ${dict.sha256}\n  actual   ${actualHash}\nZip removed; re-run to retry.`
    );
  }
  if (!dict.sha256) {
    console.log(`[fetch-dicts] ${dict.label}: computed sha256 ${actualHash} (please pin it in this script)`);
  }

  const stageDir = path.join(dictsDir, `.stage-${dict.name}`);
  await rm(stageDir, { recursive: true, force: true });
  await mkdir(stageDir, { recursive: true });
  extractZip(zipPath, stageDir);

  // Normalize layout: if the zip wraps everything in a single root folder, lift it.
  const entries = readdirSync(stageDir);
  let sourceDir = stageDir;
  if (entries.length === 1) {
    const inner = path.join(stageDir, entries[0]);
    if ((await stat(inner)).isDirectory()) {
      sourceDir = inner;
    }
  }
  await rm(targetDir, { recursive: true, force: true });
  await rename(sourceDir, targetDir);
  await rm(stageDir, { recursive: true, force: true });
  await writeFile(markerFile, pin, "utf8");

  console.log(`[fetch-dicts] ${dict.label}: ready at ${targetDir}`);
}

async function main() {
  const wanted = process.argv.slice(2).filter((arg) => arg !== "--");
  const selected = wanted.length > 0
    ? DICTIONARIES.filter((dict) => wanted.includes(dict.name))
    : DICTIONARIES;

  if (selected.length === 0) {
    console.error(`[fetch-dicts] unknown dictionary name(s): ${wanted.join(", ")}`);
    console.error(`[fetch-dicts] available: ${DICTIONARIES.map((dict) => dict.name).join(", ")}`);
    process.exitCode = 1;
    return;
  }

  for (const dict of selected) {
    await ensureDict(dict);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
