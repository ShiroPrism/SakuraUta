import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import Database from 'better-sqlite3';
import { watch, type FSWatcher } from 'node:fs';

import { spawn } from 'node:child_process';
import kuromoji from 'kuromoji';
import Kuroshiro from 'kuroshiro';
import KuromojiAnalyzer from 'kuroshiro-analyzer-kuromoji';
import { SqliteSearchService } from '@okashi/search';
import { KuromojiJpNlpAnalyzer } from '@okashi/jp-nlp';
import { access } from 'node:fs/promises';
import { toRomaji } from 'wanakana';
import { getAudioMimeType, getImageMimeType, readLyricsMetadataFile, resolveAudioPath, resolveCoverSource } from './services/fileResolver.js';
import { executeSearch, type SearchApiResponse } from './services/searchEngine.js';
import { handleDictionaryRequest, handleSearchRequest } from './services/handlers/queryHandlers.js';
import {
  handleSettingsGetRequest,
  handleSettingsRebuildStatusRequest,
  handleSettingsDictionaryRequest,
  handleSettingsLibraryRequest,
  type SettingsGetContext,
  type SettingsRebuildStatusContext,
  type SettingsDictionaryContext,
  type SettingsLibraryContext
} from './services/handlers/settingsHandlers.js';
import {
  handleAudioFileRequest,
  handleAudioPathRequest,
  handleCoverFileRequest,
  handleLyricsMetadataRequest,
  handleSongLinesRequest,
  handleLineTokensRequest,
  handleWordDetailRequest,
  handleSongsRequest,
  handleSongMetadataRequest,
  handleSongStatsRequest
} from './services/handlers/mediaHandlers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let searchService: SqliteSearchService | null = null;
let analyzer: KuromojiJpNlpAnalyzer | null = null;
let currentDbPath = '';
let currentJmdictDbPath = '';
let runtimeAudioDir: string | null = null;
let runtimeLyricsDir: string | null = null;
let runtimeSamePath: boolean | null = null;
let runtimeJmdictDbPath: string | null = null;
let rebuildInProgress = false;
let autoIndexInProgress = false;
let autoIndexPending = false;
let autoIndexDebounceTimer: NodeJS.Timeout | null = null;
let watcherReady = false;
let watcherError = '';
let watchedPaths: string[] = [];
let lastLibraryChangeAt = 0;
let lastIndexStartedAt = 0;
let lastIndexFinishedAt = 0;
let lastIndexSummary: {
  scannedSongs: number;
  indexedSongs: number;
  skippedSongs: number;
  removedSongs: number;
  failedSongs: number;
  durationMs: number;
} | null = null;
const AUTO_INDEX_DEBOUNCE_MS = 2000;
const WATCHED_FILE_EXTENSIONS = new Set(['.lrc', '.mp3', '.flac', '.wav', '.m4a', '.ogg', '.aac', '.opus']);
const libraryWatchers: FSWatcher[] = [];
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
let kuroshiroPromise: Promise<Kuroshiro | null> | null = null;

function resolveKuroshiroCtor(): new () => Kuroshiro {
  const candidate = Kuroshiro as unknown as { default?: unknown };
  const ctor = (candidate?.default ?? Kuroshiro) as unknown;
  if (typeof ctor !== 'function') {
    throw new TypeError('Invalid Kuroshiro constructor export');
  }
  return ctor as new () => Kuroshiro;
}

function shouldWatchFileChange(fileName: string | Buffer | null): boolean {
  if (!fileName) {
    return true;
  }

  const normalized = fileName.toString().trim();
  if (!normalized) {
    return true;
  }

  const ext = path.extname(normalized).toLowerCase();
  if (!ext) {
    return true;
  }

  return WATCHED_FILE_EXTENSIONS.has(ext);
}

