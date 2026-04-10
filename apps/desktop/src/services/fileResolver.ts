import path from 'node:path';
import { access, readFile } from 'node:fs/promises';
import Database from 'better-sqlite3';
import { parseFile } from 'music-metadata';

export interface LyricsMetadataTag {
  key: string;
  label: string;
  value: string;
  rawText: string;
}

export interface LyricsMetadataEntry {
  time: number;
  timestampLabel: string;
  rawText: string;
  translationText?: string;
}

export interface LyricsFileMetadata {
  sourcePath: string;
  tags: LyricsMetadataTag[];
  entries: LyricsMetadataEntry[];
}

export type CoverSource =
  | {
      kind: 'embedded';
      data: Buffer;
      mimeType: string;
    }
  | {
      kind: 'file';
      path: string;
    };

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

export async function resolveAudioPath(dbPath: string, songId: string): Promise<string | null> {
  if (!dbPath || !songId.trim()) {
    return null;
  }

  let db: Database.Database | undefined;
  try {
    db = new Database(dbPath, { readonly: true });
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

export async function resolveLyricsPath(dbPath: string, songId: string): Promise<string | null> {
  if (!dbPath || !songId.trim()) {
    return null;
  }

  let db: Database.Database | undefined;
  try {
    db = new Database(dbPath, { readonly: true });
    const row = db
      .prepare(
        `
          SELECT lrc_path
          FROM song_state
          WHERE song_id = ?
          LIMIT 1
        `
      )
      .get(songId) as { lrc_path?: string } | undefined;

    return row?.lrc_path ?? null;
  } finally {
    db?.close();
  }
}

export function getAudioMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.m4a') return 'audio/mp4';
  if (ext === '.flac') return 'audio/flac';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.ogg') return 'audio/ogg';
  if (ext === '.aac') return 'audio/aac';
  return 'application/octet-stream';
}

export function getImageMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.bmp') return 'image/bmp';
  return 'application/octet-stream';
}

export async function resolveEmbeddedCover(audioPath: string): Promise<{ data: Buffer; mimeType: string } | null> {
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

export async function resolveDirectoryCover(audioPath: string): Promise<string | null> {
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

export async function resolveCoverSource(dbPath: string, songId: string): Promise<CoverSource | null> {
  const audioPath = await resolveAudioPath(dbPath, songId);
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

const METADATA_LABELS: Record<string, string> = {
  ti: '标题',
  ar: '歌手',
  al: '专辑',
  by: '制作者',
  offset: '偏移',
  re: '编辑器',
  ve: '版本'
};

const TIMESTAMP_REGEX = /\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
const METADATA_REGEX = /^\[([A-Za-z][\w-]*):(.*)\]$/;
const KANA_CHAR_PATTERN = /[\u3040-\u30ff]/;

function containsKanaChars(text: string): boolean {
  return KANA_CHAR_PATTERN.test(text);
}

function formatTimestampLabel(time: number): string {
  const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
  const minutes = Math.floor(safeTime / 60);
  const seconds = Math.floor(safeTime % 60);
  const hundredths = Math.floor((safeTime - Math.floor(safeTime)) * 100);
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}.${hundredths.toString().padStart(2, '0')}`;
}

export async function readLyricsMetadataFile(dbPath: string, songId: string): Promise<LyricsFileMetadata | null> {
  const lyricsPath = await resolveLyricsPath(dbPath, songId);
  if (!lyricsPath) {
    return null;
  }

  const content = await readFile(lyricsPath, 'utf8');
  const tags: LyricsMetadataTag[] = [];
  const timedLines: Array<{ time: number; rawText: string; order: number }> = [];
  let order = 0;

  for (const sourceLine of content.split(/\r?\n/)) {
    const trimmedLine = sourceLine.trim();
    if (!trimmedLine) {
      continue;
    }

    const matches = [...trimmedLine.matchAll(TIMESTAMP_REGEX)];
    if (matches.length > 0) {
      const rawText = trimmedLine.replace(TIMESTAMP_REGEX, '').trim();
      for (const match of matches) {
        const minutes = Number(match[1]);
        const seconds = Number(match[2]);
        const fraction = match[3] ?? '0';
        const milli = Number(fraction.padEnd(3, '0').slice(0, 3));
        timedLines.push({
          time: minutes * 60 + seconds + milli / 1000,
          rawText,
          order: order += 1
        });
      }
      continue;
    }

    const metadataMatch = trimmedLine.match(METADATA_REGEX);
    if (!metadataMatch) {
      continue;
    }

    const key = metadataMatch[1].trim().toLowerCase();
    const value = metadataMatch[2].trim();
    tags.push({
      key,
      label: METADATA_LABELS[key] ?? key.toUpperCase(),
      value,
      rawText: trimmedLine
    });
  }

  const grouped = new Map<string, Array<{ time: number; rawText: string; order: number }>>();
  for (const line of timedLines) {
    const key = line.time.toFixed(3);
    const group = grouped.get(key);
    if (group) {
      group.push(line);
    } else {
      grouped.set(key, [line]);
    }
  }

  const entries = [...grouped.values()]
    .map((group) => group.sort((left, right) => left.order - right.order))
    .map((group) => {
      const japaneseLine = group.find((item) => containsKanaChars(item.rawText));
      const primary = japaneseLine ?? group[0];
      const noKanaInGroup = group.every((item) => !containsKanaChars(item.rawText));
      const translation = noKanaInGroup
        ? group[1]
        : group.find((item) => item !== primary && !containsKanaChars(item.rawText));

      return {
        time: primary.time,
        timestampLabel: formatTimestampLabel(primary.time),
        rawText: primary.rawText,
        translationText: translation?.rawText
      };
    })
    .sort((left, right) => left.time - right.time);

  return {
    sourcePath: lyricsPath,
    tags,
    entries
  };
}
