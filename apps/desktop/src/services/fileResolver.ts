import path from 'node:path';
import { access } from 'node:fs/promises';
import Database from 'better-sqlite3';
import { parseFile } from 'music-metadata';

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
