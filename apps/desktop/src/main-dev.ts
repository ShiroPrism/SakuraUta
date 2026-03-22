import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { parseFile } from 'music-metadata';
import kuromoji from 'kuromoji';
import { SqliteSearchService } from '@okashi/search';
import { KuromojiJpNlpAnalyzer } from '@okashi/jp-nlp';
import { access } from 'node:fs/promises';
import { isJapanese as wanakanaIsJapanese, toHiragana as wanakanaToHiragana, toKana } from 'wanakana';

interface SearchTokenHit {
  surface: string;
  base: string;
  reading?: string;
  pos?: string;
  matched: boolean;
  glosses?: string[];
}

interface SearchHitItem {
  songId: string;
  time: number;
  rawText?: string;
  tokens: SearchTokenHit[];
}

interface GroupedSearchResult {
  songId: string;
  hits: SearchHitItem[];
}

interface QueryTokenMeta {
  surface: string;
  base: string;
  pos: string;
  reading?: string;
}

interface SearchApiResponse {
  results: GroupedSearchResult[];
  query: {
    originalWord: string;
    word: string;
    normalizedByWanakana: boolean;
    candidates: string[];
    tokens: QueryTokenMeta[];
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let searchService: SqliteSearchService | null = null;
let analyzer: KuromojiJpNlpAnalyzer | null = null;
let currentDbPath = '';
let currentJmdictDbPath = '';
let runtimeLibraryDir: string | null = null;
let rebuildInProgress = false;
const rebuildProgress: {
  totalSongs: number;
  processedSongs: number;
  failedSongs: number;
  currentSongId: string;
  message: string;
  completed: boolean;
  startedAt: number;
  finishedAt: number;
} = {
  totalSongs: 0,
  processedSongs: 0,
  failedSongs: 0,
  currentSongId: '',
  message: '',
  completed: true,
  startedAt: 0,
  finishedAt: 0
};
let kuromojiTokenizerPromise: Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null> | null = null;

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

async function getWorkspacePaths(): Promise<{ libraryDir: string; dbPath: string; jmdictDbPath: string }> {
  const root = await findWorkspaceRoot(process.cwd());
  const rawLibraryDir = runtimeLibraryDir ?? process.env.OKASHI_LIBRARY_DIR;
  const libraryDir = rawLibraryDir
    ? path.resolve(root, rawLibraryDir)
    : path.resolve(root, 'data/library');
  const dbPath = process.env.OKASHI_DB_PATH
    ? path.resolve(root, process.env.OKASHI_DB_PATH)
    : path.resolve(root, 'data/okashi.sqlite');
  const jmdictDbPath = path.resolve(root, 'data/jmdict-eng-3.6.2.db');

  return {
    libraryDir,
    dbPath,
    jmdictDbPath
  };
}

async function initializeServices(): Promise<void> {
  const { dbPath, jmdictDbPath } = await getWorkspacePaths();
  currentDbPath = dbPath;
  currentJmdictDbPath = jmdictDbPath;
  analyzer = new KuromojiJpNlpAnalyzer();
  searchService = new SqliteSearchService({ dbPath, jmdictDbPath });
}

function normalizeSearchWord(word: string): {
  originalWord: string;
  normalizedWord: string;
  hiraganaWord: string;
  normalizedByWanakana: boolean;
} {
  const originalWord = word.trim();
  if (!originalWord) {
    return {
      originalWord: '',
      normalizedWord: '',
      hiraganaWord: '',
      normalizedByWanakana: false
    };
  }

  const normalizedWord = wanakanaIsJapanese(originalWord)
    ? originalWord
    : toKana(originalWord, { IMEMode: true });

  return {
    originalWord,
    normalizedWord,
    hiraganaWord: wanakanaToHiragana(normalizedWord),
    normalizedByWanakana: normalizedWord !== originalWord
  };
}

function splitDictionaryCell(value: string): string[] {
  return value
    .split(/\s*\|\s*|\s*；\s*|\s*;\s*|\s*、\s*|\s*／\s*|\s*\/\s*/g)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

async function expandSearchCandidatesWithDictionary(terms: string[]): Promise<string[]> {
  const baseTerms = [...new Set(terms.map((term) => term.trim()).filter((term) => term.length > 0))].slice(0, 16);
  if (baseTerms.length === 0 || !currentJmdictDbPath) {
    return baseTerms;
  }

  const expanded = new Set(baseTerms);
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(currentJmdictDbPath, { readOnly: true });
    const tableRow = db
      .prepare(
        `
          SELECT name
          FROM sqlite_master
          WHERE type = 'table' AND name IN ('jmdict', 'jmdict_examples')
          ORDER BY CASE name WHEN 'jmdict' THEN 0 ELSE 1 END
          LIMIT 1
        `
      )
      .get() as { name?: string } | undefined;

    const tableName = tableRow?.name;
    if (!tableName) {
      return [...expanded].slice(0, 16);
    }

    const columns = db.prepare(`PRAGMA table_info(${tableName});`).all() as Array<{ name: string }>;
    const hasJapanese = columns.some((column) => column.name === 'japanese');
    const hasKanji = columns.some((column) => column.name === 'kanji');
    const hasKana = columns.some((column) => column.name === 'kana');

    const termColumns = [
      hasJapanese ? 'japanese' : null,
      hasKanji ? 'kanji' : null,
      hasKana ? 'kana' : null
    ].filter((column): column is string => Boolean(column));

    if (termColumns.length === 0) {
      return [...expanded].slice(0, 16);
    }

    const whereClause = termColumns.map((column) => `${column} LIKE ?`).join(' OR ');
    const statement = db.prepare(
      `
        SELECT ${termColumns.join(', ')}
        FROM ${tableName}
        WHERE ${whereClause}
        LIMIT 20
      `
    );

    for (const term of baseTerms) {
      const rows = statement.all(...termColumns.map(() => `%${term}%`)) as Array<Record<string, unknown>>;
      for (const row of rows) {
        const rowVariants = new Set<string>();
        for (const column of termColumns) {
          const value = typeof row[column] === 'string' ? row[column].trim() : '';
          if (!value) {
            continue;
          }
          for (const variant of splitDictionaryCell(value)) {
            rowVariants.add(variant);
          }
        }

        if (!rowVariants.has(term)) {
          continue;
        }

        for (const variant of rowVariants) {
          expanded.add(variant);
        }
      }
    }
  } catch {
    return [...expanded].slice(0, 16);
  } finally {
    db?.close();
  }

  return [...expanded].slice(0, 16);
}

async function getKuromojiTokenizer(): Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null> {
  if (!kuromojiTokenizerPromise) {
    kuromojiTokenizerPromise = (async () => {
      try {
        const workspaceRoot = await findWorkspaceRoot(process.cwd());
        const dictCandidates = [
          path.join(__dirname, '..', 'node_modules', 'kuromoji', 'dict'),
          path.join(process.cwd(), 'apps', 'desktop', 'node_modules', 'kuromoji', 'dict'),
          path.join(workspaceRoot, 'apps', 'desktop', 'node_modules', 'kuromoji', 'dict'),
          path.join(workspaceRoot, 'node_modules', 'kuromoji', 'dict')
        ];

        let dictPath = dictCandidates[dictCandidates.length - 1];
        for (const candidate of dictCandidates) {
          try {
            await access(candidate);
            dictPath = candidate;
            break;
          } catch {
            continue;
          }
        }

        return await new Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null>((resolve) => {
          kuromoji.builder({ dicPath: dictPath }).build((error, tokenizer) => {
            if (error || !tokenizer) {
              console.warn('Kuromoji init failed, fallback to token ruby only:', error);
              resolve(null);
              return;
            }
            resolve(tokenizer);
          });
        });
      } catch (error) {
        console.warn('Kuromoji init failed, fallback to token ruby only:', error);
        return null;
      }
    })();
  }

  return kuromojiTokenizerPromise;
}

async function handleResolveAudioPath(songId: string): Promise<string | null> {
  if (!currentDbPath || !songId.trim()) {
    return null;
  }

  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(currentDbPath, { readOnly: true });
    const row = db
      .prepare(
        `
          SELECT audio_path
          FROM song_state
          WHERE song_id = ?
          LIMIT 1
        `
      )
      .get(songId) as { audio_path?: string } | undefined;

    return row?.audio_path ?? null;
  } finally {
    db?.close();
  }
}

function toHiragana(text: string): string {
  return [...text]
    .map((char) => {
      const code = char.charCodeAt(0);
      if (code >= 0x30a1 && code <= 0x30f6) {
        return String.fromCharCode(code - 0x60);
      }
      return char;
    })
    .join('');
}

function containsKanji(text: string): boolean {
  return /[\p{Script=Han}]/u.test(text);
}

function expandVerbPastTeForms(base: string): string[] {
  const word = base.trim();
  if (!word) {
    return [];
  }

  const chars = [...word];
  if (chars.length < 2) {
    return [];
  }

  const last = chars[chars.length - 1];
  const stem = chars.slice(0, -1).join('');
  const forms = new Set<string>();

  if (last === 'る') {
    const prev = chars[chars.length - 2] ?? '';
    const isIchidan = /[いきぎしじちぢにひびぴみりえけげせぜてでねへべぺめれ]/.test(prev);
    if (isIchidan) {
      forms.add(`${stem}た`);
      forms.add(`${stem}て`);
    } else {
      forms.add(`${stem}った`);
      forms.add(`${stem}って`);
      forms.add(`${stem}た`);
      forms.add(`${stem}て`);
    }
  } else if (last === 'う' || last === 'つ') {
    forms.add(`${stem}った`);
    forms.add(`${stem}って`);
  } else if (last === 'む' || last === 'ぶ' || last === 'ぬ') {
    forms.add(`${stem}んだ`);
    forms.add(`${stem}んで`);
  } else if (last === 'く') {
    forms.add(`${stem}いた`);
    forms.add(`${stem}いて`);
  } else if (last === 'ぐ') {
    forms.add(`${stem}いだ`);
    forms.add(`${stem}いで`);
  } else if (last === 'す') {
    forms.add(`${stem}した`);
    forms.add(`${stem}して`);
  }

  return [...forms];
}

function getPosFamily(pos?: string): string {
  if (!pos) {
    return '';
  }

  const normalized = pos.trim();
  if (!normalized) {
    return '';
  }

  return normalized.split('-')[0] ?? '';
}

function pickQueryContentPos(tokens: QueryTokenMeta[]): string {
  for (const token of tokens) {
    const pos = token.pos?.trim() ?? '';
    if (!pos) {
      continue;
    }

    if (pos.startsWith('助詞') || pos.startsWith('助動詞') || pos.startsWith('記号')) {
      continue;
    }

    return pos;
  }

  return '';
}

function isPosCompatible(queryPos: string, hitPos?: string): boolean {
  if (!queryPos || !hitPos) {
    return false;
  }

  const queryFamily = getPosFamily(queryPos);
  const hitFamily = getPosFamily(hitPos);
  if (!queryFamily || !hitFamily) {
    return false;
  }

  if (queryFamily !== hitFamily) {
    return false;
  }

  if (queryPos === hitPos) {
    return true;
  }

  return true;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildFuriganaHtml(rawText: string, tokens: Array<{ surface: string; reading?: string }>): string {
  if (!rawText.trim() || tokens.length === 0) {
    return escapeHtml(rawText);
  }

  let cursor = 0;
  let html = '';

  for (const token of tokens) {
    const surface = token.surface;
    if (!surface) {
      continue;
    }

    const at = rawText.indexOf(surface, cursor);
    if (at < 0) {
      continue;
    }

    if (at > cursor) {
      html += escapeHtml(rawText.slice(cursor, at));
    }

    const hasKanji = /[\p{Script=Han}]/u.test(surface);
    const reading = token.reading ? toHiragana(token.reading) : '';
    if (hasKanji && reading) {
      html += `<ruby>${escapeHtml(surface)}<rt>${escapeHtml(reading)}</rt></ruby>`;
    } else {
      html += escapeHtml(surface);
    }

    cursor = at + surface.length;
  }

  if (cursor < rawText.length) {
    html += escapeHtml(rawText.slice(cursor));
  }

  return html || escapeHtml(rawText);
}

async function buildFuriganaHtmlWithFallback(
  rawText: string,
  tokens: Array<{ surface: string; reading?: string }>
): Promise<string> {
  const fromTokens = buildFuriganaHtml(rawText, tokens);
  if (fromTokens.includes('<ruby>')) {
    return fromTokens;
  }

  const tokenizer = await getKuromojiTokenizer();
  if (!tokenizer) {
    return fromTokens;
  }

  try {
    const kuromojiTokens = tokenizer.tokenize(rawText);
    if (!kuromojiTokens || kuromojiTokens.length === 0) {
      return fromTokens;
    }

    const convertedTokens = kuromojiTokens.map((token) => ({
      surface: token.surface_form,
      reading: token.reading ? toHiragana(token.reading) : undefined
    }));

    const fromKuromoji = buildFuriganaHtml(rawText, convertedTokens);
    return fromKuromoji.includes('<ruby>') ? fromKuromoji : fromTokens;
  } catch {
    return fromTokens;
  }
}

function normalizeImageMimeType(format: string | undefined): string {
  switch (format?.toLowerCase()) {
    case 'image/jpeg':
    case 'jpeg':
    case 'jpg':
      return 'image/jpeg';
    case 'image/png':
    case 'png':
      return 'image/png';
    case 'image/webp':
    case 'webp':
      return 'image/webp';
    case 'image/gif':
    case 'gif':
      return 'image/gif';
    default:
      return 'application/octet-stream';
  }
}

async function handleSongLines(songId: string): Promise<Array<{ time: number; rawText: string; rubyText?: string }>> {
  if (!currentDbPath || !songId.trim()) {
    return [];
  }

  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(currentDbPath, { readOnly: true });
    const rows = db
      .prepare(
        `
          SELECT timestamp AS time, original_text AS raw_text
          FROM song_lyrics
          WHERE song_id = ?
          ORDER BY timestamp ASC
        `
      )
      .all(songId) as Array<{ time: number; raw_text: string }>;

    if (!analyzer) {
      return rows.map((row) => ({
        time: Number(row.time),
        rawText: row.raw_text
      }));
    }

    const rawLines = rows.map((row) => row.raw_text);
    const activeAnalyzer = analyzer;
    const tokenized = activeAnalyzer.analyzeBatch
      ? await activeAnalyzer.analyzeBatch(rawLines)
      : await Promise.all(rawLines.map((line) => activeAnalyzer.analyze(line)));

    const lines = await Promise.all(
      rows.map(async (row, index) => ({
        time: Number(row.time),
        rawText: row.raw_text,
        rubyText: await buildFuriganaHtmlWithFallback(row.raw_text, tokenized[index] ?? [])
      }))
    );

    return lines;
  } finally {
    db?.close();
  }
}

function getAudioMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.m4a') return 'audio/mp4';
  if (ext === '.flac') return 'audio/flac';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.ogg') return 'audio/ogg';
  if (ext === '.aac') return 'audio/aac';
  return 'application/octet-stream';
}

function getImageMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.bmp') return 'image/bmp';
  return 'application/octet-stream';
}

type CoverSource =
  | {
      kind: 'embedded';
      data: Buffer;
      mimeType: string;
    }
  | {
      kind: 'file';
      path: string;
    };

async function parseJsonBody(req: import('node:http').IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) {
    return {};
  }

  return JSON.parse(raw) as Record<string, unknown>;
}

async function containsLrcFile(directory: string): Promise<boolean> {
  const queue: string[] = [directory];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      continue;
    }

    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const absolutePath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(absolutePath);
        continue;
      }

      if (entry.isFile() && entry.name.toLowerCase().endsWith('.lrc')) {
        return true;
      }
    }
  }

  return false;
}

async function runRebuildWithLibraryDir(libraryDir: string): Promise<void> {
  const workspaceRoot = await findWorkspaceRoot(process.cwd());
  rebuildProgress.totalSongs = 0;
  rebuildProgress.processedSongs = 0;
  rebuildProgress.failedSongs = 0;
  rebuildProgress.currentSongId = '';
  rebuildProgress.message = '准备重建索引';
  rebuildProgress.completed = false;
  rebuildProgress.startedAt = Date.now();
  rebuildProgress.finishedAt = 0;

  await new Promise<void>((resolve, reject) => {
    const isWindows = process.platform === 'win32';
    const command = isWindows ? process.env.ComSpec || 'cmd.exe' : 'pnpm';
    const args = isWindows
      ? ['/d', '/s', '/c', 'pnpm --filter @okashi/cli start rebuild']
      : ['--filter', '@okashi/cli', 'start', 'rebuild'];

    const child = spawn(command, args, {
      cwd: workspaceRoot,
      windowsHide: true,
      env: {
        ...process.env,
        OKASHI_LIBRARY_DIR: libraryDir
      },
      stdio: 'pipe'
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) {
          continue;
        }
        console.log(`[rebuild] ${trimmed}`);

        const marker = '[okashi-progress] ';
        const markerIndex = trimmed.indexOf(marker);
        if (markerIndex >= 0) {
          const payload = trimmed.slice(markerIndex + marker.length);
          try {
            const progress = JSON.parse(payload) as {
              totalSongs?: number;
              processedSongs?: number;
              failedSongs?: number;
              currentSongId?: string;
              message?: string;
              completed?: boolean;
            };

            rebuildProgress.totalSongs = Number(progress.totalSongs ?? rebuildProgress.totalSongs);
            rebuildProgress.processedSongs = Number(progress.processedSongs ?? rebuildProgress.processedSongs);
            rebuildProgress.failedSongs = Number(progress.failedSongs ?? rebuildProgress.failedSongs);
            rebuildProgress.currentSongId = String(progress.currentSongId ?? rebuildProgress.currentSongId);
            rebuildProgress.message = String(progress.message ?? rebuildProgress.message);
            rebuildProgress.completed = Boolean(progress.completed ?? rebuildProgress.completed);
          } catch {
            // ignore malformed progress payload
          }
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      console.error(`[rebuild] ${chunk.toString().trim()}`);
    });

    child.on('error', (error) => {
      reject(error);
    });

    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`rebuild exited with code ${code}`));
    });
  });
}