async function findWorkspaceRoot(startDir: string): Promise<string> {
  const configuredRoot = process.env.OKASHI_APP_ROOT?.trim();
  if (configuredRoot) {
    return path.resolve(configuredRoot);
  }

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
  audioDir: string;
  lyricsDir: string;
  samePath: boolean;
  dbPath: string;
  jmdictDbPath: string;
}> {
  const root = await findWorkspaceRoot(process.cwd());
  const rawAudioDir = runtimeAudioDir ?? process.env.OKASHI_AUDIO_DIR ?? process.env.OKASHI_LIBRARY_DIR;
  const audioDir = rawAudioDir
    ? path.resolve(root, rawAudioDir)
    : path.resolve(root, 'data/library');
  const rawLyricsDir = runtimeLyricsDir ?? process.env.OKASHI_LYRICS_DIR;
  const lyricsDir = rawLyricsDir
    ? path.resolve(root, rawLyricsDir)
    : audioDir;
  const samePath = runtimeSamePath ?? path.normalize(audioDir).toLowerCase() === path.normalize(lyricsDir).toLowerCase();
  const dbPath = process.env.OKASHI_DB_PATH
    ? path.resolve(root, process.env.OKASHI_DB_PATH)
    : path.resolve(root, 'data/okashi.sqlite');
  const rawJmdictDbPath = runtimeJmdictDbPath ?? process.env.OKASHI_JMDICT_DB_PATH;
  const jmdictDbPath = rawJmdictDbPath
    ? path.resolve(root, rawJmdictDbPath)
    : path.resolve(root, 'data/jmdict-eng-3.6.2.db');

  return {
    audioDir,
    lyricsDir,
    samePath,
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

async function getKuromojiTokenizer(): Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null> {
  if (!kuromojiTokenizerPromise) {
    kuromojiTokenizerPromise = (async () => {
      try {
        const dictPath = await resolveKuromojiDictPath();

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

async function resolveKuromojiDictPath(): Promise<string> {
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

  return dictPath;
}

async function getKuroshiro(): Promise<Kuroshiro | null> {
  if (!kuroshiroPromise) {
    kuroshiroPromise = (async () => {
      try {
        const dictPath = await resolveKuromojiDictPath();
        const KuroshiroCtor = resolveKuroshiroCtor();
        const kuroshiro = new KuroshiroCtor();
        await kuroshiro.init(new KuromojiAnalyzer({ dictPath }));
        return kuroshiro;
      } catch (error) {
        console.warn('Kuroshiro init failed, fallback to token romaji:', error);
        return null;
      }
    })();
  }

  return kuroshiroPromise;
}

const handleResolveAudioPath = (songId: string): Promise<string | null> => resolveAudioPath(currentDbPath, songId);
const handleResolveCoverSource = (songId: string) => resolveCoverSource(currentDbPath, songId);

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

const SMALL_KANA_PATTERN = /[ゃゅょぁぃぅぇぉゎゕゖゝゞゟ]/;
const HIRAGANA_PATTERN = /[\u3041-\u309f]/;

type RomajiUnit =
  | {
      type: 'kana';
      value: string;
    }
  | {
      type: 'literal';
      value: string;
    };

function splitTextIntoRomajiUnits(text: string): RomajiUnit[] {
  const units: RomajiUnit[] = [];
  let literalBuffer = '';

  const flushLiteralBuffer = () => {
    const trimmed = literalBuffer.trim();
    if (trimmed) {
      units.push({ type: 'literal', value: trimmed });
    }
    literalBuffer = '';
  };

  for (const char of text) {
    if (/\s/u.test(char)) {
      flushLiteralBuffer();
      continue;
    }

    if (HIRAGANA_PATTERN.test(char)) {
      flushLiteralBuffer();

      const last = units[units.length - 1];
      if (
        SMALL_KANA_PATTERN.test(char) &&
        last?.type === 'kana' &&
        last.value !== 'っ'
      ) {
        last.value += char;
        continue;
      }

      units.push({ type: 'kana', value: char });
      continue;
    }

    literalBuffer += char;
  }

  flushLiteralBuffer();
  return units;
}

function formatKanaAsSpacedRomaji(kanaText: string): string | undefined {
  const normalizedKana = toHiragana(kanaText).trim();
  if (!normalizedKana) {
    return undefined;
  }

  const units = splitTextIntoRomajiUnits(normalizedKana);
  const romajiParts = units
    .map((unit, index) => {
      const chunk = unit.value;
      if (!chunk) {
        return '';
      }

      if (unit.type === 'literal') {
        return chunk;
      }

      if (chunk === 'っ') {
        const nextKana = units.slice(index + 1).find((candidate) => candidate.type === 'kana')?.value;
        const nextRomaji = nextKana ? toRomaji(nextKana).trim() : '';
        const consonantCluster = nextRomaji.match(/^[^aeiou]+/i)?.[0] ?? '';
        return consonantCluster ? `'${consonantCluster}` : `'`;
      }

      return toRomaji(chunk).trim();
    })
    .filter((part) => part.length > 0);

  return romajiParts.length > 0 ? romajiParts.join(' ') : undefined;
}

function restoreLatinSpacingFromRawText(romajiText: string, rawText: string): string {
  const latinPhrases = rawText.match(/[A-Za-z]+(?:\s+[A-Za-z]+)*/g) ?? [];
  if (latinPhrases.length === 0) {
    return romajiText;
  }

  let restored = romajiText;
  for (const phrase of latinPhrases) {
    const compact = phrase.replace(/\s+/g, '');
    if (!compact) {
      continue;
    }

    const compactPattern = new RegExp(compact.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    restored = restored.replace(compactPattern, phrase);
  }

  return restored;
}

async function buildRomajiTextWithFallback(
  rawText: string,
  tokens: Array<{ surface: string; reading?: string }>
): Promise<string | undefined> {
  const normalized = rawText.trim();
  if (!normalized) {
    return undefined;
  }

  const kuroshiro = await getKuroshiro();
  if (kuroshiro) {
    try {
      const hiragana = await kuroshiro.convert(rawText, { to: 'hiragana' });
      const normalizedRomaji = formatKanaAsSpacedRomaji(hiragana);

      if (normalizedRomaji) {
        return restoreLatinSpacingFromRawText(normalizedRomaji, rawText);
      }
    } catch {
      // fallback below
    }
  }

  const readings = tokens
    .map((token) => {
      const reading = token.reading ? toHiragana(token.reading) : '';
      if (reading) {
        return reading;
      }
      return token.surface ?? '';
    })
    .join('')
    .trim();

  if (!readings) {
    return undefined;
  }

  const fallback = formatKanaAsSpacedRomaji(readings);
  return fallback ? restoreLatinSpacingFromRawText(fallback, rawText) : undefined;
}

async function handleSongLines(songId: string): Promise<Array<{ time: number; rawText: string; rubyText?: string; romajiText?: string }>> {
  if (!currentDbPath || !songId.trim()) {
    return [];
  }

  let db: Database.Database | undefined;
  try {
    db = new Database(currentDbPath, { readonly: true });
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
      const lines = await Promise.all(
        rows.map(async (row) => ({
          time: Number(row.time),
          rawText: row.raw_text,
          romajiText: await buildRomajiTextWithFallback(row.raw_text, [])
        }))
      );

      return lines;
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
        rubyText: await buildFuriganaHtmlWithFallback(row.raw_text, tokenized[index] ?? []),
        romajiText: await buildRomajiTextWithFallback(row.raw_text, tokenized[index] ?? [])
      }))
    );

    return lines;
  } finally {
    db?.close();
  }
}

interface SongListItem {
  songId: string;
  audioPath: string;
  fileSize: number;
  modifiedAt: number;
  duration: number;
}

async function handleAllSongs(): Promise<SongListItem[]> {
  if (!currentDbPath) {
    return [];
  }

  let db: Database.Database | undefined;
  try {
    db = new Database(currentDbPath, { readonly: true });
    try {
      const rows = db
        .prepare(
          `
            SELECT song_id, audio_path, file_size_bytes, modified_at_ms, duration_sec
            FROM song_state
            ORDER BY song_id ASC
          `
        )
        .all() as Array<{
        song_id: string;
        audio_path: string;
        file_size_bytes?: number;
        modified_at_ms?: number;
        duration_sec?: number;
      }>;

      return rows.map((row) => ({
        songId: row.song_id,
        audioPath: row.audio_path,
        fileSize: Number(row.file_size_bytes ?? 0),
        modifiedAt: Number(row.modified_at_ms ?? 0),
        duration: Number(row.duration_sec ?? 0)
      }));
    } catch {
      const rows = db
        .prepare(
          `
            SELECT song_id, audio_path
            FROM song_state
            ORDER BY song_id ASC
          `
        )
        .all() as Array<{ song_id: string; audio_path: string }>;

      return rows.map((row) => ({
        songId: row.song_id,
        audioPath: row.audio_path,
        fileSize: 0,
        modifiedAt: 0,
        duration: 0
      }));
    }
  } finally {
    db?.close();
  }
}

interface SongMetadata {
  songId: string;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
}

async function handleSongMetadata(songId: string): Promise<SongMetadata | null> {
  if (!currentDbPath || !songId.trim()) {
    return null;
  }

  const audioPath = await resolveAudioPath(currentDbPath, songId);
  if (!audioPath) {
    return null;
  }

  // Fallback: parse from songId (format: "Artist - Title")
  const fallbackParts = songId.split(' - ');
  const fallbackArtist = fallbackParts[0] || 'Unknown Artist';
  const fallbackTitle = fallbackParts.slice(1).join(' - ') || songId;

  try {
    const { parseFile } = await import('music-metadata');
    const metadata = await parseFile(audioPath);

    return {
      songId,
      title: metadata.common.title || fallbackTitle,
      artist: metadata.common.artist || fallbackArtist,
      album: metadata.common.album || '',
      hasCover: (metadata.common.picture?.length ?? 0) > 0
    };
  } catch {
    // ID3 parse failed, use fallback
    return {
      songId,
      title: fallbackTitle,
      artist: fallbackArtist,
      album: '',
      hasCover: false
    };
  }
}

async function handleLyricsMetadata(songId: string) {
  if (!currentDbPath || !songId.trim()) {
    return null;
  }

  return readLyricsMetadataFile(currentDbPath, songId);
}

const KANA_CHAR_PATTERN = /[\u3040-\u30ff]/;
const containsKanaChars = (text: string) => KANA_CHAR_PATTERN.test(text);

interface LineTokensResult {
  songId: string;
  time: number;
  rawText: string;
  rubyText?: string;
  romajiText?: string;
  translationText?: string;
  tokens: Array<{
    surface: string;
    base: string;
    reading?: string;
    pos?: string;
    romaji?: string;
    glosses?: string[];
  }>;
}

async function handleLineTokens(songId: string, time: number): Promise<LineTokensResult | null> {
  if (!currentDbPath || !songId.trim()) {
    return null;
  }

  let db: Database.Database | undefined;
  try {
    db = new Database(currentDbPath, { readonly: true });

    // Find the lyric line at the given time (with small tolerance)
    const tolerance = 0.05;
    const rows = db
      .prepare(
        `
          SELECT id, timestamp AS time, original_text AS raw_text
          FROM song_lyrics
          WHERE song_id = ? AND ABS(timestamp - ?) < ?
          ORDER BY ABS(timestamp - ?) ASC
          LIMIT 2
        `
      )
      .all(songId, time, tolerance, time) as Array<{ id: number; time: number; raw_text: string }>;

    if (rows.length === 0) {
      return null;
    }

    // Determine primary line (Japanese) and translation
    const japaneseRow = rows.find((r) => containsKanaChars(r.raw_text)) ?? rows[0];
    const translationRow = rows.find((r) => r !== japaneseRow && !containsKanaChars(r.raw_text));

    // Get tokens for the Japanese line from lyric_tokens table
    const tokenRows = db
      .prepare(
        `
          SELECT token_index, surface, base_form, reading, pos
          FROM lyric_tokens
          WHERE lyric_id = ?
          ORDER BY token_index ASC
        `
      )
      .all(japaneseRow.id) as Array<{
      token_index: number;
      surface: string;
      base_form: string;
      reading: string | null;
      pos: string | null;
    }>;

    // Lookup glosses for all tokens from JMDict
    const baseFormSet = new Set(tokenRows.map((t) => t.base_form).filter((b) => b));
    const glossMap = await lookupGlossesForTokens([...baseFormSet]);

    // Build tokens array with romaji
    const tokens = await Promise.all(
      tokenRows.map(async (row) => {
        const reading = row.reading ?? undefined;
        let romaji: string | undefined;
        if (reading) {
          romaji = toRomaji(reading);
        }
        return {
          surface: row.surface,
          base: row.base_form,
          reading,
          pos: row.pos ?? undefined,
          romaji,
          glosses: glossMap.get(row.base_form)
        };
      })
    );

    // Build ruby and romaji text for display
    const displayTokens = tokenRows.map((t) => ({
      surface: t.surface,
      reading: t.reading ?? undefined
    }));
    const rubyText = await buildFuriganaHtmlWithFallback(japaneseRow.raw_text, displayTokens);
    const romajiText = await buildRomajiTextWithFallback(japaneseRow.raw_text, displayTokens);

    return {
      songId,
      time: Number(japaneseRow.time),
      rawText: japaneseRow.raw_text,
      rubyText,
      romajiText,
      translationText: translationRow?.raw_text,
      tokens
    };
  } finally {
    db?.close();
  }
}

function splitDictionaryVariants(value: string | null | undefined): string[] {
  return (value ?? '')
    .split('|')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function rowMatchesDictionaryTerm(
  row: Record<string, string | null | undefined>,
  term: string,
  termColumns: string[]
): boolean {
  return termColumns.some((column) => splitDictionaryVariants(row[column]).includes(term));
}

async function lookupGlossesForTokens(terms: string[]): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (terms.length === 0 || !currentJmdictDbPath) {
    return result;
  }

  let jmdictDb: Database.Database | undefined;
  try {
    jmdictDb = new Database(currentJmdictDbPath, { readonly: true });
    const tableRow = jmdictDb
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
      return result;
    }

    const columns = jmdictDb.prepare(`PRAGMA table_info(${tableName});`).all() as Array<{ name: string }>;
    const hasJapanese = columns.some((col) => col.name === 'japanese');
    const hasKanji = columns.some((col) => col.name === 'kanji');
    const hasKana = columns.some((col) => col.name === 'kana');
    const hasEnglish = columns.some((col) => col.name === 'english');
    const hasGloss = columns.some((col) => col.name === 'gloss');

    const termColumns = [hasJapanese ? 'japanese' : null, hasKanji ? 'kanji' : null, hasKana ? 'kana' : null].filter(
      (col): col is string => Boolean(col)
    );

    const glossColumn = hasGloss ? 'gloss' : hasEnglish ? 'english' : null;
    if (termColumns.length === 0 || !glossColumn) {
      return result;
    }

    const likeWhere = termColumns.map((col) => `${col} LIKE '%' || ? || '%'`).join(' OR ');
    const statement = jmdictDb.prepare(
      `
        SELECT ${termColumns.join(', ')}, ${glossColumn} AS gloss
        FROM ${tableName}
        WHERE ${likeWhere}
        LIMIT 20
      `
    );

    for (const term of terms) {
      const rows = statement.all(...termColumns.map(() => term)) as Array<Record<string, string | null | undefined> & { gloss?: string | null }>;
      const glosses = [
        ...new Set(
          rows
            .filter((row) => rowMatchesDictionaryTerm(row, term, termColumns))
            .map((row) => (row.gloss ?? '').trim())
            .filter((value) => value.length > 0)
        )
      ];
      if (glosses.length > 0) {
        result.set(term, glosses);
      }
    }
  } catch {
    return result;
  } finally {
    jmdictDb?.close();
  }

  return result;
}

interface WordDetailEntry {
  kanji: string[];
  kana: string[];
  pos?: string[];
  glosses: string[];
}

interface WordDetailResult {
  term: string;
  entries: WordDetailEntry[];
}

async function handleWordDetail(term: string): Promise<WordDetailResult> {
  const normalized = term.trim();
  if (!normalized || !currentJmdictDbPath) {
    return { term: normalized, entries: [] };
  }

  let jmdictDb: Database.Database | undefined;
  try {
    jmdictDb = new Database(currentJmdictDbPath, { readonly: true });
    const tableRow = jmdictDb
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
      return { term: normalized, entries: [] };
    }

    const columns = jmdictDb.prepare(`PRAGMA table_info(${tableName});`).all() as Array<{ name: string }>;
    const hasJapanese = columns.some((col) => col.name === 'japanese');
    const hasKanji = columns.some((col) => col.name === 'kanji');
    const hasKana = columns.some((col) => col.name === 'kana');
    const hasEnglish = columns.some((col) => col.name === 'english');
    const hasGloss = columns.some((col) => col.name === 'gloss');
    const hasPos = columns.some((col) => col.name === 'pos');

    const termColumns = [hasJapanese ? 'japanese' : null, hasKanji ? 'kanji' : null, hasKana ? 'kana' : null].filter(
      (col): col is string => Boolean(col)
    );

    const glossColumn = hasGloss ? 'gloss' : hasEnglish ? 'english' : null;
    if (termColumns.length === 0 || !glossColumn) {
      return { term: normalized, entries: [] };
    }

    // Build select columns
    const selectCols = [
      hasKanji ? 'kanji' : null,
      hasKana ? 'kana' : null,
      hasJapanese ? 'japanese' : null,
      glossColumn ? `${glossColumn} AS gloss` : null,
      hasPos ? 'pos' : null
    ]
      .filter((c): c is string => Boolean(c))
      .join(', ');

    const likeWhere = termColumns.map((col) => `${col} LIKE '%' || ? || '%'`).join(' OR ');
    const statement = jmdictDb.prepare(
      `
        SELECT ${selectCols}
        FROM ${tableName}
        WHERE ${likeWhere}
        LIMIT 50
      `
    );

    const rows = statement.all(...termColumns.map(() => normalized)) as Array<{
      kanji?: string | null;
      kana?: string | null;
      japanese?: string | null;
      gloss?: string | null;
      pos?: string | null;
    }>;

    // Group by unique kanji+kana combination
    const entryMap = new Map<string, WordDetailEntry>();
    for (const row of rows.filter((candidate) => rowMatchesDictionaryTerm(candidate, normalized, termColumns))) {
      const kanjiVal = row.kanji ?? row.japanese ?? '';
      const kanaVal = row.kana ?? '';
      const key = `${kanjiVal}|${kanaVal}`;

      let entry = entryMap.get(key);
      if (!entry) {
        entry = {
          kanji: kanjiVal ? [kanjiVal] : [],
          kana: kanaVal ? [kanaVal] : [],
          glosses: []
        };
        entryMap.set(key, entry);
      }

      if (row.gloss) {
        const glossVal = row.gloss.trim();
        if (glossVal && !entry.glosses.includes(glossVal)) {
          entry.glosses.push(glossVal);
        }
      }

      if (row.pos && hasPos) {
        if (!entry.pos) {
          entry.pos = [];
        }
        const posVal = row.pos.trim();
        if (posVal && !entry.pos.includes(posVal)) {
          entry.pos.push(posVal);
        }
      }
    }

    return {
      term: normalized,
      entries: [...entryMap.values()]
    };
  } catch {
    return { term: normalized, entries: [] };
  } finally {
    jmdictDb?.close();
  }
}

function clearAutoIndexDebounceTimer(): void {
  if (!autoIndexDebounceTimer) {
    return;
  }

  clearTimeout(autoIndexDebounceTimer);
  autoIndexDebounceTimer = null;
}

function stopLibraryWatchers(): void {
  clearAutoIndexDebounceTimer();
  while (libraryWatchers.length > 0) {
    const watcher = libraryWatchers.pop();
    watcher?.close();
  }
  watchedPaths = [];
  watcherReady = false;
}

async function runIncrementalIndexWithPaths(audioDir: string, lyricsDir: string, samePath: boolean): Promise<{
  scannedSongs: number;
  indexedSongs: number;
  skippedSongs: number;
  removedSongs: number;
  failedSongs: number;
  durationMs: number;
}> {
  const workspaceRoot = await findWorkspaceRoot(process.cwd());
  const startedAt = Date.now();
  let parsedSummary: {
    scannedSongs: number;
    indexedSongs: number;
    skippedSongs: number;
    removedSongs: number;
    failedSongs: number;
  } | null = null;

  await new Promise<void>((resolve, reject) => {
    const isWindows = process.platform === 'win32';
    const command = isWindows ? process.env.ComSpec || 'cmd.exe' : 'pnpm';
    const args = isWindows
      ? ['/d', '/s', '/c', 'pnpm --filter @okashi/cli start index']
      : ['--filter', '@okashi/cli', 'start', 'index'];

    const child = spawn(command, args, {
      cwd: workspaceRoot,
      windowsHide: true,
      env: {
        ...process.env,
        OKASHI_LIBRARY_DIR: audioDir,
        OKASHI_AUDIO_DIR: audioDir,
        OKASHI_LYRICS_DIR: samePath ? audioDir : lyricsDir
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

        console.log(`[index] ${trimmed}`);
        const marker = '[okashi-index-summary] ';
        const markerIndex = trimmed.indexOf(marker);
        if (markerIndex < 0) {
          continue;
        }

        const payload = trimmed.slice(markerIndex + marker.length);
        try {
          const parsed = JSON.parse(payload) as {
            scannedSongs?: number;
            indexedSongs?: number;
            skippedSongs?: number;
            removedSongs?: number;
            failedSongs?: number;
          };

          parsedSummary = {
            scannedSongs: Number(parsed.scannedSongs ?? 0),
            indexedSongs: Number(parsed.indexedSongs ?? 0),
            skippedSongs: Number(parsed.skippedSongs ?? 0),
            removedSongs: Number(parsed.removedSongs ?? 0),
            failedSongs: Number(parsed.failedSongs ?? 0)
          };
        } catch {
          // ignore malformed marker payload
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      console.error(`[index] ${chunk.toString().trim()}`);
    });

    child.on('error', (error) => {
      reject(error);
    });

    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`index exited with code ${code}`));
    });
  });

  const durationMs = Date.now() - startedAt;
  const summary = parsedSummary ?? {
    scannedSongs: 0,
    indexedSongs: 0,
    skippedSongs: 0,
    removedSongs: 0,
    failedSongs: 0
  };

  return {
    scannedSongs: summary.scannedSongs,
    indexedSongs: summary.indexedSongs,
    skippedSongs: summary.skippedSongs,
    removedSongs: summary.removedSongs,
    failedSongs: summary.failedSongs,
    durationMs
  };
}

