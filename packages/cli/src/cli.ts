import path from "node:path";
import { access, mkdir } from "node:fs/promises";
import { SqliteIndexer } from "@okashi/indexer";
import { KuromojiJpNlpAnalyzer, expandJapaneseVerbForms } from "@okashi/jp-nlp";
import { SqliteSearchService } from "@okashi/search";

async function findWorkspaceRoot(startDir: string): Promise<string> {
  let current = startDir;
  while (true) {
    const markerPath = path.join(current, "pnpm-workspace.yaml");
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
  audioDir: string;
  lyricsDir: string;
  samePath: boolean;
  dbPath: string;
}> {
  const root = await findWorkspaceRoot(process.cwd());
  const audioDir = process.env.OKASHI_AUDIO_DIR
    ? path.resolve(root, process.env.OKASHI_AUDIO_DIR)
    : process.env.OKASHI_LIBRARY_DIR
    ? path.resolve(root, process.env.OKASHI_LIBRARY_DIR)
    : path.resolve(root, "data/library");
  const lyricsDir = process.env.OKASHI_LYRICS_DIR
    ? path.resolve(root, process.env.OKASHI_LYRICS_DIR)
    : audioDir;
  const samePath = path.normalize(audioDir).toLowerCase() === path.normalize(lyricsDir).toLowerCase();
  const dbPath = process.env.OKASHI_DB_PATH
    ? path.resolve(root, process.env.OKASHI_DB_PATH)
    : path.resolve(root, "data/okashi.sqlite");

  return {
    audioDir,
    lyricsDir,
    samePath,
    dbPath
  };
}

function printUsage(): void {
  console.log("Usage:");
  console.log("  okashi search <word>");
  console.log("  okashi index");
  console.log("  okashi rebuild");
  console.log("Environment:");
  console.log("  OKASHI_AUDIO_DIR=<absolute path>");
  console.log("  OKASHI_LYRICS_DIR=<absolute path>");
  console.log("  OKASHI_LIBRARY_DIR=<absolute path> (legacy, same as OKASHI_AUDIO_DIR)");
  console.log("  OKASHI_SCAN_CONCURRENCY=<n>");
  console.log("  OKASHI_COMMIT_EVERY_SONGS=<n>");
}

async function handleSearch(word: string): Promise<void> {
  const analyzer = new KuromojiJpNlpAnalyzer();
  const { dbPath } = await getWorkspacePaths();
  const searchService = new SqliteSearchService({ dbPath });

  const analyzed = await analyzer.analyze(word);
  const candidates = new Set<string>([word]);
  for (const variant of expandJapaneseVerbForms(word)) {
    candidates.add(variant);
  }

  const primary = analyzed[0];
  if (primary?.base?.trim()) {
    candidates.add(primary.base.trim());
    for (const variant of expandJapaneseVerbForms(primary.base.trim())) {
      candidates.add(variant);
    }
  }
  if (primary?.surface?.trim()) {
    candidates.add(primary.surface.trim());
    for (const variant of expandJapaneseVerbForms(primary.surface.trim())) {
      candidates.add(variant);
    }
  }

  const hits = await searchService.searchAny?.([...candidates].slice(0, 16));

  if (!hits || hits.length === 0) {
    console.log(`No result for: ${word}`);
    return;
  }

  const groupedBySong = new Map<string, Array<{ time: number; rawText?: string }>>();
  for (const hit of hits) {
    const rows = groupedBySong.get(hit.songId) ?? [];
    const tokenSummary = hit.tokens
      .filter((token) => token.matched)
      .map((token) => {
        const gloss = token.glosses?.[0];
        return gloss ? `${token.surface}[${gloss}]` : token.surface;
      })
      .join(", ");
    rows.push({
      time: hit.time,
      rawText: tokenSummary.length > 0 ? `${hit.rawText ?? ""}  <${tokenSummary}>` : hit.rawText
    });
    groupedBySong.set(hit.songId, rows);
  }

  const songs = [...groupedBySong.entries()].sort(([left], [right]) => left.localeCompare(right));

  for (const [songId, rows] of songs) {
    console.log(songId);
    const uniqueRows = new Map<string, { time: number; rawText?: string }>();
    for (const row of rows) {
      const key = `${row.time.toFixed(3)}|${row.rawText ?? ""}`;
      if (!uniqueRows.has(key)) {
        uniqueRows.set(key, row);
      }
    }

    const sortedRows = [...uniqueRows.values()].sort((left, right) => left.time - right.time);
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
  const analyzer = new KuromojiJpNlpAnalyzer();
  const { dbPath, audioDir, lyricsDir, samePath } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });
  const indexer = new SqliteIndexer({
    dbPath,
    audioDir,
    lyricsDir,
    analyzer,
    scanConcurrency: Number(process.env.OKASHI_SCAN_CONCURRENCY || "4"),
    commitEverySongs: Number(process.env.OKASHI_COMMIT_EVERY_SONGS || "100"),
    onRebuildProgress: (progress) => {
      console.log(`[okashi-progress] ${JSON.stringify(progress)}`);
    }
  });

  await indexer.rebuild();
  console.log(`Path mode: ${samePath ? "same-path" : "split-path"}`);
  console.log(`Rebuild complete: ${dbPath}`);
}

async function handleIndex(): Promise<void> {
  const analyzer = new KuromojiJpNlpAnalyzer();
  const { dbPath, audioDir, lyricsDir } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });
  const indexer = new SqliteIndexer({
    dbPath,
    audioDir,
    lyricsDir,
    analyzer,
    scanConcurrency: Number(process.env.OKASHI_SCAN_CONCURRENCY || "4"),
    commitEverySongs: Number(process.env.OKASHI_COMMIT_EVERY_SONGS || "100")
  });

  const summary = await indexer.index();
  console.log(`[okashi-index-summary] ${JSON.stringify(summary)}`);
  console.log(
    `Index complete: scanned=${summary.scannedSongs}, indexed=${summary.indexedSongs}, skipped=${summary.skippedSongs}, removed=${summary.removedSongs}, failed=${summary.failedSongs}`
  );
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);

  if (!command) {
    printUsage();
    process.exitCode = 1;
    return;
  }

  if (command === "search") {
    const word = rest[0];
    if (!word) {
      console.error("Missing <word>");
      process.exitCode = 1;
      return;
    }
    await handleSearch(word);
    return;
  }

  if (command === "rebuild") {
    await handleRebuild();
    return;
  }

  if (command === "index") {
    await handleIndex();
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