async function resolveEmbeddedCover(audioPath: string): Promise<{ data: Buffer; mimeType: string } | null> {
  try {
    const metadata = await parseFile(audioPath);
    const picture = metadata.common.picture?.find((item) => item.data && item.data.length > 0);
    if (!picture?.data) {
      return null;
    }

    return {
      data: Buffer.from(picture.data),
      mimeType: normalizeImageMimeType(picture.format)
    };
  } catch {
    return null;
  }
}

async function resolveDirectoryCover(audioPath: string): Promise<string | null> {
  const directory = path.dirname(audioPath);
  const candidates = [
    'cover.jpg',
    'cover.jpeg',
    'cover.png',
    'cover.webp',
    'folder.jpg',
    'folder.jpeg',
    'folder.png',
    'folder.webp'
  ];

  for (const fileName of candidates) {
    const candidatePath = path.join(directory, fileName);
    try {
      await access(candidatePath);
      return candidatePath;
    } catch {
      continue;
    }
  }

  return null;
}

async function handleResolveCoverSource(songId: string): Promise<CoverSource | null> {
  const audioPath = await handleResolveAudioPath(songId);
  if (!audioPath) {
    return null;
  }

  const embeddedCover = await resolveEmbeddedCover(audioPath);
  if (embeddedCover) {
    return {
      kind: 'embedded',
      data: embeddedCover.data,
      mimeType: embeddedCover.mimeType
    };
  }

  const directoryCoverPath = await resolveDirectoryCover(audioPath);
  if (directoryCoverPath) {
    return {
      kind: 'file',
      path: directoryCoverPath
    };
  }

  return null;
}

