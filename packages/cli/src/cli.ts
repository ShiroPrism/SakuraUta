import path from 'node:path';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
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
  resolveDictPaths,
  resolveJaDictKind,
  type TokenizerDictionarySettings
} from '@okashi/jp-nlp';
import { SqliteSearchService } from '@okashi/search';
import { DictionaryStore, importYomitanZip } from '@okashi/dictionary';
import {
  TtsCache,
  VoicevoxEngineClient,
  VoicevoxEngineManager,
  VoicevoxTtsEngine,
  isTtsError,
  voicevoxCacheKey,
  type Voice
} from '@okashi/tts';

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

/**
 * 读取 `data/settings.json` 里的日语分词词典选择。
 *
 * CLI 历史上完全不读 settings.json（只认环境变量），但分词词典选择是**曲库级配置**：
 * 用户从设置页切了词典、再手动跑 `dev:cli -- rebuild`，若不读配置就会拿默认 ipadic
 * 重建，写出与选择不符的索引。故此处补上最小读取（缺文件/坏 JSON 一律按空处理）。
 */
async function readTokenizerDictionarySettings(): Promise<TokenizerDictionarySettings> {
  const root = await findWorkspaceRoot(process.cwd());
  try {
    const raw = await readFile(path.resolve(root, 'data/settings.json'), 'utf8');
    const parsed = JSON.parse(raw) as { tokenizerDictionary?: TokenizerDictionarySettings };
    return parsed.tokenizerDictionary ?? {};
  } catch {
    return {};
  }
}

/** settings.json 的 TTS 节（与桌面端 ttsService 共用形状，见 design.md）。 */
interface TtsSettings {
  enginePath?: string;
  voiceId?: string;
  speed?: number;
}

/**
 * 读取 `data/settings.json` 的 `tts` 节。与分词词典同理：声线/语速/引擎路径是
 * 曲库级配置，CLI 的 `tts` 子命令应跟随设置页选择（缺文件/坏 JSON 一律按空处理）。
 */
async function readTtsSettings(): Promise<TtsSettings> {
  const root = await findWorkspaceRoot(process.cwd());
  try {
    const raw = await readFile(path.resolve(root, 'data/settings.json'), 'utf8');
    const parsed = JSON.parse(raw) as { tts?: TtsSettings };
    return parsed.tts ?? {};
  } catch {
    return {};
  }
}

/**
 * 构建类命令（rebuild / index / enrich-tokens）要用的词典：**期望值**。
 * 这些命令的目的就是把用户选中的词典建成生效值。
 */
async function resolveJaDictKindForBuild(): Promise<string> {
  return resolveJaDictKind({
    env: process.env,
    settings: await readTokenizerDictionarySettings(),
    prefer: 'desired'
  });
}

/**
 * 查询类命令（search）要用的词典：**生效值**（当前索引实际用的那套）。
 * 与索引同源，避免"查询侧新词典 / 索引侧旧词典"的静默错配（ADR-0020）。
 */
async function resolveJaDictKindForQuery(): Promise<string> {
  return resolveJaDictKind({
    env: process.env,
    settings: await readTokenizerDictionarySettings(),
    prefer: 'effective'
  });
}

async function getWorkspacePaths(): Promise<{
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs: string[];
  dbPath: string;
  dictionaryDbPath: string;
}> {
  const root = await findWorkspaceRoot(process.cwd());

  // Backend may pass multiple dirs joined by path.delimiter (; on Windows, : on Unix)
  const envAudioRaw = process.env.OKASHI_AUDIO_DIR ?? process.env.OKASHI_LIBRARY_DIR;
  const envLyricsRaw = process.env.OKASHI_LYRICS_DIR;
  // 视频目录（ADR-0027 §4）：未设置 = 不扫视频（与改动前行为一致）
  const envVideoRaw = process.env.OKASHI_VIDEO_DIR;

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

  const videoDirs = envVideoRaw
    ? envVideoRaw
        .split(path.delimiter)
        .filter((d) => d.length > 0)
        .map((d) => path.resolve(root, d))
    : [];

  const dbPath = process.env.OKASHI_DB_PATH
    ? path.resolve(root, process.env.OKASHI_DB_PATH)
    : path.resolve(root, 'data/okashi.sqlite');

  const dictionaryDbPath = process.env.OKASHI_DICTIONARY_DB_PATH
    ? path.resolve(root, process.env.OKASHI_DICTIONARY_DB_PATH)
    : path.resolve(root, 'data/dictionaries.sqlite');

  return {
    audioDirs,
    lyricsDirs,
    videoDirs,
    dbPath,
    dictionaryDbPath
  };
}

