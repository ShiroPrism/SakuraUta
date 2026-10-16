/**
 * 索引 worker（ADR-0038 决策 1）：在 worker_thread 内执行 `@okashi/indexer`。
 *
 * 为什么不是子进程调 CLI（旧形态，审计 A-01/A-02）：
 * ① 打包产物里没有 pnpm / packages，四条管线在发布版静默断裂（ADR-0011 F-02）；
 * ② 结果要靠 stdout 文本标记协议回传，解析失败会静默变成「0 首」；
 * ③ 子进程句柄不落库、无超时、退出时不杀，任务不可取消；
 * ④ 每个 spawn 都要把曲库路径与词典选择手抄进 env，配置有两份真相。
 *
 * worker 保留的唯一正当理由与旧进程边界相同：`better-sqlite3` 同步写 + 目录遍历
 * 会冻结 Main 的事件循环（HTTP/IPC 全部停摆）。与仓库既有两个 worker 同形
 * （`dictionaryImportWorker`、`@okashi/jp-nlp` 的 `WorkerAnalyzer`）。
 *
 * 进度与结果走**结构化 postMessage**，与 `services/indexTaskRunner.ts` 的消息形状成对。
 */
import path from 'node:path';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { parentPort, workerData, type MessagePort } from 'node:worker_threads';
import { SqliteIndexer, type IndexRunSummary } from '@okashi/indexer';
import { WorkerAnalyzer, resolveDictPaths } from '@okashi/jp-nlp';
import {
  SUPPORTED_PLATFORMS,
  createGdstudioClient,
  createLrclibClient,
  createMetingClient,
  createMetingSessionSource,
  createNeteaseSessionClient,
  downloadFile,
  planImport,
  resolveAudioExtension,
  resolvePlaybackUrl,
  runOnlineImport,
  type ImportPlatformId,
  type RemotePlaylist,
  type SourceFailureReason
} from '@okashi/music-import';

export type IndexWorkerMode =
  'index' | 'rebuild' | 'enrich' | 'backfill' | 'import-online' | 'reproject' | 'download-remote';

/** `backfill` 与 `enrich` 的计数摘要（形状与 `Indexer` 接口一致）。 */
export type IndexCountsSummary =
  { filled: number; failed: number; total: number } | { enriched: number; failed: number; total: number };

/** 在线导入的计数摘要（ADR-0042）；`networkMs` / `dbMs` 为逐阶段耗时观测（导入提速量化判据）。 */
export interface OnlineImportSummary {
  imported: number;
  lyricOk: number;
  lyricMissing: number;
  sourceFailed: number;
  /** 取源失败按成因分类（ADR-0043 决策 5）；缺失时按空计数处理。 */
  sourceFailedByReason?: Record<SourceFailureReason, number>;
  networkMs: number;
  dbMs: number;
  /**
   * 本次导入期间发现**登录态已失效**（ADR-0045）：main 侧据此标记会话为 stale（提示重新登录）。
   * 缺省 = 未发生（或本次未带会话）。
   */
  sessionInvalid?: boolean;
}

/** 重投影摘要（ADR-0042 修订注记）：收敛式 reproject 任务；`total` = 运行前缺投影数（幂等重跑为 0）。 */
export interface ReprojectSummary {
  projected: number;
  total: number;
}

/** 下载为本地摘要（ADR-0042）：download-remote 任务。 */
export interface RemoteDownloadSummary {
  downloaded: number;
  failed: number;
  total: number;
}

/** 任务完成时回传的摘要：`index` 是完整 `IndexRunSummary`，`rebuild` 无摘要。 */
export type IndexTaskSummary =
  IndexRunSummary | IndexCountsSummary | OnlineImportSummary | ReprojectSummary | RemoteDownloadSummary;