// 处理搜索请求
async function handleSearch(word: string): Promise<SearchApiResponse> {
  const normalizedInput = normalizeSearchWord(word);
  if (!analyzer || !searchService) {
    return {
      results: [],
      query: {
        originalWord: normalizedInput.originalWord,
        word: normalizedInput.normalizedWord,
        normalizedByWanakana: normalizedInput.normalizedByWanakana,
        candidates: [],
        tokens: []
      }
    };
  }

  const analyzed = await analyzer.analyze(normalizedInput.normalizedWord);
  const queryTokens: QueryTokenMeta[] = analyzed.map((token) => ({
    surface: token.surface,
    base: token.base,
    pos: token.pos,
    reading: token.reading
  }));

  // 构建搜索候选词：
  //   1. 用户输入本身（normalizedWord）
  //   2. kuromoji 原形（base）—— 处理所有变形 → 原形的归一化
  //   3. kuromoji 读音的平假名版本 —— 兼容 fallback 索引（base_form = surface, 以假名存储）
  const candidates = new Set<string>();
  if (normalizedInput.normalizedWord) {
    candidates.add(normalizedInput.normalizedWord);
  }
  if (normalizedInput.hiraganaWord && normalizedInput.hiraganaWord !== normalizedInput.normalizedWord) {
    candidates.add(normalizedInput.hiraganaWord);
  }
  const primary = analyzed[0];
  if (primary?.base?.trim()) {
    candidates.add(primary.base.trim());
  }
  if (primary?.reading?.trim()) {
    candidates.add(wanakanaToHiragana(primary.reading.trim()));
  }

  const expandedCandidates = await expandSearchCandidatesWithDictionary([...candidates]);
  const hits = await searchService.searchAny?.(expandedCandidates) ?? [];

  const grouped = new Map<string, SearchHitItem[]>();
  for (const hit of hits) {
    const lines = grouped.get(hit.songId) ?? [];
    lines.push({
      songId: hit.songId,
      time: hit.time,
      rawText: hit.rawText,
      tokens: hit.tokens
    });
    grouped.set(hit.songId, lines);
  }

  const results = [...grouped.entries()].map(([songId, lines]) => ({
    songId,
    hits: lines.sort((left, right) => left.time - right.time)
  }));

  return {
    results,
    query: {
      originalWord: normalizedInput.originalWord,
      word: normalizedInput.normalizedWord,
      normalizedByWanakana: normalizedInput.normalizedByWanakana,
      candidates: expandedCandidates,
      tokens: queryTokens
    }
  };
}

