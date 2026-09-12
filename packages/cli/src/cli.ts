import path from 'node:path';
import { access, mkdir } from 'node:fs/promises';
import { SqliteIndexer } from '@okashi/indexer';
import {
  LinderaAnalyzer,
  WorkerAnalyzer,
  expandJapaneseVerbForms,
  expandKanaVariants,
  expandKanjiVariants,
  expandReadingCandidates,
  containsHan,
  isLikelyJapaneseText,
  resolveDictPaths
} from '@okashi/jp-nlp';
import { SqliteSearchService } from '@okashi/search';
import { DictionaryStore, importYomitanZip } from '@okashi/dictionary';

/** ADR-0009：候选分层预算（原文/双路 base 优先，变体填充剩余名额）。 */
const SEARCH_CANDIDATE_BUDGET = 32;

async function findWorkspaceRoot(startDir: string): Promise<string> {
  let current = startDir;
  while (true) {
    const markerPath = path.join(current, 'pnpm-workspace.yaml');
    try {
      await access(markerPath);
      return current;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        return startDir;
      }
      current = parent;
    }
  }
}

async function getWorkspacePaths(): Promise<{
  audioDirs: string[];
  lyricsDirs: string[];
  dbPath: string;
  dictionaryDbPath: string;
}> {
  const root = await findWorkspaceRoot(process.cwd());

  // Backend may pass multiple dirs joined by path.delimiter (; on Windows, : on Unix)
  const envAudioRaw = process.env.OKASHI_AUDIO_DIR ?? process.env.OKASHI_LIBRARY_DIR;
  const envLyricsRaw = process.env.OKASHI_LYRICS_DIR;

  const audioDirs = envAudioRaw
    ? envAudioRaw
        .split(path.delimiter)
        .filter((d) => d.length > 0)
        .map((d) => path.resolve(root, d))
    : [path.resolve(root, 'data/library')];

  const lyricsDirs = envLyricsRaw
    ? envLyricsRaw
        .split(path.delimiter)
        .filter((d) => d.length > 0)
        .map((d) => path.resolve(root, d))
    : [...audioDirs];

  const dbPath = process.env.OKASHI_DB_PATH
    ? path.resolve(root, process.env.OKASHI_DB_PATH)
    : path.resolve(root, 'data/okashi.sqlite');

  const dictionaryDbPath = process.env.OKASHI_DICTIONARY_DB_PATH
    ? path.resolve(root, process.env.OKASHI_DICTIONARY_DB_PATH)
    : path.resolve(root, 'data/dictionaries.sqlite');

  return {
    audioDirs,
    lyricsDirs,
    dbPath,
    dictionaryDbPath
  };
}

/** ADR-0016：并发 env 解析。未设置时返回 undefined，让 indexer 的串行默认值（1）生效。 */
function resolveIndexerConcurrency(): { scanConcurrency?: number; processConcurrency?: number } {
  return {
    scanConcurrency: process.env.OKASHI_SCAN_CONCURRENCY
      ? Number(process.env.OKASHI_SCAN_CONCURRENCY)
      : undefined,
    processConcurrency: process.env.OKASHI_PROCESS_CONCURRENCY
      ? Number(process.env.OKASHI_PROCESS_CONCURRENCY)
      : undefined
  };
}

function printUsage(): void {
  console.log('Usage:');
  console.log('  okashi search <word>');
  console.log('  okashi index');
  console.log('  okashi rebuild');
  console.log('  okashi backfill-durations');
  console.log('  okashi enrich-tokens');
  console.log('  okashi dict import <zip-path>');
  console.log('  okashi dict list');
  console.log('  okashi dict remove <dictionary-id>');
  console.log('  okashi dict enable <dictionary-id>');
  console.log('  okashi dict disable <dictionary-id>');
  console.log('  okashi dict lookup <term>');
  console.log('Environment:');
  console.log('  OKASHI_AUDIO_DIR=<absolute path>');
  console.log('  OKASHI_LYRICS_DIR=<absolute path>');
  console.log('  OKASHI_LIBRARY_DIR=<absolute path> (legacy, same as OKASHI_AUDIO_DIR)');
  console.log('  OKASHI_DICT_DIR=<absolute path> (lindera dictionaries, default <root>/data/dicts)');
  console.log('  OKASHI_SCAN_CONCURRENCY=<n> (stat 并发，默认 1 串行；U 盘保持默认，健康盘可调高)');
  console.log('  OKASHI_PROCESS_CONCURRENCY=<n> (LRC 读取/解析并发，默认 1 串行；健康盘可调高)');
  console.log('  OKASHI_COMMIT_EVERY_SONGS=<n>');
  console.log('Note: run `node scripts/fetch-lindera-dicts.mjs` once to download dictionaries.');
}

