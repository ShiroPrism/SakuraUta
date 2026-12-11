/**
 * 分词词典安装器（ADR-0020）——下载 / 校验 / 解压 / 原子落盘。
 *
 * 只有这一份实现，两个消费者共用：
 *   1. 桌面主进程（设置页的下载按钮，经 `dictionaryAssets.ts` 薄适配 + 进度内存态）
 *   2. `scripts/fetch-lindera-dicts.mts`（新环境引导，`pnpm fetch:dicts`）
 * 两份实现就是 ADR-0011 记录的镜像拷贝债务，故此处刻意做成可复用的库。
 *
 * 设计要点：
 *   - **版本由调用方给出**（运行时绑定版本），本模块不猜"最新"；
 *   - **失败不得破坏既有可用词典**：下载/解压都在临时路径上做，只有全部校验通过
 *     才原子改名覆盖。半成品一律清理；
 *   - **幂等**：pin 命中且目录完整时直接返回，不重复下载；
 *   - 官方 Releases **不发布校验值**，sha256 由我们自己采集并 pin 在 catalog 里；
 *     catalog 里为 `null` 的项首次下载后打印哈希供人工回填。
 */

import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdir, rename, rm, stat, statfs, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

import {
  dictionaryAssetName,
  dictionaryDirName,
  dictionaryDownloadUrl,
  findTokenizerDictionary
} from './dict-catalog.js';
import {
  REQUIRED_DICTIONARY_FILES,
  isPathInsideDirectory,
  isDictionaryDirectoryUsable,
  resolveBundledDictDir,
  resolveDictionaryDirectory
} from './dict-paths.js';
import type { LanguageCode } from './language.js';

/**
 * 判定"词典目录可用"的必需文件与格式版本；缺任一项或非 v3 格式即视为未安装。
 * lindera v7.0.0 起词典二进制格式升级为 v3（metadata.json `format_version >= 3`），
 * 不兼容旧版 v2/v6 资产（ADR-0082）。
 */
const REQUIRED_DICT_FILES = REQUIRED_DICTIONARY_FILES;

/** pin 标记文件名，与历史脚本保持一致（内容是 `<version>:<sha256>`）。 */
const PIN_FILE_NAME = '.okashi-dict-pin';

/** 解压所需空间的保守倍数（zip + 解压产物可能短暂并存）。 */
const DISK_SPACE_SAFETY_FACTOR = 2.2;

export interface InstallProgress {
  phase: 'checking' | 'downloading' | 'verifying' | 'extracting' | 'done';
  /** 已下载字节。 */
  receivedBytes: number;
  /** 总字节；来自 `Content-Length`，未知时为 0。 */
  totalBytes: number;
  /** 0-100；`totalBytes` 未知时为 -1（进度不可知）。 */
  percent: number;
}

export interface DictionaryInstallState {
  /** 目录完整（必需文件齐备）。 */
  installed: boolean;
  /** 目录里 pin 记录的版本（无 pin 文件时为 undefined）。 */
  installedVersion?: string;
  /** 目录里 pin 记录的 sha256。 */
  installedSha256?: string;
  /** pin 与当前绑定版本+期望哈希一致 → 无需重新下载。 */
  upToDate: boolean;
}

export interface InstallDictionaryOptions {
  /** 词典 id（见 catalog）。 */
  id: string;
  /** 下载版本，由运行时引擎绑定版本推导。 */
  version: string;
  /** 词典根目录（`data/dicts`）。 */
  dictDir: string;
  /** zip 缓存目录（`data/dicts-cache`）。 */
  cacheDir: string;
  /** 进度回调；下载阶段会高频调用。 */
  onProgress?: (progress: InstallProgress) => void;
  /** 可选自定义 fetch（如 Electron 桌面端注入 `net.fetch` 以继承系统代理）。 */
  fetchImpl?: typeof fetch;
}

export interface InstallDictionaryResult {
  /** 目标目录被更新（false 表示幂等跳过）。 */
  installed: boolean;
  targetDir: string;
  /** 实际使用的 zip 的 sha256。 */
  sha256: string;
  /** catalog 未 pin 校验值时，该值为第一次采集到的哈希，调用方应提示回填。 */
  sha256WasUnpinned: boolean;
}

