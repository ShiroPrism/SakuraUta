import path from 'node:path';
import { access, readFile, writeFile, mkdir } from 'node:fs/promises';

let runtimeAudioDirs: string[] | null = null;
let runtimeLyricsDirs: string[] | null = null;

export async function findWorkspaceRoot(startDir: string): Promise<string> {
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

export interface SettingsJson {
  audioDirs?: string[];
  lyricsDirs?: string[];
  dictionaryDbPath?: string;
}

export async function loadSettingsJson(root: string): Promise<SettingsJson | null> {
  const settingsPath = path.resolve(root, 'data/settings.json');
  try {
    const content = await readFile(settingsPath, 'utf8');
    return JSON.parse(content) as SettingsJson;
  } catch {
    return null;
  }
}

export async function saveSettingsJson(root: string, audioDirs: string[], lyricsDirs: string[]): Promise<void> {
  const settingsPath = path.resolve(root, 'data/settings.json');
  const dir = path.dirname(settingsPath);
  const existing = (await loadSettingsJson(root)) ?? {};
  await mkdir(dir, { recursive: true });
  await writeFile(settingsPath, JSON.stringify({ ...existing, audioDirs, lyricsDirs }, null, 2), 'utf8');
}

export async function getWorkspacePaths(): Promise<{
  audioDirs: string[];
  lyricsDirs: string[];
  dbPath: string;
  dictionaryDbPath: string;
}> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);

  let audioDirs: string[];
  let lyricsDirs: string[];

  if (runtimeAudioDirs && runtimeAudioDirs.length > 0) {
    audioDirs = runtimeAudioDirs.map((d) => path.resolve(root, d));
  } else if (settings?.audioDirs && settings.audioDirs.length > 0) {
    audioDirs = settings.audioDirs.map((d) => path.resolve(root, d));
  } else {
    const envAudio = process.env.OKASHI_AUDIO_DIR ?? process.env.OKASHI_LIBRARY_DIR;
    audioDirs = envAudio ? [path.resolve(root, envAudio)] : [path.resolve(root, 'data/library')];
  }

  if (runtimeLyricsDirs && runtimeLyricsDirs.length > 0) {
    lyricsDirs = runtimeLyricsDirs.map((d) => path.resolve(root, d));
  } else if (settings?.lyricsDirs && settings.lyricsDirs.length > 0) {
    lyricsDirs = settings.lyricsDirs.map((d) => path.resolve(root, d));
  } else {
    const envLyrics = process.env.OKASHI_LYRICS_DIR;
    lyricsDirs = envLyrics ? [path.resolve(root, envLyrics)] : [...audioDirs];
  }

  const dbPathResolved = process.env.OKASHI_DB_PATH
    ? path.resolve(root, process.env.OKASHI_DB_PATH)
    : path.resolve(root, 'data/okashi.sqlite');
  const rawDictionaryDbPath = process.env.OKASHI_DICTIONARY_DB_PATH?.trim() || settings?.dictionaryDbPath?.trim();
  const dictionaryDbPath = rawDictionaryDbPath
    ? path.resolve(root, rawDictionaryDbPath)
    : path.resolve(root, 'data/dictionaries.sqlite');

  return {
    audioDirs,
    lyricsDirs,
    dbPath: dbPathResolved,
    dictionaryDbPath
  };
}

export function setRuntimeLibraryPaths(audioDirs: string[], lyricsDirs: string[]): void {
  runtimeAudioDirs = audioDirs;
  runtimeLyricsDirs = lyricsDirs;
}