async function handleSearch(word: string): Promise<void> {
  const analyzer = new LinderaAnalyzer({
    dictDir: resolveDictPaths().dictDir,
    userDictDir: resolveDictPaths().userDictDir,
    quiet: false
  });
  const { dbPath } = await getWorkspacePaths();
  const searchService = new SqliteSearchService({ dbPath });

  // ADR-0009 双路解析：纯汉字查询追加 IPADIC 一路，避免被 CC-CEDICT 简体化漏检。
  const analysis = await analyzer.analyzeForSearch(word);

  const candidates: string[] = [];
  const seen = new Set<string>();
  const addCandidate = (term?: string | null): void => {
    const trimmed = term?.trim();
    if (!trimmed || seen.has(trimmed)) {
      return;
    }
    seen.add(trimmed);
    candidates.push(trimmed);
  };

  // 第一层：原文（精确优先）+ 纯假名的另一脚本形（かわいい ↔ カワイイ）
  addCandidate(word);
  for (const variant of expandKanaVariants(word)) {
    addCandidate(variant);
  }
  if (isLikelyJapaneseText(word)) {
    for (const variant of expandJapaneseVerbForms(word)) {
      addCandidate(variant);
    }
  }

  // 第二层：双路 token 的 base/surface/读音（ja 路优先于 routed 路）。
  // 读音候选（reading + 假名脚本变体）配合 reading 列匹配，跨形命中 可愛い ↔ かわいい ↔ カワイイ。
  for (const tokenSource of [analysis.jaPath, analysis.routed]) {
    for (const token of tokenSource ?? []) {
      addCandidate(token.base);
      addCandidate(token.surface);
      if (isLikelyJapaneseText(token.base)) {
        for (const variant of expandJapaneseVerbForms(token.base)) {
          addCandidate(variant);
        }
      }
    }
    for (const reading of expandReadingCandidates(tokenSource ?? [])) {
      addCandidate(reading);
    }
  }

  // 第三层：汉字变体扩展（跨输入法互搜：铁/鐵/鉄），填充剩余预算
  for (const seed of [...seen]) {
    if (!containsHan(seed)) {
      continue;
    }
    for (const variant of expandKanjiVariants(seed)) {
      addCandidate(variant);
    }
  }

  const hits = await searchService.searchAny?.(candidates.slice(0, SEARCH_CANDIDATE_BUDGET), {
    primaryTerm: word
  });

  if (!hits || hits.length === 0) {
    console.log(`No result for: ${word}`);
    return;
  }

  const groupedBySong = new Map<string, Array<{ time: number; rawText?: string }>>();
  for (const hit of hits) {
    const rows = groupedBySong.get(hit.songId) ?? [];
    const tokenSummary = hit.tokens
      .filter((token) => token.matched)
      .map((token) => token.surface)
      .join(', ');
    rows.push({
      time: hit.time,
      rawText: tokenSummary.length > 0 ? `${hit.rawText ?? ''}  <${tokenSummary}>` : hit.rawText
    });
    groupedBySong.set(hit.songId, rows);
  }

  // 保留 searchAny 的相关性顺序（整词命中置顶）：不再按歌名字母序重排
  const songs = [...groupedBySong.entries()];

  for (const [songId, rows] of songs) {
    console.log(songId);
    const uniqueRows = new Map<string, { time: number; rawText?: string }>();
    for (const row of rows) {
      const key = `${row.time.toFixed(3)}|${row.rawText ?? ''}`;
      if (!uniqueRows.has(key)) {
        uniqueRows.set(key, row);
      }
    }

    // 保留相关性顺序（searchAny 已按整词命中/匹配率排序，同分才按时间升序）
    const sortedRows = [...uniqueRows.values()];
    for (const row of sortedRows) {
      if (row.rawText && row.rawText.trim().length > 0) {
        console.log(`  [${row.time.toFixed(2)}] ${row.rawText}`);
      } else {
        console.log(`  [${row.time.toFixed(2)}]`);
      }
    }
  }
}

