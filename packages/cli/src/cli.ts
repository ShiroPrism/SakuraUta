import path from 'node:path';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { hasEnabledWebDavRoots, isWebDavConnection } from '@okashi/core';
import { resolveWorkspacePaths, type ResolvedWorkspacePaths } from '@okashi/core/workspace-settings';
import { SqliteIndexer, isIndexWriteLockedError } from '@okashi/indexer';
import {
  buildSearchCandidates,
  collectPrimaryBaseForms,
  shouldPreferNarrowCandidates,
  LinderaAnalyzer,
  WorkerAnalyzer,
  SEARCH_CANDIDATE_BUDGET,
  SEARCH_CANDIDATE_PRESETS,
  resolveDictPaths,
  resolveJaDictKind,
  resolveZhDictKind,
  type TokenizerDictionarySettings
} from '@okashi/nlp';
import { SqliteSearchService, type SearchHit } from '@okashi/search';
import {
  createLrclibClient,
  createMetingClient,
  parsePlaylistId,
  resolveTrackSource,
  type MetingClient,
  type RemoteTrack
} from '@okashi/music-import';
import { DictionaryStore, importYomitanZip } from '@okashi/dictionary';
import {
  EdgeTtsEngine,
  NodeEdgeTtsClient,
  TtsCache,
  VoicevoxEngineClient,
  VoicevoxTtsEngine,
  edgeCacheKey,
  isTtsError,
  voicevoxCacheKey,
  type TtsEngine,
  type Voice
} from '@okashi/tts';

// ADR-0009：候选分层预算（原文/双路 base 优先，变体填充剩余名额）。
// 常量单一来源于 @okashi/nlp（SEARCH_CANDIDATE_BUDGET），截断动作留在调用点。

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
 * 读取 `data/settings.json`（一次读取，三个消费者共用）。
 *
 * CLI 历史上完全不读 settings.json（只认环境变量），但曲库路径与分词词典选择都是
 * **曲库级配置**：用户从设置页配好路径、再手动跑 `dev:cli -- rebuild`，若不读配置就会
 * 按默认值（`data/library`）解析并**清空真实索引**（审计 A-04）。缺文件/坏 JSON 一律按空处理。
 */
async function readWorkspaceSettings(root: string): Promise<{
  audioDirs?: string[];
  lyricsDirs?: string[];
  videoDirs?: string[];
  subtitleDirs?: string[];
  webdavConnections?: unknown[];
  dictionaryDbPath?: string;
  tokenizerDictionary?: TokenizerDictionarySettings;
  tts?: TtsSettings;
}> {
  try {
    const raw = await readFile(path.resolve(root, 'data/settings.json'), 'utf8');
    return JSON.parse(raw) as {
      audioDirs?: string[];
      lyricsDirs?: string[];
      videoDirs?: string[];
      subtitleDirs?: string[];
      webdavConnections?: unknown[];
      dictionaryDbPath?: string;
      tokenizerDictionary?: TokenizerDictionarySettings;
      tts?: TtsSettings;
    };
  } catch {
    return {};
  }
}

type TtsLanguage = 'ja' | 'en';

interface TtsLanguageSettings {
  engineId?: 'voicevox' | 'edge';
  speed?: number;
  voiceByEngine?: Partial<Record<'voicevox' | 'edge', string>>;
}

/**
 * settings.json 的 TTS 节（与桌面端 ttsService 共用形状，见 design.md）。
 *
 * `languages` 是新形状；旧版顶层 `engineId` / `speed` / `voiceByEngine` 仍读取，
 * 作为日语槽的回退（桌面端首次写入后会迁移成新形状）。
 */
interface TtsSettings {
  engineId?: 'voicevox' | 'edge';
  speed?: number;
  voiceByEngine?: Partial<Record<'voicevox' | 'edge', string>>;
  languages?: Partial<Record<TtsLanguage, TtsLanguageSettings>>;
  voicevox?: { port?: number };
}

