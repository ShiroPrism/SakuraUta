import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { SqliteSearchService } from '@okashi/search';
import { MecabJpNlpAnalyzer, expandJapaneseVerbForms } from '@okashi/jp-nlp';
import { access } from 'node:fs/promises';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let searchService: SqliteSearchService | null = null;
let analyzer: MecabJpNlpAnalyzer | null = null;
let currentDbPath = '';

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

async function getWorkspacePaths(): Promise<{ libraryDir: string; dbPath: string }> {
  const root = await findWorkspaceRoot(process.cwd());
  const libraryDir = process.env.OKASHI_LIBRARY_DIR
    ? path.resolve(root, process.env.OKASHI_LIBRARY_DIR)
    : path.resolve(root, 'data/library');
  const dbPath = process.env.OKASHI_DB_PATH
    ? path.resolve(root, process.env.OKASHI_DB_PATH)
    : path.resolve(root, 'data/okashi.sqlite');

  return {
    libraryDir,
    dbPath
  };
}

async function initializeServices(): Promise<void> {
  const { dbPath } = await getWorkspacePaths();
  currentDbPath = dbPath;
  analyzer = new MecabJpNlpAnalyzer();
  searchService = new SqliteSearchService({ dbPath });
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

async function handleSongLines(songId: string): Promise<Array<{ time: number; rawText: string }>> {
  if (!currentDbPath || !songId.trim()) {
    return [];
  }

  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(currentDbPath, { readOnly: true });
    const rows = db
      .prepare(
        `
          SELECT time, raw_text
          FROM lyric_index
          WHERE song_id = ?
          GROUP BY time, raw_text
          ORDER BY time ASC
        `
      )
      .all(songId) as Array<{ time: number; raw_text: string }>;

    return rows.map((row) => ({
      time: Number(row.time),
      rawText: row.raw_text
    }));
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

// 处理搜索请求
async function handleSearch(word: string) {
  if (!analyzer || !searchService) {
    return [];
  }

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
  const grouped = new Map<string, Array<{ songId: string; time: number; rawText?: string }>>();
  for (const hit of hits ?? []) {
    const lines = grouped.get(hit.songId) ?? [];
    lines.push({
      songId: hit.songId,
      time: hit.time,
      rawText: hit.rawText
    });
    grouped.set(hit.songId, lines);
  }

  return [...grouped.entries()].map(([songId, lines]) => ({
    songId,
    hits: lines.sort((left, right) => left.time - right.time)
  }));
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