export interface IndexWorkerRequest {
  runId: string;
  mode: IndexWorkerMode;
  dbPath: string;
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs: string[];
  /** 日语分词词典 id（ADR-0020）：索引族一律用**期望值**，由主进程解析后传入。 */
  jaDictKind: string;
  commitEverySongs: number;
  scanConcurrency?: number;
  processConcurrency?: number;
  enrichChunkSize?: number;
  backfillChunkSize?: number;
  /** `import-online` 的参数（ADR-0042）；其余 mode 不读。批 1 provider 仅网易云。 */
  remote?: {
    provider: 'netease';
    playlistId: string;
    importMode: 'create' | 'sync';
    /**
     * 同步模式的已有歌词（songId → LRC；主进程从 `remote_tracks` 读出后注入）：
     * 命中即复用、不重抓（Q11：只补缺不覆盖）。worker 不自行开库读。
     */
    knownLyrics?: Record<string, string>;
    /**
     * 账号歌单（ADR-0045）：`'liked'` = 「我喜欢的音乐」——worker 内用 `sessionCookie`
     * 按 `likedIds` + 批量详情构造 `RemotePlaylist`（`playlistId` 形如 `likelist:<uid>`）。
     * 缺省 = 常规 meting `playlist(id)` 路径（有 cookie 则带 cookie）。
     */
    playlistKind?: 'liked';
    /** 账号登录态 cookie（仅内存经 workerData 传递；**不落盘、不日志**）。 */
    sessionCookie?: string;
  };
  /** `download-remote` 的参数（ADR-0042）：待下载曲目资料由主进程组装（worker 不读库）。 */
  remoteDownload?: {
    platform: string;
    playlistName: string;
    audioRoot: string;
    lyricsRoot: string;
    /** 账号登录态 cookie（ADR-0045；仅内存传递）。 */
    sessionCookie?: string;
    tracks: Array<{
      songId: string;
      provider: string;
      externalId: string;
      title: string;
      artists: string[];
      playable: boolean;
      /** 时长（完整性判定用；ADR-0045）。旧行可能为 0/缺失。 */
      durationMs?: number | null;
      sourceProvider?: string | null;
      sourceId?: string | null;
      /** 导入期实际取源的解析通道（ADR-0043）；下载为本地时须沿用同一通道。 */
      sourceChannel?: string | null;
      lyricLrc: string;
    }>;
  };
}

/**
 * `import-online` 进度事件里携带的逐曲结果（ADR-0043 决策 5）。
 *
 * ⚠️ **刻意省略两类字段**：
 * - `lyricLrc` 正文 —— UI 只展示歌名 / 状态 / 原因；歌词正文已落 `remote_tracks.lyric_lrc`
 *   并投影进搜索语料，在每曲一次的进度事件里带它等于每曲克隆一次整段歌词（420 曲量级不可接受）；
 * - `track.playable` / `album` / `picId` / `durationMs` 等 —— UI 逐曲列表不用，展示元数据走
 *   `/api/remote-playlists` 读库（ADR-0038：业务通道 HTTP-first，不在进度事件里当数据通道用）。
 *
 * 故它是**比 `OnlineTrackResult` 更窄的形状**，main 侧按此收窄后供 UI 消费。
 */
interface OnlineTrackResultEventItem {
  track: {
    platform: ImportPlatformId;
    id: string;
    title: string;
    artists: string[];
  };
  source?: {
    resolvedFrom: ImportPlatformId;
    sourceId: string;
    lyricId: string;
    channel: 'platform' | 'gdstudio' | 'netease-session';
  };
  sourceFailure?: { reason: SourceFailureReason; detail: string };
  lyricState: 'ok' | 'missing' | 'untimed';
  reason?: string;
}

/** 域内的 `OnlineTrackResult` → 进度事件用的精简形状（去 `lyricLrc` 正文）。 */
function toOnlineEventItem(result: {
  track: { platform: ImportPlatformId; id: string; title: string; artists: string[] };
  source?: {
    resolvedFrom: ImportPlatformId;
    sourceId: string;
    lyricId: string;
    channel: 'platform' | 'gdstudio' | 'netease-session';
  };
  sourceFailure?: { reason: SourceFailureReason; detail: string };
  lyricState: 'ok' | 'missing' | 'untimed';
  reason?: string;
}): OnlineTrackResultEventItem {
  return {
    track: {
      platform: result.track.platform,
      id: result.track.id,
      title: result.track.title,
      artists: result.track.artists
    },
    ...(result.source ? { source: result.source } : {}),
    ...(result.sourceFailure ? { sourceFailure: result.sourceFailure } : {}),
    lyricState: result.lyricState,
    ...(result.reason ? { reason: result.reason } : {})
  };
}

