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
import { mkdir } from 'node:fs/promises';
import { parentPort, workerData, type MessagePort } from 'node:worker_threads';
import { SqliteIndexer, type IndexRunSummary } from '@okashi/indexer';
import { WorkerAnalyzer, resolveDictPaths } from '@okashi/jp-nlp';

export type IndexWorkerMode = 'index' | 'rebuild' | 'enrich' | 'backfill';

/** `backfill` 与 `enrich` 的计数摘要（形状与 `Indexer` 接口一致）。 */
export type IndexCountsSummary =
  { filled: number; failed: number; total: number } | { enriched: number; failed: number; total: number };

/** 任务完成时回传的摘要：`index` 是完整 `IndexRunSummary`，`rebuild` 无摘要。 */
export type IndexTaskSummary = IndexRunSummary | IndexCountsSummary;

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
  }
}

run().catch((error: unknown) => {
  post({
    type: 'error',
    runId: request.runId,
    message: error instanceof Error ? error.message : String(error)
  });
});