/** 日语分词词典选择（读 settings.json 的 `tokenizerDictionary` 节）。 */
async function readTokenizerDictionarySettings(): Promise<TokenizerDictionarySettings> {
  const root = await findWorkspaceRoot(process.cwd());
  return (await readWorkspaceSettings(root)).tokenizerDictionary ?? {};
}

/**
 * 读取 `data/settings.json` 的 `tts` 节。与分词词典同理：声线/语速/引擎路径是
 * 曲库级配置，CLI 的 `tts` 子命令应跟随设置页选择（缺文件/坏 JSON 一律按空处理）。
 */
async function readTtsSettings(): Promise<TtsSettings> {
  const root = await findWorkspaceRoot(process.cwd());
  return (await readWorkspaceSettings(root)).tts ?? {};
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

/** 构建类命令要用的中文词典（期望值）。 */
async function resolveZhDictKindForBuild(): Promise<string> {
  return resolveZhDictKind({
    env: process.env,
    settings: await readTokenizerDictionarySettings(),
    prefer: 'desired'
  });
}

/** 查询类命令要用的中文词典（生效值）。 */
async function resolveZhDictKindForQuery(): Promise<string> {
  return resolveZhDictKind({
    env: process.env,
    settings: await readTokenizerDictionarySettings(),
    prefer: 'effective'
  });
}

/**
 * 解析曲库路径与数据库路径（ADR-0038 决策 6 / 审计 A-04）。
 *
 * 读 `data/settings.json` 后交给 `@okashi/core` 的**单一实现**（与桌面端同源）——
 * 优先级、env 变量名与默认值不再在本文件手抄；env 仍是 override（桌面端重建时注入）。
 * 直接效果：`dev:cli -- rebuild` 不再按默认值解析曲库、**不再清空真实索引**。
 */
async function getWorkspacePaths(): Promise<ResolvedWorkspacePaths> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await readWorkspaceSettings(root);
  return resolveWorkspacePaths({ root, settings, env: process.env });
}

async function assertCliWebDavUnsupported(command: string): Promise<void> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await readWorkspaceSettings(root);
  const connections = (settings.webdavConnections ?? []).filter(isWebDavConnection);
  if (hasEnabledWebDavRoots(connections)) {
    throw new Error(
      `CLI ${command} 暂不支持 WebDAV 扫描根（视频 / 字幕）；请先移除 settings.json 中 webdavConnections 的启用根目录，或改用桌面端索引。`
    );
  }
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
  console.log('  okashi import --plan <url> [--limit <n>]');
  console.log('  okashi dict import <zip-path>');
  console.log('  okashi dict list');
  console.log('  okashi dict remove <dictionary-id>');
  console.log('  okashi dict enable <dictionary-id>');
  console.log('  okashi dict disable <dictionary-id>');
  console.log('  okashi dict lookup <term>');
  console.log(
    '  okashi tts <text> [--lang ja|en] [--engine voicevox|edge] [--port <port>] [--voice <id>] [--speed <0.5-2.0>] [--out <path>]'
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
  console.log('  OKASHI_TOKENIZER_DICT_ZH=<id> (中文分词词典：cc-cedict | jieba；仅用于词汇搜索)');
  console.log('     未设置时读 settings 的 zh / effectiveZh；构建类用 zh，查询类用 effectiveZh。');
  console.log('  OKASHI_SCAN_CONCURRENCY=<n> (stat 并发，默认 1 串行；U 盘保持默认，健康盘可调高)');
  console.log('  OKASHI_PROCESS_CONCURRENCY=<n> (LRC 读取/解析并发，默认 1 串行；健康盘可调高)');
  console.log('  OKASHI_COMMIT_EVERY_SONGS=<n>');
  console.log('Note: run `node scripts/fetch-lindera-dicts.mjs` once to download dictionaries.');
}