/** ADR-0016：并发 env 解析。未设置时返回 undefined，让 indexer 的串行默认值（1）生效。 */
function resolveIndexerConcurrency(): { scanConcurrency?: number; processConcurrency?: number } {
  return {
    scanConcurrency: process.env.OKASHI_SCAN_CONCURRENCY ? Number(process.env.OKASHI_SCAN_CONCURRENCY) : undefined,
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
  console.log(
    '  okashi tts <text> [--engine <path>] [--voice <style-id>] [--speed <0.5-2.0>] [--out <path>] [--enable-mock]'
  );
  console.log('Environment:');
  console.log('  OKASHI_AUDIO_DIR=<absolute path>');
  console.log('  OKASHI_LYRICS_DIR=<absolute path>');
  console.log('  OKASHI_VIDEO_DIR=<absolute path> (视频目录：其下查 .mkv/.mp4 与同目录树的 .ass/.srt 外挂字幕)');
  console.log('  OKASHI_LIBRARY_DIR=<absolute path> (legacy, same as OKASHI_AUDIO_DIR)');
  console.log('  OKASHI_DICT_DIR=<absolute path> (lindera dictionaries, default <root>/data/dicts)');
  console.log('  OKASHI_TOKENIZER_DICT_JA=<id> (日语分词词典：ipadic | ipadic-neologd | unidic | sudachidict)');
  console.log('     未设置时读 data/settings.json 的 tokenizerDictionary；查询类命令用 effectiveJa，');
  console.log('     构建类命令（rebuild/index/enrich-tokens）用 ja。桌面端重建时会自动注入。');
  console.log('  OKASHI_SCAN_CONCURRENCY=<n> (stat 并发，默认 1 串行；U 盘保持默认，健康盘可调高)');
  console.log('  OKASHI_PROCESS_CONCURRENCY=<n> (LRC 读取/解析并发，默认 1 串行；健康盘可调高)');
  console.log('  OKASHI_COMMIT_EVERY_SONGS=<n>');
  console.log(
    '  OKASHI_TTS_ENGINE_PATH=<path> (VOICEVOX 引擎 exe 或安装目录；优先级：--engine > 本变量 > settings.json tts.enginePath > 自动探测)'
  );
  console.log('Note: run `node scripts/fetch-lindera-dicts.mjs` once to download dictionaries.');
}

async function handleSearch(word: string): Promise<void> {
  const analyzer = new LinderaAnalyzer({
    dictDir: resolveDictPaths().dictDir,
    userDictDir: resolveDictPaths().userDictDir,
    // 查询侧用生效值，与现有索引同源（ADR-0020）。
    jaDictKind: await resolveJaDictKindForQuery(),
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

  const groupedBySong = new Map<string, { mediaKind: string; rows: Array<{ time: number; rawText?: string }> }>();
  for (const hit of hits) {
    const group = groupedBySong.get(hit.songId) ?? { mediaKind: hit.mediaKind, rows: [] };
    const tokenSummary = hit.tokens
      .filter((token) => token.matched)
      .map((token) => token.surface)
      .join(', ');
    group.rows.push({
      time: hit.time,
      rawText: tokenSummary.length > 0 ? `${hit.rawText ?? ''}  <${tokenSummary}>` : hit.rawText
    });
    groupedBySong.set(hit.songId, group);
  }

  // 保留 searchAny 的相关性顺序（整词命中置顶）：不再按歌名字母序重排
  const songs = [...groupedBySong.entries()];

  for (const [songId, group] of songs) {
    // 媒体类型只在视频条目上标注：音频侧输出与改动前逐字节一致（回归可比对）
    console.log(group.mediaKind === 'video' ? `${songId}  [video]` : songId);
    const uniqueRows = new Map<string, { time: number; rawText?: string }>();
    for (const row of group.rows) {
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
  const { dbPath, audioDirs, lyricsDirs, videoDirs } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });

  const indexer = new SqliteIndexer({
    dbPath,
    audioDirs,
    lyricsDirs,
    videoDirs,
    // 重建要按用户选中的词典建库（期望值），并由子进程环境变量与主进程对齐（ADR-0020）。
    jaDictKind: await resolveJaDictKindForBuild(),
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
  const { dbPath, audioDirs, lyricsDirs, videoDirs } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });

  const indexer = new SqliteIndexer({
    dbPath,
    audioDirs,
    lyricsDirs,
    videoDirs,
    // 本阶段不跑引擎，但会按含词典标识的键读写 line_token_cache；键必须与
    // 第二阶段的 enrich-tokens 对齐，否则缓存永远不命中（ADR-0020）。
    jaDictKind: await resolveJaDictKindForBuild(),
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
  const jaDictKind = await resolveJaDictKindForBuild();
  const analyzer = new WorkerAnalyzer({ dictDir: paths.dictDir, userDictDir: paths.userDictDir, jaDictKind });
  const { dbPath, audioDirs, lyricsDirs, videoDirs } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });

  console.log('加载分词引擎 (lindera native, worker)...');
  await analyzer.warmup();
  console.log(`分词引擎就绪（日语词典：${jaDictKind}）`);

  const indexer = new SqliteIndexer({
    dbPath,
    audioDirs,
    lyricsDirs,
    videoDirs,
    analyzer,
    // analyzer 用的是这个词典，缓存键必须一致，否则每轮都重新分词。
    jaDictKind,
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
  const { dbPath, audioDirs, lyricsDirs, videoDirs } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });

  const indexer = new SqliteIndexer({
    dbPath,
    audioDirs,
    lyricsDirs,
    videoDirs,
    ...resolveIndexerConcurrency(),
    commitEverySongs: Number(process.env.OKASHI_COMMIT_EVERY_SONGS || '100')
  });

  const result = await indexer.backfillDurations({
    // 音频解码默认串行（ADR-0016）；健康盘可通过 OKASHI_PROCESS_CONCURRENCY 调高。
    concurrency: process.env.OKASHI_PROCESS_CONCURRENCY ? Number(process.env.OKASHI_PROCESS_CONCURRENCY) : undefined,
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

interface TtsCliArgs {
  text?: string;
  enginePath?: string;
  voiceId?: string;
  speed?: number;
  outPath?: string;
  mock: boolean;
}

function parseTtsArgs(rest: string[]): TtsCliArgs {
  const args: TtsCliArgs = { mock: false };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    const takeValue = (flag: string): string => {
      const value = rest[i + 1];
      if (value === undefined) {
        throw new Error(`${flag} 缺少参数值`);
      }
      i += 1;
      return value;
    };
    if (arg === '--enable-mock') {
      args.mock = true;
    } else if (arg === '--engine') {
      args.enginePath = takeValue(arg);
    } else if (arg === '--voice') {
      args.voiceId = takeValue(arg);
    } else if (arg === '--speed') {
      args.speed = Number(takeValue(arg));
    } else if (arg === '--out') {
      args.outPath = takeValue(arg);
    } else if (arg.startsWith('--')) {
      throw new Error(`未知参数: ${arg}`);
    } else if (args.text === undefined) {
      args.text = arg;
    } else {
      throw new Error(`多余的位置参数: ${arg}（text 只需一个，含空格请加引号）`);
    }
  }
  return args;
}

/**
 * `tts <text>` 冒烟子命令（design.md CLI 冒烟 / implement.md 步骤 7）。
 *
 * 引擎路径优先级：`--engine` > `OKASHI_TTS_ENGINE_PATH` > settings.json `tts.enginePath`
 * > 自动探测（注册表 → 默认路径，由 EngineManager 负责）。声线默认第一个角色，
 * `--voice` 或设置页选择可覆盖；语速默认 1.0。结果落盘：`--out` 指定路径，
 * 否则进 `data/tts-cache/`（hash 名，命中即直接复用不重复合成）。
 *
 * 进程归属：CLI 拉起的引擎是 detached 的用户级服务，命令结束后**不回收**
 * （与桌面端「代启动」语义一致）；引擎本来就在线时只借用。
 */
async function handleTts(rest: string[]): Promise<void> {
  let args: TtsCliArgs;
  try {
    args = parseTtsArgs(rest);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
    return;
  }
  if (!args.text) {
    console.error('Missing <text>');
    process.exitCode = 1;
    return;
  }

  const settings = await readTtsSettings();
  const speed = args.speed ?? settings.speed ?? 1.0;
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2.0) {
    console.error(`--speed 超出范围（0.5–2.0）：${String(args.speed)}`);
    process.exitCode = 1;
    return;
  }
  const enginePath = args.enginePath ?? process.env.OKASHI_TTS_ENGINE_PATH ?? settings.enginePath;

  try {
    const client = new VoicevoxEngineClient();
    const manager = new VoicevoxEngineManager({ client, manualPath: enginePath });
    const startedAt = Date.now();
    const started = await manager.ensureRunning({ mock: args.mock });
    const engine = new VoicevoxTtsEngine({ manager, client });

    const voices = await engine.listVoices();
    if (voices.length === 0) {
      console.error('引擎未返回任何声线');
      process.exitCode = 1;
      return;
    }
    const wantedVoiceId = args.voiceId ?? settings.voiceId;
    const voice: Voice | undefined = wantedVoiceId ? voices.find((item) => item.id === wantedVoiceId) : voices[0];
    if (!voice) {
      console.error(
        `未找到声线 id=${wantedVoiceId}；可用：${voices.map((item) => `${item.id}=${item.name}`).join(', ')}`
      );
      process.exitCode = 1;
      return;
    }

    const engineState = started.alreadyRunning ? '已在运行' : `已由 CLI 启动 (pid=${started.pid ?? '?'})`;
    console.log(`引擎: VOICEVOX ${started.version}（${engineState}${args.mock ? '，--enable-mock' : ''}）`);
    console.log(`声线: ${voice.name}（${voice.styleName}, id=${voice.id}）  语速: ${speed}`);

    const root = await findWorkspaceRoot(process.cwd());
    let outPath: string;
    let cacheHit = false;
    let synthesizeMs = 0;
    if (args.outPath) {
      outPath = path.resolve(process.cwd(), args.outPath);
      const synthStart = Date.now();
      const wav = await engine.synthesize({ text: args.text, voiceId: voice.id, speed });
      synthesizeMs = Date.now() - synthStart;
      await mkdir(path.dirname(outPath), { recursive: true });
      await writeFile(outPath, wav);
    } else {
      const cache = new TtsCache({ dir: path.resolve(root, 'data/tts-cache') });
      // 键构造走包内共用函数（与桌面端 ttsService.speak 同一口径，ADR-0037 决策 6）。
      const key = voicevoxCacheKey({
        engineVersion: started.version,
        speakerId: voice.styleId,
        speed,
        text: args.text
      });
      const cached = await cache.get(key);
      outPath = cache.filePath(key);
      if (cached) {
        cacheHit = true;
      } else {
        const synthStart = Date.now();
        const wav = await engine.synthesize({ text: args.text, voiceId: voice.id, speed });
        synthesizeMs = Date.now() - synthStart;
        outPath = await cache.set(key, wav);
      }
    }

    const totalMs = Date.now() - startedAt;
    if (cacheHit) {
      console.log(`缓存命中（未合成），总耗时 ${totalMs}ms`);
    } else {
      console.log(`合成耗时 ${synthesizeMs}ms，总耗时 ${totalMs}ms`);
    }
    console.log(`输出: ${outPath}`);
  } catch (error) {
    if (isTtsError(error)) {
      console.error(`TTS 失败（${error.kind}）: ${error.message}`);
      process.exitCode = 1;
      return;
    }
    throw error;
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

  if (command === 'tts') {
    await handleTts(rest);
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
