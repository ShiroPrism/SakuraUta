import path from "node:path";
import { access, mkdir } from "node:fs/promises";
import { SqliteIndexer } from "@okashi/indexer";
import { MecabJpNlpAnalyzer, expandJapaneseVerbForms } from "@okashi/jp-nlp";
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

async function getWorkspacePaths(): Promise<{ libraryDir: string; dbPath: string }> {
  const root = await findWorkspaceRoot(process.cwd());
  const libraryDir = process.env.OKASHI_LIBRARY_DIR
    ? path.resolve(root, process.env.OKASHI_LIBRARY_DIR)
    : path.resolve(root, "data/library");
  const dbPath = process.env.OKASHI_DB_PATH
    ? path.resolve(root, process.env.OKASHI_DB_PATH)
    : path.resolve(root, "data/okashi.sqlite");

  return {
    libraryDir,
    dbPath
  };
}

function printUsage(): void {
  console.log("Usage:");
  console.log("  okashi search <word>");
  console.log("  okashi index");
  console.log("  okashi rebuild");
  console.log("Environment:");
  console.log("  OKASHI_SCAN_CONCURRENCY=<n>");
  console.log("  OKASHI_COMMIT_EVERY_SONGS=<n>");
}

async function handleSearch(word: string): Promise<void> {
  const analyzer = new MecabJpNlpAnalyzer();
  const { dbPath } = await getWorkspacePaths();
  const searchService = new SqliteSearchService({ dbPath });

  const analyzed = await analyzer.analyze(word);
  const candidates = new Set<string>([word]);
  for (const variant of expandJapaneseVerbForms(word)) {
    candidates.add(variant);
  }
  for (const token of analyzed) {
    if (token.base.trim()) {
      candidates.add(token.base.trim());
      for (const variant of expandJapaneseVerbForms(token.base.trim())) {
        candidates.add(variant);
      }
    }
    if (token.surface.trim()) {
      candidates.add(token.surface.trim());
      for (const variant of expandJapaneseVerbForms(token.surface.trim())) {
        candidates.add(variant);
      }
    }
  }

  const hits = await searchService.searchAny?.([...candidates].slice(0, 16));

  if (!hits || hits.length === 0) {
    console.log(`No result for: ${word}`);
    return;
  }

  for (const hit of hits) {
    console.log(`${hit.songId} @ ${hit.time.toFixed(2)}`);
  }
}

async function handleRebuild(): Promise<void> {
  const analyzer = new MecabJpNlpAnalyzer();
  const { dbPath, libraryDir } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });
  const indexer = new SqliteIndexer({
    dbPath,
    libraryDir,
    analyzer,
    scanConcurrency: Number(process.env.OKASHI_SCAN_CONCURRENCY || "4"),
    commitEverySongs: Number(process.env.OKASHI_COMMIT_EVERY_SONGS || "100")
  });

  await indexer.rebuild();
  console.log(`Rebuild complete: ${dbPath}`);
}

async function handleIndex(): Promise<void> {
  const analyzer = new MecabJpNlpAnalyzer();
  const { dbPath, libraryDir } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });
  const indexer = new SqliteIndexer({
    dbPath,
    libraryDir,
    analyzer,
    scanConcurrency: Number(process.env.OKASHI_SCAN_CONCURRENCY || "4"),
    commitEverySongs: Number(process.env.OKASHI_COMMIT_EVERY_SONGS || "100")
  });

  const summary = await indexer.index();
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