/**
 * 「我喜欢的音乐」的合成歌单（ADR-0045）：`likedIds` → 批量曲目详情 → `RemotePlaylist`。
 *
 * `playlistId` 形如 `likelist:<uid>`（与 main 侧合成/同步的约定一致）；无会话直接显式失败
 * （likelist 必须登录，不存在匿名降级）。
 */
async function buildLikedPlaylist(playlistId: string, getSessionCookie: () => string | null): Promise<RemotePlaylist> {
  const cookie = getSessionCookie();
  if (!cookie) {
    throw new Error('导入「我喜欢的音乐」需要登录网易云账号（本次任务未携带会话）');
  }
  const match = /^likelist:(\d+)$/.exec(playlistId);
  if (!match) {
    throw new Error(`liked 导入的 playlistId 形状非法：${playlistId}`);
  }
  const uid = match[1];
  const sessionClient = createNeteaseSessionClient();
  sessionClient.setCookie(cookie);
  const ids = await sessionClient.likedIds(uid);
  const tracks = await sessionClient.songDetails(ids);
  return { platform: 'netease', id: playlistId, name: '我喜欢的音乐', tracks };
}

export type IndexTaskProgress = {
  type: 'progress';
  runId: string;
  phase: IndexWorkerMode;
  total?: number;
  processed?: number;
  failed?: number;
  currentSongId?: string;
  message?: string;
  completed?: boolean;
  /** `import-online` 的逐曲结果形状（省 `lyricLrc` 正文：UI 只展示状态与原因，
   *  歌词正文走DB 与搜索语料，不该在进度事件里反复结构化克隆）。 */
  online?: {
    lyricOk: number;
    lyricMissing: number;
    sourceFailed: number;
    sourceFailedByReason: Record<SourceFailureReason, number>;
    /**
     * **自上次上报以来**新增的逐曲结果（ADR-0043 决策 5）。
     *
     * ⚠️ 此前 `results` 从不跨进程：worker 只发计数、main 侧 `results` 永远 `[]`，
     * 于是 `ImportView` 的逐曲列表从不渲染。本次改为**增量切片**（每次事件只带
     * 自上次以来新增的条目），由 main 侧 append —— 不能每次发全量（420 曲 ×
     * 每曲一次事件重发 = O(n²) 的结构化克隆开销）。
     */
    delta?: OnlineTrackResultEventItem[];
  };
};

export type IndexWorkerEvent =
  | IndexTaskProgress
  | { type: 'done'; runId: string; summary?: IndexTaskSummary }
  | { type: 'error'; runId: string; message: string };

const request = workerData as IndexWorkerRequest;

if (!parentPort) {
  throw new Error('indexWorker 必须运行在 worker_thread 中（parentPort 为空）');
}
// 显式标注类型：闭包不做空值收窄，随后所有消息都经这条已确认非空的端口。
const port: MessagePort = parentPort;

function post(event: IndexWorkerEvent): void {
  port.postMessage(event);
}

function progress(event: Omit<IndexTaskProgress, 'type' | 'runId'>): void {
  post({ type: 'progress', runId: request.runId, ...event });
}

/** 四种 mode 共用的构造参数（与旧 CLI 链路逐项对齐，含索引缓存键所依赖的 jaDictKind）。 */
function baseOptions(): ConstructorParameters<typeof SqliteIndexer>[0] {
  return {
    dbPath: request.dbPath,
    audioDirs: request.audioDirs,
    lyricsDirs: request.lyricsDirs,
    videoDirs: request.videoDirs,
    jaDictKind: request.jaDictKind,
    scanConcurrency: request.scanConcurrency,
    processConcurrency: request.processConcurrency,
    commitEverySongs: request.commitEverySongs
  };
}