async function handleDictionaryLookup(term: string): Promise<{ term: string; glosses: string[] }> {
  const normalized = term.trim();
  if (!normalized || !currentJmdictDbPath) {
    return { term: normalized, glosses: [] };
  }

  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(currentJmdictDbPath, { readOnly: true });
    const tableRow = db
      .prepare(
        `
          SELECT name
          FROM sqlite_master
          WHERE type = 'table' AND name IN ('jmdict', 'jmdict_examples')
          ORDER BY CASE name WHEN 'jmdict' THEN 0 ELSE 1 END
          LIMIT 1
        `
      )
      .get() as { name?: string } | undefined;

    const tableName = tableRow?.name;
    if (!tableName) {
      return { term: normalized, glosses: [] };
    }

    const columns = db.prepare(`PRAGMA table_info(${tableName});`).all() as Array<{ name: string }>;
    const hasJapanese = columns.some((column) => column.name === 'japanese');
    const hasKanji = columns.some((column) => column.name === 'kanji');
    const hasKana = columns.some((column) => column.name === 'kana');
    const hasEnglish = columns.some((column) => column.name === 'english');
    const hasGloss = columns.some((column) => column.name === 'gloss');

    const termColumns = [
      hasJapanese ? 'japanese' : null,
      hasKanji ? 'kanji' : null,
      hasKana ? 'kana' : null
    ].filter((column): column is string => Boolean(column));

    const glossColumn = hasGloss ? 'gloss' : hasEnglish ? 'english' : null;
    if (termColumns.length === 0 || !glossColumn) {
      return { term: normalized, glosses: [] };
    }

    const whereClause = termColumns.map((column) => `${column} = ?`).join(' OR ');
    const statement = db.prepare(
      `
        SELECT ${glossColumn} AS gloss
        FROM ${tableName}
        WHERE ${whereClause}
        LIMIT 8
      `
    );

    const params = termColumns.map(() => normalized);
    const rows = statement.all(...params) as Array<{ gloss?: string | null }>;
    const glosses = [...new Set(rows.map((row) => (row.gloss ?? '').trim()).filter((item) => item.length > 0))];

    return {
      term: normalized,
      glosses
    };
  } catch {
    return { term: normalized, glosses: [] };
  } finally {
    db?.close();
  }
}