async function handleRebuild(): Promise<void> {
  // 两阶段入库（ADR-0007）：rebuild 不加载分词引擎，
  // 真实 token 由后台 enrich-tokens 补充。
  const { dbPath, audioDirs, lyricsDirs } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });

  const indexer = new SqliteIndexer({
    dbPath,
    audioDirs,
    lyricsDirs,
    ...resolveIndexerConcurrency(),
    commitEverySongs: Number(process.env.OKASHI_COMMIT_EVERY_SONGS || '100'),
    onRebuildProgress: (progress) => {
      console.log(`[okashi-progress] ${JSON.stringify(progress)}`);
    }
  });

  await indexer.rebuild();
  console.log(`Rebuild complete: ${dbPath}`);
}

async function handleIndex(): Promise<void> {
  // 两阶段入库（ADR-0007）：index 不加载分词引擎。
  const { dbPath, audioDirs, lyricsDirs } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });

  const indexer = new SqliteIndexer({
    dbPath,
    audioDirs,
    lyricsDirs,
    ...resolveIndexerConcurrency(),
    commitEverySongs: Number(process.env.OKASHI_COMMIT_EVERY_SONGS || '100')
  });

  const summary = await indexer.index();
  console.log(`[okashi-index-summary] ${JSON.stringify(summary)}`);
  console.log(
    `Index complete: scanned=${summary.scannedSongs}, indexed=${summary.indexedSongs}, skipped=${summary.skippedSongs}, removed=${summary.removedSongs}, failed=${summary.failedSongs}`
  );
}

async function handleEnrichTokens(): Promise<void> {
  const paths = resolveDictPaths();
  const analyzer = new WorkerAnalyzer({ dictDir: paths.dictDir, userDictDir: paths.userDictDir });
  const { dbPath, audioDirs, lyricsDirs } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });

  console.log('加载分词引擎 (lindera native, worker)...');
  await analyzer.warmup();
  console.log('分词引擎就绪');

  const indexer = new SqliteIndexer({
    dbPath,
    audioDirs,
    lyricsDirs,
    analyzer,
    ...resolveIndexerConcurrency(),
    commitEverySongs: Number(process.env.OKASHI_COMMIT_EVERY_SONGS || '100')
  });

  try {
    const result = await indexer.enrichTokens({
      chunkSize: Number(process.env.OKASHI_ENRICH_CHUNK_SIZE || '250'),
      onProgress: (processed, total, currentKey) => {
        console.log(`[okashi-enrich-progress] ${JSON.stringify({ processed, total, currentKey })}`);
      }
    });

    console.log(`Enrich complete: enriched=${result.enriched}, failed=${result.failed}, total=${result.total}`);
  } finally {
    await analyzer.terminate();
  }
}

async function handleBackfillDurations(): Promise<void> {
  const { dbPath, audioDirs, lyricsDirs } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });

  const indexer = new SqliteIndexer({
    dbPath,
    audioDirs,
    lyricsDirs,
    ...resolveIndexerConcurrency(),
    commitEverySongs: Number(process.env.OKASHI_COMMIT_EVERY_SONGS || '100')
  });

  const result = await indexer.backfillDurations({
    // 音频解码默认串行（ADR-0016）；健康盘可通过 OKASHI_PROCESS_CONCURRENCY 调高。
    concurrency: process.env.OKASHI_PROCESS_CONCURRENCY
      ? Number(process.env.OKASHI_PROCESS_CONCURRENCY)
      : undefined,
    chunkSize: 25,
    onProgress: (filled, total, currentSongId) => {
      console.log(`[okashi-backfill-progress] ${JSON.stringify({ filled, total, currentSongId })}`);
    }
  });

  console.log(`Backfill complete: filled=${result.filled}, failed=${result.failed}, total=${result.total}`);
}