async function triggerAutoIndexNow(): Promise<void> {
  if (autoIndexInProgress || rebuildInProgress || !autoIndexPending) {
    return;
  }

  autoIndexPending = false;
  autoIndexInProgress = true;
  lastIndexStartedAt = Date.now();

  try {
    const { audioDir, lyricsDir, samePath } = await getWorkspacePaths();
    const summary = await runIncrementalIndexWithPaths(audioDir, lyricsDir, samePath);
    await initializeServices();
    lastIndexSummary = summary;
    watcherError = '';
  } catch (error) {
    watcherError = `自动增量索引失败：${error instanceof Error ? error.message : '未知错误'}`;
    console.error(watcherError);
  } finally {
    autoIndexInProgress = false;
    lastIndexFinishedAt = Date.now();
    if (autoIndexPending && !rebuildInProgress) {
      scheduleAutoIndex('pending-change');
    }
  }
}

function scheduleAutoIndex(reason: string): void {
  autoIndexPending = true;
  lastLibraryChangeAt = Date.now();

  if (rebuildInProgress) {
    return;
  }

  clearAutoIndexDebounceTimer();
  autoIndexDebounceTimer = setTimeout(() => {
    void triggerAutoIndexNow();
  }, AUTO_INDEX_DEBOUNCE_MS);

  console.log(`[watch] change queued (${reason})`);
}

