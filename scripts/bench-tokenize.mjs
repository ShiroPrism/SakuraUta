/**
 * Phase 0 benchmark: lindera (native) vs current sudachi-wasm.
 *
 * 历史说明：0.8.0 时 npm 包名还是 lindera-nodejs，v6.0.0 起官方改名为 lindera。
 *
 * Measures on the real lyric corpus (data/okashi.sqlite):
 *   - dictionary/module cold load
 *   - per-call overhead (1-char tokenize, N times)
 *   - bulk throughput (all distinct lyric lines)
 *   - peak RSS
 *
 * Usage: node scripts/bench-tokenize.mjs [--lindera-only] [--limit N]
 */
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const dictsDir = path.join(repoRoot, 'data', 'dicts');
const dbPath = process.env.OKASHI_DB_PATH || path.join(repoRoot, 'data', 'okashi.sqlite');

const args = process.argv.slice(2);
const linderaOnly = args.includes('--lindera-only');
const limitIndex = args.indexOf('--limit');
const lineLimit = limitIndex >= 0 ? Number(args[limitIndex + 1]) : Infinity;

const jpNlpRequire = createRequire(path.join(repoRoot, 'packages', 'jp-nlp', 'package.json'));
const indexerRequire = createRequire(path.join(repoRoot, 'packages', 'indexer', 'package.json'));

const rssMb = () => (process.memoryUsage.rss() / 1048576).toFixed(0);

// ---- corpus ----------------------------------------------------------------
const Database = indexerRequire('better-sqlite3');
const db = new Database(dbPath, { readonly: true });
const lines = db
  .prepare('SELECT DISTINCT original_text FROM song_lyrics')
  .all()
  .map((row) => row.original_text.trim())
  .filter((text) => text.length > 0);
db.close();
const corpus = lines.slice(0, Math.min(lines.length, lineLimit));
console.log(`corpus: ${lines.length} distinct lines, bench on ${corpus.length} (rss ${rssMb()}MB)`);

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// ---- lindera ---------------------------------------------------------------
async function benchLindera() {
  console.log('\n== lindera (ipadic, normal) ==');
  const mod = await import(pathToFileURL(jpNlpRequire.resolve('lindera')).href);
  const api = mod.default ?? mod;

  let t0 = performance.now();
  const dict = api.loadDictionary(path.join(dictsDir, 'lindera-ipadic'));
  const tokenizer = new api.Tokenizer(dict, 'normal');
  tokenizer.tokenize('test');
  console.log(`cold load: ${(performance.now() - t0).toFixed(0)}ms (rss ${rssMb()}MB)`);

  // Per-call overhead: 200 single-char calls
  t0 = performance.now();
  const callCount = 200;
  for (let i = 0; i < callCount; i += 1) {
    tokenizer.tokenize('夢');
  }
  const overhead = (performance.now() - t0) / callCount;
  console.log(`per-call overhead: ${overhead.toFixed(3)}ms/call (1-char tokenize)`);

  // Bulk throughput over corpus
  t0 = performance.now();
  let tokenCount = 0;
  for (const line of corpus) {
    for (const token of tokenizer.tokenize(line)) {
      tokenCount += token.details.length > 0 ? 1 : 0;
    }
  }
  const elapsed = performance.now() - t0;
  console.log(
    `bulk: ${corpus.length} lines in ${elapsed.toFixed(0)}ms → ${(elapsed / corpus.length).toFixed(3)}ms/line, ${tokenCount} tokens (rss ${rssMb()}MB)`
  );
}

// ---- sudachi-wasm (current baseline) ---------------------------------------
async function benchSudachi() {
  console.log('\n== sudachi-wasm 0.1.5 (current baseline) ==');
  const mod = await import(pathToFileURL(jpNlpRequire.resolve('sudachi')).href);

  let t0 = performance.now();
  mod.tokenize('test', 2);
  console.log(`cold load: ${((performance.now() - t0) / 1000).toFixed(1)}s (rss ${rssMb()}MB)`);

  const callCount = 5;
  const overheads = [];
  for (let i = 0; i < callCount; i += 1) {
    const start = performance.now();
    mod.tokenize('夢', 2);
    overheads.push(performance.now() - start);
  }
  console.log(`per-call overhead: ${median(overheads).toFixed(0)}ms/call (median of ${callCount})`);

  const sample = corpus.slice(0, Math.min(corpus.length, 500));
  t0 = performance.now();
  for (const line of sample) {
    mod.tokenize(line, 2);
  }
  const elapsed = performance.now() - t0;
  console.log(
    `bulk: ${sample.length} lines in ${(elapsed / 1000).toFixed(1)}s → ${(elapsed / sample.length).toFixed(1)}ms/line (rss ${rssMb()}MB)`
  );
}

await benchLindera();
if (!linderaOnly) {
  await benchSudachi();
}
console.log(`\nfinal rss: ${rssMb()}MB`);