// 创建 HTTP 服务器作为后端 API
async function startServer() {
  await initializeServices();

  const server = createServer(async (req, res) => {
    // 设置 CORS 头
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Content-Type', 'application/json');

    if (req.method === 'OPTIONS') {
      res.writeHead(200);
      res.end();
      return;
    }

    if (req.url?.startsWith('/api/search')) {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const word = url.searchParams.get('word') || '';
      
      try {
        const results = await handleSearch(word);
        res.writeHead(200);
        res.end(JSON.stringify(results));
      } catch (error) {
        console.error('Search error:', error);
        res.writeHead(500);
        res.end(JSON.stringify({ error: 'Search failed' }));
      }
    } else if (req.url?.startsWith('/api/dict')) {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const term = url.searchParams.get('term') || '';

      try {
        const payload = await handleDictionaryLookup(term);
        res.writeHead(200);
        res.end(JSON.stringify(payload));
      } catch (error) {
        console.error('Dictionary lookup error:', error);
        res.writeHead(500);
        res.end(JSON.stringify({ error: 'Dictionary lookup failed' }));
      }
    } else if (req.url === '/api/settings' && req.method === 'GET') {
      try {
        const { libraryDir } = await getWorkspacePaths();
        res.writeHead(200);
        res.end(
          JSON.stringify({
            libraryDir,
            rebuildInProgress,
            rebuildProgress
          })
        );
      } catch (error) {
        console.error('Settings read error:', error);
        res.writeHead(500);
        res.end(JSON.stringify({ error: 'Read settings failed' }));
      }
    } else if (req.url === '/api/settings/library' && req.method === 'POST') {
      if (rebuildInProgress) {
        res.writeHead(409);
        res.end(JSON.stringify({ error: 'Rebuild in progress' }));
        return;
      }

      try {
        const body = await parseJsonBody(req);
        const libraryDir = typeof body.libraryDir === 'string' ? body.libraryDir.trim() : '';
        if (!libraryDir || !path.isAbsolute(libraryDir)) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: 'libraryDir must be an absolute path' }));
          return;
        }

        await access(libraryDir);
        const hasLrc = await containsLrcFile(libraryDir);
        if (!hasLrc) {
          res.writeHead(400);
          res.end(JSON.stringify({ error: '目录中未检测到 .lrc 歌词文件' }));
          return;
        }

        rebuildInProgress = true;
        runtimeLibraryDir = libraryDir;
        await runRebuildWithLibraryDir(libraryDir);
        await initializeServices();

        rebuildProgress.completed = true;
        rebuildProgress.message = '重建完成';
        rebuildProgress.finishedAt = Date.now();

        res.writeHead(200);
        res.end(JSON.stringify({ success: true, libraryDir }));
      } catch (error) {
        console.error('Settings update/rebuild error:', error);
        rebuildProgress.completed = true;
        rebuildProgress.message = `重建失败：${error instanceof Error ? error.message : '未知错误'}`;
        rebuildProgress.finishedAt = Date.now();
        res.writeHead(500);
        res.end(JSON.stringify({ error: '更新路径并重建失败' }));
      } finally {
        rebuildInProgress = false;
      }
    } else if (req.url?.startsWith('/api/audio-path')) {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const songId = url.searchParams.get('songId') || '';

      try {
        const audioPath = await handleResolveAudioPath(songId);
        res.writeHead(200);
        res.end(JSON.stringify({ audioPath }));
      } catch (error) {
        console.error('Resolve audio path error:', error);
        res.writeHead(500);
        res.end(JSON.stringify({ error: 'Resolve audio path failed' }));
      }
    } else if (req.url?.startsWith('/api/audio-file')) {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const songId = url.searchParams.get('songId') || '';

      try {
        const audioPath = await handleResolveAudioPath(songId);
        if (!audioPath) {
          res.writeHead(404);
          res.end(JSON.stringify({ error: 'Audio file not found' }));
          return;
        }

        const fileStat = await stat(audioPath);
        const totalSize = fileStat.size;
        const mimeType = getAudioMimeType(audioPath);
        const rangeHeader = req.headers.range;

        if (rangeHeader) {
          const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
          if (!match) {
            res.writeHead(416);
            res.end();
            return;
          }

          const start = match[1] ? Number(match[1]) : 0;
          const end = match[2] ? Number(match[2]) : totalSize - 1;
          const chunkSize = end - start + 1;

          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${totalSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunkSize),
            'Content-Type': mimeType
          });

          createReadStream(audioPath, { start, end }).pipe(res);
          return;
        }

        res.writeHead(200, {
          'Content-Length': String(totalSize),
          'Content-Type': mimeType,
          'Accept-Ranges': 'bytes'
        });
        createReadStream(audioPath).pipe(res);
      } catch (error) {
        console.error('Audio stream error:', error);
        res.writeHead(500);
        res.end(JSON.stringify({ error: 'Audio stream failed' }));
      }
    } else if (req.url?.startsWith('/api/cover-file')) {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const songId = url.searchParams.get('songId') || '';

      try {
        const coverSource = await handleResolveCoverSource(songId);
        if (!coverSource) {
          res.writeHead(404);
          res.end(JSON.stringify({ error: 'Cover not found' }));
          return;
        }

        if (coverSource.kind === 'embedded') {
          res.writeHead(200, {
            'Content-Length': String(coverSource.data.length),
            'Content-Type': coverSource.mimeType,
            'Cache-Control': 'no-store'
          });
          res.end(coverSource.data);
          return;
        }

        const fileStat = await stat(coverSource.path);
        const mimeType = getImageMimeType(coverSource.path);
        res.writeHead(200, {
          'Content-Length': String(fileStat.size),
          'Content-Type': mimeType,
          'Cache-Control': 'no-store'
        });
        createReadStream(coverSource.path).pipe(res);
      } catch (error) {
        console.error('Cover stream error:', error);
        res.writeHead(500);
        res.end(JSON.stringify({ error: 'Cover stream failed' }));
      }
    } else if (req.url?.startsWith('/api/song-lines')) {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const songId = url.searchParams.get('songId') || '';

      try {
        const lines = await handleSongLines(songId);
        res.writeHead(200);
        res.end(JSON.stringify({ lines }));
      } catch (error) {
        console.error('Song lines error:', error);
        res.writeHead(500);
        res.end(JSON.stringify({ error: 'Song lines failed' }));
      }
    } else if (req.url === '/api/info') {
      res.writeHead(200);
      res.end(JSON.stringify({ version: '0.1.0', mode: 'dev-server' }));
    } else {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Not found' }));
    }
  });

  const PORT = 3001;
  server.listen(PORT, () => {
    console.log(`✓ Backend API server running at http://localhost:${PORT}`);
    console.log(`✓ Open your browser and navigate to http://localhost:5173`);
    console.log(`✓ API endpoint: http://localhost:${PORT}/api/search?word=<keyword>`);
  });
}

startServer().catch(console.error);