function report(options: InstallDictionaryOptions, progress: InstallProgress): void {
  options.onProgress?.(progress);
}

function pinContent(version: string, sha256: string | null): string {
  return `${version}:${sha256 ?? 'unpinned'}`;
}

function directoryLooksComplete(dir: string): boolean {
  return isDictionaryDirectoryUsable(dir);
}

/** 读取已有的 pin 文件内容（无则 undefined）。 */
async function readPin(dir: string): Promise<string | undefined> {
  try {
    return (await readFile(path.join(dir, PIN_FILE_NAME), 'utf8')).trim();
  } catch {
    return undefined;
  }
}

/**
 * 检查词典目录现状。
 *
 * `upToDate` 是"可以跳过下载"的判据：必须**目录完整**且 **pin 与期望一致**。
 * 只有目录而没 pin 的情况（例如手工解压的词典）会被判为未就绪——它的二进制来源
 * 不可确认，重新走一次安装比信任它更安全。
 */
export async function inspectDictionary(options: {
  id: string;
  version: string;
  dictDir: string;
}): Promise<DictionaryInstallState> {
  const spec = findTokenizerDictionary(options.id);
  const targetDir = path.join(options.dictDir, dictionaryDirName(options.id));
  const installed = directoryLooksComplete(targetDir);

  const pin = await readPin(targetDir);
  const [pinnedVersion, pinnedSha] = pin ? pin.split(':') : [];

  return {
    installed,
    installedVersion: pinnedVersion || undefined,
    installedSha256: pinnedSha || undefined,
    upToDate:
      installed && pinnedVersion === options.version && pin === pinContent(options.version, spec?.sha256 ?? null)
  };
}

/**
 * 探测**本机实际可用的分词语种**（索引侧 enrich 的准入判据）。
 *
 * 判据是**目录完整性**（`REQUIRED_DICT_FILES` 五个文件齐备，与
 * `lindera-analyzer.ts` 加载词典时引擎真正要读的东西一致），**刻意不用
 * `inspectDictionary().upToDate`**：`upToDate` 还要求 pin 与绑定版本 + 期望 sha256
 * 完全命中，会把手工解压 / 旧 pin 但完全能加载的目录误判为「未安装」，进而让
 * enrich 无谓跳过整种语言。
 *
 * `en` 恒在返回集合里——英文走正则 tokenizer，不依赖任何词典资产。
 */
export function inspectInstalledLanguages(options: {
  /** 词典根目录（`data/dicts`）。 */
  dictDir: string;
  /** 随包只读词典根；缺省读取 `OKASHI_BUNDLED_DICT_DIR`。 */
  bundledDictDir?: string | null;
  /** 当前日语词典选择（决定 `lindera-<jaDictKind>`，与查询/索引侧同源）。 */
  jaDictKind: string;
  /** 当前中文词典选择（决定 `lindera-<zhDictKind>`，与查询/索引侧同源）。 */
  zhDictKind: string;
}): ReadonlySet<LanguageCode> {
  const bundledDictDir = options.bundledDictDir ?? resolveBundledDictDir();
  const probes: readonly (readonly [Exclude<LanguageCode, 'en'>, string])[] = [
    ['ja', options.jaDictKind],
    ['ko', 'ko-dic'],
    ['zh', options.zhDictKind]
  ];
  const available = new Set<LanguageCode>(['en']);
  for (const [language, dictId] of probes) {
    if (resolveDictionaryDirectory({ dictDir: options.dictDir, bundledDictDir, id: dictId })) {
      available.add(language);
    }
  }
  return available;
}

/** 目标盘可用字节数（取不到时返回 null，调用方跳过空间校验）。 */
async function availableBytes(targetPath: string): Promise<number | null> {
  try {
    const info = await statfs(targetPath);
    return Number(info.bavail) * Number(info.bsize);
  } catch {
    return null;
  }
}

function sha256File(filePath: string): string {
  const hash = createHash('sha256');
  hash.update(new Uint8Array(readFileSync(filePath)));
  return hash.digest('hex');
}

/**
 * 流式下载并**同时**计算 sha256 与回报进度。
 *
 * 用 `Readable.fromWeb` + `Transform` + `pipeline` 而不是手写 for-await：后者需要
 * 自己处理写侧背压，300MB 的 NEologd 很容易把内存顶起来。Transform 既透传数据流
 * （天然背压），又顺路累计字节与哈希。
 */