async function handleDictCommand(rest: string[]): Promise<void> {
  const [sub, ...args] = rest;
  const { dictionaryDbPath } = await getWorkspacePaths();
  const store = new DictionaryStore(dictionaryDbPath);
  try {
    if (sub === 'import') {
      const zipPath = args[0];
      if (!zipPath) {
        console.error('Missing <zip-path>');
        process.exitCode = 1;
        return;
      }
      const resolvedZipPath = path.resolve(process.cwd(), zipPath);
      const summary = await importYomitanZip({ zipPath: resolvedZipPath, store });
      console.log(
        `Imported "${summary.title}" (id=${summary.dictionaryId}): ${summary.entryCount} entries, ${summary.termMetaCount} meta rows, ${summary.tagCount} tags${summary.hasStyles ? ', with styles.css' : ''}.`
      );
      return;
    }

    if (sub === 'list') {
      const dictionaries = store.list();
      if (dictionaries.length === 0) {
        console.log('No dictionaries imported yet.');
        return;
      }
      for (const dict of dictionaries) {
        console.log(
          `[${dict.enabled ? 'x' : ' '}] priority=${dict.priority} id=${dict.id} "${dict.title}" (${dict.entryCount} entries, ${dict.sourceFormat})`
        );
      }
      return;
    }

    if (sub === 'remove') {
      const id = args[0];
      if (!id) {
        console.error('Missing <dictionary-id>');
        process.exitCode = 1;
        return;
      }
      const removed = store.remove(id);
      console.log(removed ? `Removed dictionary ${id}.` : `No dictionary found with id ${id}.`);
      return;
    }

    if (sub === 'enable' || sub === 'disable') {
      const id = args[0];
      if (!id) {
        console.error('Missing <dictionary-id>');
        process.exitCode = 1;
        return;
      }
      const changed = store.setEnabled(id, sub === 'enable');
      console.log(
        changed
          ? `${sub === 'enable' ? 'Enabled' : 'Disabled'} dictionary ${id}.`
          : `No dictionary found with id ${id}.`
      );
      return;
    }

    if (sub === 'lookup') {
      const term = args[0];
      if (!term) {
        console.error('Missing <term>');
        process.exitCode = 1;
        return;
      }
      const results = store.lookup([term]);
      if (results.length === 0) {
        console.log(`No entries found for "${term}".`);
        return;
      }
      for (const result of results) {
        console.log(`--- ${result.dictionaryTitle} (priority ${result.priority}) ---`);
        for (const entry of result.entries) {
          console.log(`${entry.expression} [${entry.reading}]`);
          console.log(JSON.stringify(entry.glossary, null, 2));
        }
      }
      return;
    }

    console.error(`Unknown dict subcommand: ${sub}`);
    printUsage();
    process.exitCode = 1;
  } finally {
    store.close();
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  // 兼容 `pnpm dev:cli -- <cmd>`：pnpm 会把 "--" 原样透传进来
  if (argv[0] === '--') {
    argv.shift();
  }
  const [command, ...rest] = argv;

  if (!command) {
    printUsage();
    process.exitCode = 1;
    return;
  }

  if (command === 'search') {
    const word = rest[0];
    if (!word) {
      console.error('Missing <word>');
      process.exitCode = 1;
      return;
    }
    await handleSearch(word);
    return;
  }

  if (command === 'rebuild') {
    await handleRebuild();
    return;
  }

  if (command === 'index') {
    await handleIndex();
    return;
  }

  if (command === 'backfill-durations') {
    await handleBackfillDurations();
    return;
  }

  if (command === 'enrich-tokens') {
    await handleEnrichTokens();
    return;
  }

  if (command === 'dict') {
    await handleDictCommand(rest);
    return;
  }

  console.error(`Unknown command: ${command}`);
  printUsage();
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