async function startLibraryWatchers(audioDir: string, lyricsDir: string): Promise<void> {
  stopLibraryWatchers();

  const watchTargets = [...new Set([audioDir, lyricsDir].map((item) => path.resolve(item)))];
  for (const target of watchTargets) {
    await access(target);
    const watcher = watch(
      target,
      { recursive: true },
      (eventType, fileName) => {
        if (!shouldWatchFileChange(fileName)) {
          return;
        }

        const watchedFile = fileName ? fileName.toString() : '(unknown)';
        scheduleAutoIndex(`${eventType}:${watchedFile}`);
      }
    );

    watcher.on('error', (error) => {
      watcherError = `目录监听异常：${error instanceof Error ? error.message : '未知错误'}`;
      console.error(watcherError);
      watcherReady = false;
    });

    libraryWatchers.push(watcher);
    watchedPaths.push(target);
  }

  watcherReady = libraryWatchers.length > 0;
}

async function runRebuildWithPaths(audioDir: string, lyricsDir: string, samePath: boolean): Promise<void> {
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
    const REBUILD_TIMEOUT_MS = 2 * 60 * 60 * 1000;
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
        OKASHI_LIBRARY_DIR: audioDir,
        OKASHI_AUDIO_DIR: audioDir,
        OKASHI_LYRICS_DIR: samePath ? audioDir : lyricsDir
      },
      stdio: 'pipe'
    });

    let settled = false;
    const finish = (error?: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      if (error) {
        reject(error);
        return;
      }
      resolve();
    };

    const timeout = setTimeout(() => {
      child.kill();
      finish(new Error('rebuild timeout'));
    }, REBUILD_TIMEOUT_MS);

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
      finish(error);
    });

    child.on('exit', (code) => {
      if (code === 0) {
        finish();
        return;
      }
      finish(new Error(`rebuild exited with code ${code}`));
    });
  });
}

