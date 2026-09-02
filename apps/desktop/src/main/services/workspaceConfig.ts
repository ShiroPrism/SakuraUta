import path from 'node:path';
import { access, readFile, writeFile, mkdir } from 'node:fs/promises';

let runtimeAudioDirs: string[] | null = null;
let runtimeLyricsDirs: string[] | null = null;
let runtimeJmdictDbPath: string | null = null;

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
  await mkdir(dir, { recursive: true });
  await writeFile(settingsPath, JSON.stringify({ audioDirs, lyricsDirs }, null, 2), 'utf8');
}

export async function getWorkspacePaths(): Promise<{
  audioDirs: string[];
  lyricsDirs: string[];
  dbPath: string;
  jmdictDbPath: string;
}> {
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);

  // Priority: runtime override → settings.json → env fallback → default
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
  const rawJmdictDbPath = runtimeJmdictDbPath ?? process.env.OKASHI_JMDICT_DB_PATH;
  const jmdictDbPath = rawJmdictDbPath
    ? path.resolve(root, rawJmdictDbPath)
    : path.resolve(root, 'data/jmdict-eng-3.6.2.db');

  return {
    audioDirs,
    lyricsDirs,
    dbPath: dbPathResolved,
    jmdictDbPath
  };
}

export function setRuntimeLibraryPaths(audioDirs: string[], lyricsDirs: string[]): void {
  runtimeAudioDirs = audioDirs;
  runtimeLyricsDirs = lyricsDirs;
}

export function setRuntimeJmdictDbPath(jmdictDbPath: string): void {
  runtimeJmdictDbPath = jmdictDbPath;
}
