/**
 * Lindera benchmark on the real lyric corpus (data/okashi.sqlite):
 *   - dictionary/module cold load
 *   - per-call overhead (1-char tokenize, N times)
 *   - bulk throughput (all distinct lyric lines)
 *   - peak RSS
 *
 * Usage: node scripts/bench-tokenize.mjs [--limit N]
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
const limitIndex = args.indexOf('--limit');
const lineLimit = limitIndex >= 0 ? Number(args[limitIndex + 1]) : Infinity;

const nlpRequire = createRequire(path.join(repoRoot, 'packages', 'nlp', 'package.json'));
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

// ---- lindera ---------------------------------------------------------------
async function benchLindera() {
  console.log('\n== lindera (ipadic, normal) ==');
  const mod = await import(pathToFileURL(nlpRequire.resolve('lindera')).href);
  const api = mod.default ?? mod;

  let t0 = performance.now();
  const dict = api.loadDictionary(path.join(dictsDir, 'lindera-ipadic'));
  const tokenizer = new api.Tokenizer(dict, api.Mode.Normal);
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

await benchLindera();
console.log(`\nfinal rss: ${rssMb()}MB`);