function launchLibraryRebuildTask(audioDir: string, lyricsDir: string, samePath: boolean): void {
  void (async () => {
    try {
      await runRebuildWithPaths(audioDir, lyricsDir, samePath);
      await initializeServices();
      await startLibraryWatchers(audioDir, lyricsDir);

      rebuildProgress.completed = true;
      rebuildProgress.message = '重建完成';
      rebuildProgress.finishedAt = Date.now();
    } catch (error) {
      console.error('Settings update/rebuild error:', error);
      rebuildProgress.completed = true;
      rebuildProgress.message = `重建失败：${error instanceof Error ? error.message : '未知错误'}`;
      rebuildProgress.finishedAt = Date.now();
    } finally {
      rebuildInProgress = false;
      if (autoIndexPending) {
        scheduleAutoIndex('rebuild-finished');
      }
    }
  })();
}

// 处理搜索请求
async function handleSearch(word: string): Promise<SearchApiResponse> {
  return executeSearch(word, analyzer, searchService, currentJmdictDbPath);
}

async function handleDictionaryLookup(term: string): Promise<{ term: string; glosses: string[] }> {
  const normalized = term.trim();
  if (!normalized || !currentJmdictDbPath) {
    return { term: normalized, glosses: [] };
  }

  let db: Database.Database | undefined;
  try {
    db = new Database(currentJmdictDbPath, { readonly: true });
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
  const initialPaths = await getWorkspacePaths();
  try {
    await startLibraryWatchers(initialPaths.audioDir, initialPaths.lyricsDir);
  } catch (error) {
    watcherError = `初始化目录监听失败：${error instanceof Error ? error.message : '未知错误'}`;
    console.error(watcherError);
  }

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

    if (await handleSearchRequest(req, res, handleSearch)) {
      return;
    }

    if (await handleDictionaryRequest(req, res, handleDictionaryLookup)) {
      return;
    }

    const settingsGetCtx: SettingsGetContext = {
      getWorkspacePaths: () => getWorkspacePaths().then(({ audioDir, lyricsDir, samePath, jmdictDbPath }) => ({ audioDir, lyricsDir, samePath, jmdictDbPath })),
      getStatusSnapshot: () => ({
        rebuildInProgress,
        rebuildProgress,
        autoIndexInProgress,
        autoIndexPending,
        watcherReady,
        watchedPaths,
        watcherError,
        lastLibraryChangeAt,
        lastIndexStartedAt,
        lastIndexFinishedAt,
        lastIndexSummary
      })
    };

    const settingsRebuildStatusCtx: SettingsRebuildStatusContext = {
      getStatusSnapshot: () => ({
        rebuildInProgress,
        rebuildProgress
      })
    };

    if (await handleSettingsRebuildStatusRequest(req, res, settingsRebuildStatusCtx)) {
      return;
    }

    if (await handleSettingsGetRequest(req, res, settingsGetCtx)) {
      return;
    }

    const settingsLibraryCtx: SettingsLibraryContext = {
      getRebuildInProgress: () => rebuildInProgress,
      getAutoIndexInProgress: () => autoIndexInProgress,
      getAutoIndexPending: () => autoIndexPending,
      rebuildProgress,
      setRebuildInProgress: (v) => { rebuildInProgress = v; },
      setRuntimePaths: (audioDir, lyricsDir, samePath) => {
        runtimeAudioDir = audioDir;
        runtimeLyricsDir = lyricsDir;
        runtimeSamePath = samePath;
      },
      stopLibraryWatchers,
      launchLibraryRebuildTask,
      scheduleAutoIndex
    };

    if (await handleSettingsLibraryRequest(req, res, settingsLibraryCtx)) {
      return;
    }

    const settingsDictionaryCtx: SettingsDictionaryContext = {
      getRebuildInProgress: () => rebuildInProgress,
      getAutoIndexInProgress: () => autoIndexInProgress,
      setRuntimeJmdictDbPath: (jmdictDbPath) => {
        runtimeJmdictDbPath = jmdictDbPath;
      },
      initializeServices
    };

    if (await handleSettingsDictionaryRequest(req, res, settingsDictionaryCtx)) {
      return;
    }

    if (await handleAudioPathRequest(req, res, handleResolveAudioPath)) {
      return;
    }

    if (await handleAudioFileRequest(req, res, handleResolveAudioPath, getAudioMimeType)) {
      return;
    }

    if (await handleCoverFileRequest(req, res, handleResolveCoverSource, getImageMimeType)) {
      return;
    }

    if (await handleSongLinesRequest(req, res, handleSongLines)) {
      return;
    }

    if (await handleSongsRequest(req, res, handleAllSongs)) {
      return;
    }

    if (await handleSongMetadataRequest(req, res, handleSongMetadata)) {
      return;
    }

    if (await handleSongStatsRequest(req, res, handleResolveAudioPath)) {
      return;
    }

    if (await handleLyricsMetadataRequest(req, res, handleLyricsMetadata)) {
      return;
    }

    if (await handleLineTokensRequest(req, res, handleLineTokens)) {
      return;
    }

    if (await handleWordDetailRequest(req, res, handleWordDetail)) {
      return;
    }

    if (req.url === '/api/info') {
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

  const shutdown = () => {
    stopLibraryWatchers();
    server.close();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer().catch(console.error);
