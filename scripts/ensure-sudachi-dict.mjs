/**
 * Ensure the Sudachi system dictionary is available.
 *
 * Downloads system_core.dic from SudachiDict releases if not present.
 * Usage: node scripts/ensure-sudachi-dict.mjs
 */

import { createWriteStream } from "node:fs";
import { access, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import https from "node:https";
import { pipeline } from "node:stream/promises";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dictDir = path.resolve(__dirname, "..", "packages", "jp-nlp", "dict");
const dictFile = path.join(dictDir, "system_core.dic");

// SudachiDict 20241021 core release
const DICT_URL =
  "https://github.com/WorksApplications/SudachiDict/releases/download/v20241021/sudachi-dictionary-20241021-core.zip";

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const file = createWriteStream(dest);
    https
      .get(url, (response) => {
        if (response.statusCode === 302 || response.statusCode === 301) {
          https.get(response.headers.location, (redirectResponse) => {
            pipeline(redirectResponse, file).then(resolve).catch(reject);
          });
          return;
        }
        pipeline(response, file).then(resolve).catch(reject);
      })
      .on("error", reject);
  });
}

async function main() {
  await mkdir(dictDir, { recursive: true });

  if (await fileExists(dictFile)) {
    console.log(`✓ Sudachi dictionary already exists: ${dictFile}`);
    return;
  }

  console.log(`Downloading Sudachi core dictionary...`);
  console.log(`URL: ${DICT_URL}`);

  // Note: The dictionary is distributed as a ZIP. For now, we document the manual steps.
  // In a future version, this script will auto-extract the ZIP.
  console.log(``);
  console.log(`⚠️  Automatic download requires zip extraction.`);
  console.log(`    Please manually download from:`);
  console.log(`    ${DICT_URL}`);
  console.log(`    Extract system_core.dic to:`);
  console.log(`    ${dictFile}`);
  console.log(``);
}

main().catch((error) => {
  console.error("Failed to ensure Sudachi dictionary:", error);
  process.exit(1);
});