async function downloadToFile(
  url: string,
  destPath: string,
  onChunk: (receivedBytes: number, totalBytes: number) => void,
  fetchImpl: typeof fetch = fetch
): Promise<{ sha256: string; totalBytes: number }> {
  const response = await (async (): Promise<Response> => {
    try {
      return await fetchImpl(url, {
        headers: { 'User-Agent': 'okashi-fetch-dicts' },
        redirect: 'follow'
      });
    } catch (error) {
      // Node 的 fetch 不读 WinINET/系统代理；网络错误时把 cause 带出来（否则只剩 "fetch failed"）。
      const causeMessage = error instanceof Error && error.cause instanceof Error ? error.cause.message : '';
      throw new Error(`下载失败：网络错误${causeMessage ? `（${causeMessage}）` : ''}（${url}）`, { cause: error });
    }
  })();
  if (!response.ok || !response.body) {
    throw new Error(`下载失败：HTTP ${response.status} ${response.statusText}（${url}）`);
  }

  const totalBytes = Number.parseInt(response.headers.get('content-length') ?? '', 10) || 0;
  const hash = createHash('sha256');
  let receivedBytes = 0;

  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      receivedBytes += chunk.length;
      onChunk(receivedBytes, totalBytes);
      callback(null, chunk);
    }
  });

  await pipeline(
    Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
    meter,
    createWriteStream(destPath)
  );

  return { sha256: hash.digest('hex'), totalBytes };
}

/**
 * 解压 zip。
 * - Windows：PowerShell `Expand-Archive`（系统 tar 可能是 GNU tar，不认 zip）
 * - Unix：`unzip`，回退 `tar`（macOS/Linux 的 bsdtar 支持 zip）
 */
async function extractZip(zipPath: string, outDir: string): Promise<void> {
  const execOptions = { maxBuffer: 10 * 1024 * 1024 };
  if (process.platform === 'win32') {
    // A parent PowerShell 7 can leave its modules on PSModulePath. Load the
    // archive module that ships with the Windows PowerShell process we start.
    const command = [
      "Import-Module (Join-Path $PSHOME 'Modules\\Microsoft.PowerShell.Archive') -ErrorAction Stop",
      `Expand-Archive -LiteralPath '${zipPath.replaceAll("'", "''")}' -DestinationPath '${outDir.replaceAll("'", "''")}' -Force -ErrorAction Stop`
    ].join('; ');
    await execFileAsync('powershell', ['-NoProfile', '-Command', command], {
      ...execOptions,
      windowsHide: true
    });
    return;
  }
  try {
    await execFileAsync('unzip', ['-q', zipPath, '-d', outDir], execOptions);
  } catch {
    await execFileAsync('tar', ['-xf', zipPath, '-C', outDir], execOptions);
  }
}

/**
 * 安装（或修复）一套分词词典。
 *
 * 流程：幂等检查 → 磁盘空间校验 → 缓存复用或下载（带进度）→ sha256 校验 →
 * 解压到 `.stage-<id>` → 上提单层包裹目录 → 原子改名 → 写 pin。
 *
 * 任何一步失败都只清理临时产物，**既有可用目录保持不动**。
 */