async function handleSearch(word: string): Promise<void> {
  const analyzer = new LinderaAnalyzer({
    dictDir: resolveDictPaths().dictDir,
    userDictDir: resolveDictPaths().userDictDir,
    // 查询侧用生效值，与现有索引同源（ADR-0020）。
    jaDictKind: await resolveJaDictKindForQuery(),
    zhDictKind: await resolveZhDictKindForQuery(),
    quiet: false
  });
  const { dbPath } = await getWorkspacePaths();
  const searchService = new SqliteSearchService({ dbPath });

  // 召回编排的单一实现（@okashi/nlp buildSearchCandidates，ADR-0039 / 审计 A-03）：
  // ADR-0009 双路解析 + 三层候选（原文/動詞変形 → token base/surface/读音 → 汉字变体）。
  // CLI 的 flag 组合固化在 SEARCH_CANDIDATE_PRESETS.cli；候选数组由 golden 门禁钉住
  // （pnpm check:search-recall）。返回未截断的完整列表，预算 slice 留在下方调用点。
  const { candidates, narrowCandidates, normalized, analyzed, englishTokens } = await buildSearchCandidates(
    word,
    analyzer,
    SEARCH_CANDIDATE_PRESETS.cli
  );
  const primaryBaseForms = collectPrimaryBaseForms([...analyzed, ...englishTokens]);

  // C6：查询失败不再静默成「无结果」——显式报错并让退出码非零（返回 null 表示已报错）。
  const runSearch = async (terms: string[]): Promise<SearchHit[] | null> => {
    try {
      return (
        (await searchService.searchAny?.(terms.slice(0, SEARCH_CANDIDATE_BUDGET), {
          primaryTerm: word,
          primaryBaseForms
        })) ?? []
      );
    } catch (error) {
      console.error(`Search failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
      return null;
    }
  };

  // 单个长词先查窄候选（去掉由单字 token 派生的候选）；零命中回退完整候选。
  // 判定与 desktop 共用 `shouldPreferNarrowCandidates`，golden 只钉 candidates 数组。
  let hits = shouldPreferNarrowCandidates(analyzed, normalized.normalizedWord)
    ? await runSearch(narrowCandidates)
    : null;
  if (hits && hits.length === 0) {
    hits = await runSearch(candidates);
  }
  if (!hits) {
    hits = await runSearch(candidates);
  }
  if (!hits) {
    return;
  }

  if (hits.length === 0) {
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
  await assertCliWebDavUnsupported('rebuild');
  // 两阶段入库（ADR-0007）：rebuild 不加载分词引擎，
  // 真实 token 由后台 enrich-tokens 补充。
  const { dbPath, audioDirs, lyricsDirs, videoDirs, subtitleDirs } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });

  const indexer = new SqliteIndexer({
    dbPath,
    audioDirs,
    lyricsDirs,
    videoDirs,
    subtitleDirs,
    // 重建要按用户选中的词典建库（期望值），并由子进程环境变量与主进程对齐（ADR-0020）。
    jaDictKind: await resolveJaDictKindForBuild(),
    zhDictKind: await resolveZhDictKindForBuild(),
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
  await assertCliWebDavUnsupported('index');
  // 两阶段入库（ADR-0007）：index 不加载分词引擎。
  const { dbPath, audioDirs, lyricsDirs, videoDirs, subtitleDirs } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });

  const indexer = new SqliteIndexer({
    dbPath,
    audioDirs,
    lyricsDirs,
    videoDirs,
    subtitleDirs,
    // 本阶段不跑引擎，但会按含词典标识的键读写 line_token_cache；键必须与
    // 第二阶段的 enrich-tokens 对齐，否则缓存永远不命中（ADR-0020）。
    jaDictKind: await resolveJaDictKindForBuild(),
    zhDictKind: await resolveZhDictKindForBuild(),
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
  await assertCliWebDavUnsupported('enrich-tokens');
  const paths = resolveDictPaths();
  const jaDictKind = await resolveJaDictKindForBuild();
  const zhDictKind = await resolveZhDictKindForBuild();
  const analyzer = new WorkerAnalyzer({
    dictDir: paths.dictDir,
    userDictDir: paths.userDictDir,
    jaDictKind,
    zhDictKind
  });
  const { dbPath, audioDirs, lyricsDirs, videoDirs, subtitleDirs } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });

  console.log('加载分词引擎 (lindera native, worker)...');
  await analyzer.warmup();
  console.log(`分词引擎就绪（日语词典：${jaDictKind}）`);

  const indexer = new SqliteIndexer({
    dbPath,
    audioDirs,
    lyricsDirs,
    videoDirs,
    subtitleDirs,
    analyzer,
    // analyzer 用的是这个词典，缓存键必须一致，否则每轮都重新分词。
    jaDictKind,
    zhDictKind,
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
  await assertCliWebDavUnsupported('backfill-durations');
  const { dbPath, audioDirs, lyricsDirs, videoDirs, subtitleDirs } = await getWorkspacePaths();
  await mkdir(path.dirname(dbPath), { recursive: true });

  const indexer = new SqliteIndexer({
    dbPath,
    audioDirs,
    lyricsDirs,
    videoDirs,
    subtitleDirs,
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
  lang?: TtsLanguage;
  engineId?: 'voicevox' | 'edge';
  port?: number;
  voiceId?: string;
  speed?: number;
  outPath?: string;
}

function parseTtsArgs(rest: string[]): TtsCliArgs {
  const args: TtsCliArgs = {};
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
    if (arg === '--engine') {
      const engineId = takeValue(arg);
      if (engineId !== 'voicevox' && engineId !== 'edge') {
        throw new Error(`未知引擎: ${engineId}（仅支持 voicevox / edge）`);
      }
      args.engineId = engineId;
    } else if (arg === '--lang') {
      const lang = takeValue(arg);
      if (lang !== 'ja' && lang !== 'en') {
        throw new Error(`未知语言: ${lang}（仅支持 ja / en）`);
      }
      args.lang = lang;
    } else if (arg === '--port') {
      args.port = Number(takeValue(arg));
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
 * `tts <text>` 冒烟子命令：连接用户已启动的 VOICEVOX，或走在线 edge-tts。
 *
 * 语言默认 ja；`--lang en` 只允许 edge。
 * 引擎优先级：`--engine` > settings.json `tts.languages[lang].engineId` > 旧顶层 `tts.engineId` > edge。
 * VOICEVOX 端口优先级：`--port` > settings.json `tts.voicevox.port` > 50021。
 * 声音优先级：`--voice` > 该语言 `voiceByEngine[engineId]` > 首选默认 / 第一个。
 * 语速：`--speed` > 该语言 speed > 1.0。结果落盘：`--out` 指定路径，否则进 `data/tts-cache/`。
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
  const text = args.text;
  const lang: TtsLanguage = args.lang ?? 'ja';

  const settings = await readTtsSettings();
  const languageSettings: TtsLanguageSettings = settings.languages?.[lang] ?? (lang === 'ja' ? settings : {});
  const engineId = args.engineId ?? languageSettings.engineId ?? 'edge';
  if (engineId !== 'voicevox' && engineId !== 'edge') {
    console.error(`未知引擎: ${engineId}（仅支持 voicevox / edge）`);
    process.exitCode = 1;
    return;
  }
  if (lang === 'en' && engineId !== 'edge') {
    console.error('英语 TTS 只支持 edge；请去掉 --engine voicevox 或改用 --lang ja。');
    process.exitCode = 1;
    return;
  }
  const speed = args.speed ?? languageSettings.speed ?? 1.0;
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2.0) {
    console.error(`--speed 超出范围（0.5–2.0）：${String(args.speed)}`);
    process.exitCode = 1;
    return;
  }

  const startedAt = Date.now();
  try {
    let engine: TtsEngine;
    let engineVersion: string | null = null;
    let port: number | null = null;

    if (engineId === 'voicevox') {
      port = args.port ?? settings.voicevox?.port ?? 50021;
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        console.error(`端口无效（1–65535）：${String(port)}`);
        process.exitCode = 1;
        return;
      }
      const client = new VoicevoxEngineClient({ baseUrl: `http://127.0.0.1:${port}` });
      engine = new VoicevoxTtsEngine({ client });
      const status = await engine.status();
      if (status.state !== 'online' || !status.version) {
        console.error(`无法连接 VOICEVOX（127.0.0.1:${port}）。请先启动官方 VOICEVOX 客户端，或确认端口。`);
        process.exitCode = 1;
        return;
      }
      engineVersion = status.version;
    } else {
      engine = new EdgeTtsEngine({
        client: new NodeEdgeTtsClient(),
        localePrefix: lang === 'en' ? 'en-' : 'ja-JP',
        group: lang === 'en' ? (voice) => voice.locale : '日语'
      });
      const status = await engine.status();
      if (status.state !== 'online') {
        console.error('无法连接 edge-tts（在线端点不可达）。检查网络后重试。');
        process.exitCode = 1;
        return;
      }
    }

    const voices = await engine.listVoices();
    if (voices.length === 0) {
      console.error('引擎未返回任何声音');
      process.exitCode = 1;
      return;
    }
    const wantedVoiceId = args.voiceId ?? languageSettings.voiceByEngine?.[engineId];
    const voice: Voice | undefined = wantedVoiceId
      ? voices.find((item) => item.id === wantedVoiceId)
      : lang === 'en'
        ? (voices.find((item) => item.id === 'en-US-AriaNeural') ??
          voices.find((item) => item.group === 'en-US') ??
          voices[0])
        : voices[0];
    if (!voice) {
      console.error(
        `未找到声音 id=${wantedVoiceId}；可用：${voices.map((item) => `${item.id}=${item.name}`).join(', ')}`
      );
      process.exitCode = 1;
      return;
    }

    console.log(
      engineId === 'voicevox'
        ? `引擎: VOICEVOX ${engineVersion}（已连接 127.0.0.1:${port}）`
        : `引擎: edge-tts（${lang === 'en' ? '英语' : '日语'}在线）`
    );
    console.log(`声线: ${voice.name}（id=${voice.id}）  语速: ${speed}`);

    const root = await findWorkspaceRoot(process.cwd());
    let outPath: string;
    let cacheHit = false;
    let synthesizeMs = 0;
    if (args.outPath) {
      outPath = path.resolve(process.cwd(), args.outPath);
      const synthStart = Date.now();
      const result = await engine.synthesize({ text, voiceId: voice.id, speed });
      synthesizeMs = Date.now() - synthStart;
      await mkdir(path.dirname(outPath), { recursive: true });
      await writeFile(outPath, result.data);
    } else {
      const cache = new TtsCache({ dir: path.resolve(root, 'data/tts-cache') });
      const key =
        engineId === 'voicevox'
          ? voicevoxCacheKey({ engineVersion: engineVersion ?? '', voiceId: voice.id, speed, text })
          : edgeCacheKey({ voiceId: voice.id, speed, text });
      const cached = await cache.get(key);
      outPath = cache.filePath(key);
      if (cached) {
        cacheHit = true;
      } else {
        const synthStart = Date.now();
        const result = await engine.synthesize({ text, voiceId: voice.id, speed });
        synthesizeMs = Date.now() - synthStart;
        outPath = await cache.set(key, result.data);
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

interface ImportPlanArgs {
  planUrl?: string;
  limit?: number;
}

function parseImportArgs(rest: string[]): ImportPlanArgs {
  const args: ImportPlanArgs = {};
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
    if (arg === '--plan') {
      args.planUrl = takeValue(arg);
    } else if (arg === '--limit') {
      args.limit = Number(takeValue(arg));
    } else if (arg.startsWith('--')) {
      throw new Error(`未知参数: ${arg}`);
    } else {
      throw new Error(`多余的位置参数: ${arg}（用法：import --plan <url>）`);
    }
  }
  return args;
}

/** 单曲歌词探测（粗粒度：原平台 → LRCLIB），返回人类可读结论。 */
async function probeImportLyrics(
  meting: MetingClient,
  lrclib: ReturnType<typeof createLrclibClient>,
  track: RemoteTrack
): Promise<string> {
  try {
    const payload = await meting.lyric(track.lyricId ?? track.id, track.platform);
    if (payload.lyric && payload.lyric.trim()) {
      return `平台(${track.platform}${payload.tlyric && payload.tlyric.trim() ? '+译文' : ''})`;
    }
  } catch {
    // 回落 LRCLIB
  }
  try {
    const lrc = await lrclib.findLyrics({ title: track.title, artists: track.artists, durationMs: track.durationMs });
    if (lrc && lrc.trim()) return 'LRCLIB';
  } catch (error) {
    return `LRCLIB 失败：${error instanceof Error ? error.message : String(error)}`;
  }
  return '无';
}

/**
 * `import --plan <url>` dry-run 子命令（design.md §8 / ADR-0041）。
 *
 * 只打印歌单信息 + 逐曲「取源/换源 + 歌词」**计划**，**零落盘、零副作用**
 * （不写文件、不改索引；仅做只读网络请求）。`--limit <n>` 可只规划前 n 首。
 * 真实落盘导入在桌面端「导入」视图；本命令是开发 / 运维侧的可行性冒烟。
 */
async function handleImportPlan(rest: string[]): Promise<void> {
  let args: ImportPlanArgs;
  try {
    args = parseImportArgs(rest);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
    return;
  }
  if (!args.planUrl) {
    console.error('Missing <url>（用法：import --plan <url>）');
    process.exitCode = 1;
    return;
  }
  if (args.limit !== undefined && (!Number.isFinite(args.limit) || args.limit < 1)) {
    console.error(`--limit 必须是正整数：${String(args.limit)}`);
    process.exitCode = 1;
    return;
  }

  try {
    const meting = createMetingClient();
    const lrclib = createLrclibClient();
    const playlistId = parsePlaylistId(args.planUrl);
    const playlist = await meting.playlist(playlistId);
    const tracks = args.limit ? playlist.tracks.slice(0, args.limit) : playlist.tracks;

    console.log(`歌单：${playlist.name}（平台=${playlist.platform}, id=${playlist.id}）`);
    console.log(`曲目：${playlist.tracks.length} 首（本轮计划 ${tracks.length} 首）`);

    for (const [index, track] of tracks.entries()) {
      let sourceText;
      try {
        const source = await resolveTrackSource(track, meting);
        sourceText =
          source.resolvedFrom === track.platform ? `主平台(${source.resolvedFrom})` : `换源 → ${source.resolvedFrom}`;
      } catch (error) {
        sourceText = `失败：${error instanceof Error ? error.message : String(error)}`;
      }
      const lyricText = await probeImportLyrics(meting, lrclib, track);
      const playable = track.playable ? '' : `  [平台置灰: ${track.unplayableReason ?? 'unknown'}]`;
      console.log(
        `[${index + 1}] ${track.artists.join('、') || 'Unknown'} - ${track.title}${playable}\n` +
          `    取源: ${sourceText}\n` +
          `    歌词: ${lyricText}`
      );
    }

    console.log('（dry-run：未落盘、未改动索引）');
  } catch (error) {
    console.error(`导入计划失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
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

  // 索引族四条命令共用**一个**锁冲突出口（design §4.6 / AC4）：`IndexWriteLockedError` 必须以
  // 「一行持有者信息 + 非零退出码」呈现。
  // ⚠️ 绝不允许吞成"没有变更"或退出码 0 —— 与 `@okashi/search` 的 `SearchQueryError`
  // 「不得吞成空结果」是同一条纪律：被拒的一方什么都没写，用户必须看得见是谁在持有。
  // 消息文本由 `@okashi/indexer` 一处生成，CLI 不复制判定、也不复制措辞（R6）。
  const indexFamilyHandlers: Record<string, () => Promise<void>> = {
    rebuild: handleRebuild,
    index: handleIndex,
    'backfill-durations': handleBackfillDurations,
    'enrich-tokens': handleEnrichTokens
  };
  const runIndexFamily = indexFamilyHandlers[command];
  if (runIndexFamily) {
    try {
      await runIndexFamily();
    } catch (error) {
      if (!isIndexWriteLockedError(error)) {
        throw error; // 其余错误照旧走 main().catch（不改既有行为）
      }
      console.error(error.message);
      process.exitCode = 1;
    }
    return;
  }

  if (command === 'import') {
    await handleImportPlan(rest);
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