async function run(): Promise<void> {
  await mkdir(path.dirname(request.dbPath), { recursive: true });

  switch (request.mode) {
    case 'index': {
      // 两阶段入库（ADR-0007）：index 不加载分词引擎，真实 token 由后台 enrich 补充。
      const summary = await new SqliteIndexer(baseOptions()).index();
      post({ type: 'done', runId: request.runId, summary });
      return;
    }

    case 'rebuild': {
      const indexer = new SqliteIndexer({
        ...baseOptions(),
        onRebuildProgress: (value) =>
          progress({
            phase: 'rebuild',
            total: value.totalSongs,
            processed: value.processedSongs,
            failed: value.failedSongs,
            currentSongId: value.currentSongId,
            message: value.message,
            completed: value.completed
          })
      });
      await indexer.rebuild();
      post({ type: 'done', runId: request.runId });
      return;
    }

    case 'backfill': {
      const indexer = new SqliteIndexer(baseOptions());
      const summary = await indexer.backfillDurations({
        // 音频解码默认串行（ADR-0016）；健康盘可经 OKASHI_PROCESS_CONCURRENCY 调高。
        concurrency: request.processConcurrency,
        chunkSize: request.backfillChunkSize ?? 25,
        onProgress: (filled, total, currentSongId) =>
          progress({ phase: 'backfill', processed: filled, total, currentSongId })
      });
      post({ type: 'done', runId: request.runId, summary });
      return;
    }

    case 'enrich': {
      // 与旧 CLI `enrich-tokens` 同形：worker 内另建一个 WorkerAnalyzer（嵌套 worker），
      // 查询侧分析器（searchRuntime）不被触碰；偶尔的内存代价见 change-log 说明。
      const dictPaths = resolveDictPaths();
      const analyzer = new WorkerAnalyzer({
        dictDir: dictPaths.dictDir,
        userDictDir: dictPaths.userDictDir,
        jaDictKind: request.jaDictKind
      });
      try {
        await analyzer.warmup();
        const indexer = new SqliteIndexer({ ...baseOptions(), analyzer });
        const summary = await indexer.enrichTokens({
          chunkSize: request.enrichChunkSize ?? 250,
          onProgress: (processed, total, currentKey) =>
            progress({ phase: 'enrich', processed, total, currentSongId: currentKey })
        });
        post({ type: 'done', runId: request.runId, summary });
      } finally {
        await analyzer.terminate().catch(() => undefined);
      }
      return;
    }

    case 'import-online': {
      // 在线导入（ADR-0042 修订注记）：worker 内直调 @okashi/music-import 拉取，逐曲**只落
      // `remote_tracks`**（网络段与写库解耦；取消 = terminate，已落库的逐曲进度保留，重跑 = 续传）；
      // **投影不逐曲做** —— 导入结束后由主进程排后台收敛链（reproject 收敛 + enrich）统一补，
      // 中断/崩溃后由下一轮链或启动收敛自愈。结束时落定成员与顺序。
      const remote = request.remote;
      if (!remote) {
        throw new Error('import-online 缺少 remote 参数（provider / playlistId）');
      }
      const getSessionCookie = (): string | null => remote.sessionCookie ?? null;
      const client = createMetingClient({ getCookie: getSessionCookie });
      let sessionInvalid = false;
      const session = createMetingSessionSource({
        client,
        getCookie: getSessionCookie,
        onSessionInvalid: () => {
          sessionInvalid = true;
        }
      });
      // 取歌单分派（ADR-0045）：`liked` = 「我喜欢的音乐」（likedIds + 批量详情构造）；
      // 其余走既有 meting `playlist(id)`（有会话则自动带 cookie，私密歌单因此可读）。
      const playlist =
        remote.playlistKind === 'liked'
          ? await buildLikedPlaylist(remote.playlistId, getSessionCookie)
          : await client.playlist(remote.playlistId);
      const indexer = new SqliteIndexer(baseOptions());
      const playlistRowId = await indexer.upsertRemotePlaylist({
        provider: playlist.platform,
        externalId: playlist.id,
        name: playlist.name,
        coverUrl: playlist.coverUrl ?? null,
        sourceUrl: playlist.sourceUrl ?? null
      });

      const songIds: string[] = [];
      // 逐曲结果的增量切片上报游标（ADR-0043 决策 5）：每次事件只发新增条目，
      // 避免每次事件重发全量（O(n²) 的结构化克隆开销）。
      let reportedResults = 0;
      const onlineProgress = await runOnlineImport(
        { meting: client, gdstudio: createGdstudioClient(), lrclib: createLrclibClient(), session },
        playlist,
        {
          // 同步模式：已有歌词从主进程注入（只补缺不覆盖，Q11）。
          knownLyrics: remote.knownLyrics ? new Map(Object.entries(remote.knownLyrics)) : undefined,
          onProgress: (value) => {
            const delta = value.results.slice(reportedResults).map(toOnlineEventItem);
            reportedResults = value.results.length;
            progress({
              phase: 'import-online',
              total: value.total,
              processed: value.completed,
              currentSongId: value.currentTitle ?? value.playlist?.name,
              // ADR-0043 决策 5：分类计数随进度上报，UI 的三个数字不再恒为 0。
              online: {
                lyricOk: value.lyricOk,
                lyricMissing: value.lyricMissing,
                sourceFailed: value.sourceFailed,
                sourceFailedByReason: value.sourceFailedByReason,
                delta
              }
            });
          },
          onTrack: async (result) => {
            const songId = await indexer.upsertRemoteTrack({
              provider: result.track.platform,
              externalId: result.track.id,
              title: result.track.title,
              artists: result.track.artists,
              album: result.track.album ?? null,
              // 时长从 provider 带出（Meting 格式化输出没有，由 `playlist()` 从 raw 的 `dt` 补）；
              // 缺省写 null（读侧按 0 展示 `--:--`，不伪造）。
              durationMs: result.track.durationMs ?? null,
              picId: result.track.picId ?? null,
              playable: result.track.playable,
              unplayableReason: result.track.unplayableReason ?? null,
              sourceProvider: result.source?.resolvedFrom ?? null,
              sourceId: result.source?.sourceId ?? null,
              // 实际取源通道（ADR-0043）：gdstudio = 平台只给试听片段、走第三方聚合通道取到完整音源。
              sourceChannel: result.source?.channel ?? null,
              lyricLrc: result.lyricLrc ?? null,
              lyricState: result.lyricState
            });
            songIds.push(songId);
          }
        }
      );

      await indexer.finalizeRemotePlaylist(playlistRowId, songIds);
      // 逐阶段耗时观测（导入提速的量化的判据）：网络段 vs 落库段。
      console.log(
        `[import-online] ${onlineProgress.completed} 曲：网络 ${(onlineProgress.timingsMs.network / 1000).toFixed(1)}s / 落库 ${(onlineProgress.timingsMs.db / 1000).toFixed(1)}s`
      );
      post({
        type: 'done',
        runId: request.runId,
        summary: {
          imported: onlineProgress.completed,
          lyricOk: onlineProgress.lyricOk,
          lyricMissing: onlineProgress.lyricMissing,
          sourceFailed: onlineProgress.sourceFailed,
          sourceFailedByReason: onlineProgress.sourceFailedByReason,
          networkMs: onlineProgress.timingsMs.network,
          dbMs: onlineProgress.timingsMs.db,
          // 登录态失效上报（ADR-0045）：main 侧据此标记会话 stale。
          ...(sessionInvalid ? { sessionInvalid: true } : {})
        } satisfies OnlineImportSummary
      });
      return;
    }

    case 'reproject': {
      // 收尾链的收敛式重投影（ADR-0042 决策 7 的 2026-10-05 修订注记）：只补「有歌词、
      // 未下载为本地、缺投影」的远程曲目（无缺空转），随后由同链的 enrich 换真 token。
      const indexer = new SqliteIndexer(baseOptions());
      const summary = await indexer.reprojectRemoteLyrics();
      post({
        type: 'done',
        runId: request.runId,
        summary: { projected: summary.projected, total: summary.total } satisfies ReprojectSummary
      });
      return;
    }

    case 'download-remote': {
      // 下载为本地（ADR-0042 决策 4/11）：按曲目资料落盘（音频 + .lrc，复用落盘导入的
      // 命名与去重），随后 markRemoteDownloaded（写 local_song_id + 退役远程投影）。
      const input = request.remoteDownload;
      if (!input) {
        throw new Error('download-remote 缺少 remoteDownload 参数');
      }
      if (!(SUPPORTED_PLATFORMS as readonly string[]).includes(input.platform)) {
        throw new Error(`download-remote 不支持的平台：${input.platform}`);
      }

      const getSessionCookie = (): string | null => input.sessionCookie ?? null;
      const client = createMetingClient({ getCookie: getSessionCookie });
      const gdstudio = createGdstudioClient();
      // 登录态取源段（ADR-0045）：下载为本地与播放同链、同通道，避免退回试听片段。
      const session = createMetingSessionSource({ client, getCookie: getSessionCookie });
      const indexer = new SqliteIndexer(baseOptions());
      const inputByKey = new Map(input.tracks.map((track) => [`${track.provider}:${track.externalId}`, track]));
      const playlist: RemotePlaylist = {
        platform: input.platform as ImportPlatformId,
        id: 'remote-download',
        name: input.playlistName,
        tracks: input.tracks.map((track) => ({
          platform: track.provider as ImportPlatformId,
          id: track.externalId,
          title: track.title,
          artists: track.artists,
          playable: track.playable
        }))
      };

      const entries = planImport(playlist, input.audioRoot, input.lyricsRoot);
      const localSongIdByRemote = new Map<string, string>();
      let downloaded = 0;
      let failed = 0;

      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        const remote = entry.track;
        const source = inputByKey.get(`${remote.platform}:${remote.id}`);
        progress({
          phase: 'download-remote',
          total: entries.length,
          processed: i,
          currentSongId: remote.title,
          message: `${remote.artists.join('、') || 'Unknown'} - ${remote.title}`
        });

        try {
          if (entry.action !== 'skip') {
            // 取源沿用**播放解析**同一条实现（存储来源优先 → 原平台 → gdstudio → 换源）。
            const resolved = await resolvePlaybackUrl(
              {
                provider: remote.platform,
                externalId: remote.id,
                title: remote.title,
                artists: remote.artists,
                // 完整性判定用（ADR-0045）；0 / 缺失按未知处理。
                durationMs: remote.durationMs && remote.durationMs > 0 ? remote.durationMs : null,
                sourceProvider: source?.sourceProvider ? (source.sourceProvider as ImportPlatformId) : null,
                sourceId: source?.sourceId ?? null,
                // ⚠️ 必须带上通道（ADR-0043）：导入期走 gdstudio 拿到的完整音源，
                // 下载时不沿用就会退回到 30 秒试听片段（ADR-0045 新增 netease-session 同理）。
                channel: (source?.sourceChannel as 'gdstudio' | 'platform' | 'netease-session' | null) ?? null,
                playable: remote.playable
              },
              client,
              gdstudio,
              session
            );
            const ext = resolveAudioExtension(resolved.url);
            await downloadFile({ url: resolved.url, targetPath: `${entry.audioTargetBase}${ext}` });
          }

          await mkdir(path.dirname(entry.lyricsTarget), { recursive: true });
          if (entry.action === 'skip') {
            // 音频已存在（重复下载）：歌词只在缺失时补写，不覆盖既有文件。
            try {
              await access(entry.lyricsTarget);
            } catch {
              await writeFile(entry.lyricsTarget, source?.lyricLrc ?? '', 'utf8');
            }
          } else {
            await writeFile(entry.lyricsTarget, source?.lyricLrc ?? '', 'utf8');
          }

          const relative = path.relative(input.lyricsRoot, entry.lyricsTarget).split(path.sep).join('/');
          const localSongId = relative.replace(/\.[^./]+$/, '');
          localSongIdByRemote.set(`remote:${remote.platform}:${remote.id}`, localSongId);
          downloaded += 1;
        } catch (error) {
          failed += 1;
          progress({
            phase: 'download-remote',
            total: entries.length,
            processed: i,
            failed,
            currentSongId: remote.title,
            message: `下载失败：${remote.title}（${error instanceof Error ? error.message : String(error)}）`
          });
        }
      }

      // 写 local_song_id + 退役投影（键就是 `remote:<provider>:<externalId>`）。
      const remoteSongIds = [...localSongIdByRemote.keys()];
      await indexer.markRemoteDownloaded(remoteSongIds, (songId) => localSongIdByRemote.get(songId) ?? null);

      post({
        type: 'done',
        runId: request.runId,
        summary: { downloaded, failed, total: entries.length } satisfies RemoteDownloadSummary
      });
      return;
    }
  }
}

run().catch((error: unknown) => {
  post({
    type: 'error',
    runId: request.runId,
    message: error instanceof Error ? error.message : String(error)
  });
});