export async function installDictionary(options: InstallDictionaryOptions): Promise<InstallDictionaryResult> {
  const { id, version, dictDir, cacheDir } = options;
  const bundledDictDir = resolveBundledDictDir();
  if (bundledDictDir && isPathInsideDirectory(dictDir, bundledDictDir)) {
    throw new Error(`分词词典只能安装到可写工作区，不能写入随包只读目录：${dictDir}`);
  }
  const spec = findTokenizerDictionary(id);
  if (!spec) {
    throw new Error(`未知的分词词典 id：${id}`);
  }

  const targetDir = path.join(dictDir, dictionaryDirName(id));
  const expectedSha = spec.sha256;

  report(options, { phase: 'checking', receivedBytes: 0, totalBytes: 0, percent: -1 });

  const current = await inspectDictionary({ id, version, dictDir });
  if (current.upToDate) {
    report(options, { phase: 'done', receivedBytes: 0, totalBytes: 0, percent: 100 });
    return {
      installed: false,
      targetDir,
      sha256: expectedSha ?? '',
      sha256WasUnpinned: false
    };
  }

  await mkdir(cacheDir, { recursive: true });
  await mkdir(dictDir, { recursive: true });

  // 预估体积：优先用 catalog 的近似值，配合安全倍数留出解压余量。
  const estimate = Math.round(spec.approxSizeBytes * DISK_SPACE_SAFETY_FACTOR) || 0;
  const free = await availableBytes(dictDir);
  if (estimate > 0 && free !== null && free < estimate) {
    throw new Error(
      `磁盘空间不足：安装 ${spec.label} 约需 ${(estimate / 1e6).toFixed(0)}MB，` +
        `可用 ${(free / 1e6).toFixed(0)}MB（${dictDir}）`
    );
  }

  const zipPath = path.join(cacheDir, dictionaryAssetName(id, version));
  let sha256: string;

  // 缓存命中：直接用已下载的 zip，只做校验，不重复下载。
  if (existsSync(zipPath)) {
    sha256 = sha256File(zipPath);
    if (expectedSha && sha256 !== expectedSha) {
      await rm(zipPath, { force: true });
      throw new Error(`缓存 zip 校验失败，已删除：${zipPath}\n  期望 ${expectedSha}\n  实际 ${sha256}`);
    }
    report(options, { phase: 'verifying', receivedBytes: 0, totalBytes: 0, percent: 100 });
  } else {
    const partialPath = `${zipPath}.part`;
    try {
      const result = await downloadToFile(
        dictionaryDownloadUrl(id, version),
        partialPath,
        (received, total) => {
          report(options, {
            phase: 'downloading',
            receivedBytes: received,
            totalBytes: total,
            percent: total > 0 ? Math.min(99, Math.floor((received / total) * 100)) : -1
          });
        },
        options.fetchImpl
      );
      sha256 = result.sha256;

      report(options, {
        phase: 'verifying',
        receivedBytes: result.totalBytes,
        totalBytes: result.totalBytes,
        percent: 100
      });

      if (expectedSha && sha256 !== expectedSha) {
        throw new Error(
          `sha256 校验失败，已丢弃下载产物：${dictionaryAssetName(id, version)}\n` +
            `  期望 ${expectedSha}\n  实际 ${sha256}`
        );
      }
      await rename(partialPath, zipPath);
    } catch (error) {
      // 失败清理：半成品 zip 绝不留下，否则下次会被当成"缓存命中"。
      await rm(partialPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  const stageDir = path.join(dictDir, `.stage-${id}`);
  await rm(stageDir, { recursive: true, force: true });
  await mkdir(stageDir, { recursive: true });

  try {
    report(options, { phase: 'extracting', receivedBytes: 0, totalBytes: 0, percent: 100 });
    await extractZip(zipPath, stageDir);

    // 官方 zip 会包一层同名根目录，需要上提一层。
    const entries = readdirSync(stageDir);
    let sourceDir = stageDir;
    if (entries.length === 1) {
      const inner = path.join(stageDir, entries[0]);
      if ((await stat(inner)).isDirectory()) {
        sourceDir = inner;
      }
    }

    if (!REQUIRED_DICT_FILES.every((file) => existsSync(path.join(sourceDir, file)))) {
      throw new Error(`解压结果不完整（缺少 ${REQUIRED_DICT_FILES.join(' / ')}）：${sourceDir}`);
    }

    // 到这里才动既有目录：先删旧的、再改名放进新的。
    await rm(targetDir, { recursive: true, force: true });
    if (sourceDir === stageDir) {
      // 内容直接在 stage 根下：先把 stage 改名成目标，再补 pin。
      await rename(stageDir, targetDir);
    } else {
      await rename(sourceDir, targetDir);
    }
    await rm(stageDir, { recursive: true, force: true });
    await writeFile(path.join(targetDir, PIN_FILE_NAME), pinContent(version, sha256), 'utf8');
  } catch (error) {
    await rm(stageDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }

  report(options, { phase: 'done', receivedBytes: 0, totalBytes: 0, percent: 100 });

  return {
    installed: true,
    targetDir,
    sha256,
    sha256WasUnpinned: !expectedSha
  };
}
