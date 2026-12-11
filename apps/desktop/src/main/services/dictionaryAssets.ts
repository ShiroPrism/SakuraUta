/**
 * 分词词典资产服务（ADR-0020）——设置页「分词词典」的数据面。
 *
 * 职责刻意做薄：真正的下载/校验/解压/落盘全在 `@okashi/nlp` 的 `dict-install.ts`
 * 里（与 `pnpm fetch:dicts` 共用一份实现）。本模块只负责：
 *   1. 持有**下载进度内存态**（与 `rebuildProgress` 同一种形态）；
 *   2. 把「引擎状态 + catalog + 本机安装状态 + 用户选择」汇总成一份可供 UI 渲染的快照；
 *   3. 串行化下载（同一时刻只允许一个）。
 */

import path from 'node:path';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';

import {
  DEFAULT_JA_DICT_KIND,
  DEFAULT_ZH_DICT_KIND,
  JA_TOKENIZER_DICTIONARIES,
  TOKENIZER_DICTIONARIES,
  ZH_TOKENIZER_DICTIONARIES,
  dictionaryAssetName,
  dictionaryDirName,
  findTokenizerDictionary,
  getEngineBindingVersion,
  installDictionary,
  inspectDictionary,
  isDictionaryAvailable,
  isPathInsideDirectory,
  resolveBundledDictDir,
  resolveDictionaryDirectory,
  type InstallProgress,
  type TokenizerDictionarySettings
} from '@okashi/nlp';

import type { TokenizerDictionaryItem, TokenizerDictionariesResponse } from '@shared/types/tokenizerDictionary.js';
import { findWorkspaceRoot } from './workspaceConfig.js';
import {
  readTokenizerDictionarySettings,
  setBundledDictionaryDeleted,
  writeTokenizerDictionarySetting
} from './workspaceConfig.js';

/** 单个词典的下载运行态。 */
interface DownloadState {
  id: string;
  running: boolean;
  percent: number | null;
  receivedBytes: number;
  totalBytes: number;
  error: string | null;
}

const downloads = new Map<string, DownloadState>();

function stateFor(id: string): DownloadState {
  const existing = downloads.get(id);
  if (existing) {
    return existing;
  }
  const created: DownloadState = {
    id,
    running: false,
    percent: null,
    receivedBytes: 0,
    totalBytes: 0,
    error: null
  };
  downloads.set(id, created);
  return created;
}

/** 是否已有下载在跑（同一时刻只允许一个：并发下载会互相争抢带宽与磁盘）。 */
export function isDownloading(): boolean {
  for (const state of downloads.values()) {
    if (state.running) {
      return true;
    }
  }
  return false;
}

async function dictionaryDirs(): Promise<{ dictDir: string; cacheDir: string; bundledDictDir?: string }> {
  const root = await findWorkspaceRoot(process.cwd());
  return {
    dictDir: path.resolve(root, 'data', 'dicts'),
    cacheDir: path.resolve(root, 'data', 'dicts-cache'),
    bundledDictDir: resolveBundledDictDir()
  };
}

/** 桌面端优先走 Electron `net.fetch`（自动继承系统代理），纯 Node 单测回退全局 `fetch`。 */
function resolveDesktopDictionaryFetch(): typeof fetch {
  if (!process.versions.electron) {
    return fetch;
  }
  return async (input, init) => {
    try {
      const { app, net } = await import('electron');
      if (!app.isReady()) {
        await app.whenReady();
      }
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const response = await net.fetch(url, init as Parameters<typeof net.fetch>[1]);
      return response as unknown as Response;
    } catch {
      return fetch(input, init);
    }
  };
}

function isBundledDictionaryDeleted(settings: TokenizerDictionarySettings, id: string): boolean {
  return settings.deletedBundledIds?.includes(id) === true;
}

/**
 * 汇总状态快照。
 *
 * `desired`/`effective` 的区分是这里的核心：用户选了新词典但还没重建时，
 * 查询侧仍用旧词典（与索引同源），界面必须能表达"已选 X，索引仍是 Y，需重建"。
 *
 * 官方设置页展示全部 7 套（ADR-0057）：日语 4 套（4 选 1）、中文 2 套（2 选 1）、
 * 韩语 1 套（安装即生效）。`selected` / `effective` 按语言分别计算。
 */
export async function getDictionaryStatus(options?: { rebuilding?: boolean }): Promise<TokenizerDictionariesResponse> {
  const bindingVersion = getEngineBindingVersion();
  const { dictDir, bundledDictDir } = await dictionaryDirs();
  const settings = await readTokenizerDictionarySettings();

  const selectedJa = JA_TOKENIZER_DICTIONARIES.some((spec) => spec.id === settings.ja)
    ? (settings.ja as string)
    : DEFAULT_JA_DICT_KIND;
  const effectiveJa = JA_TOKENIZER_DICTIONARIES.some((spec) => spec.id === settings.effectiveJa)
    ? (settings.effectiveJa as string)
    : selectedJa;
  const selectedZh = ZH_TOKENIZER_DICTIONARIES.some((spec) => spec.id === settings.zh)
    ? (settings.zh as string)
    : DEFAULT_ZH_DICT_KIND;
  const effectiveZh = ZH_TOKENIZER_DICTIONARIES.some((spec) => spec.id === settings.effectiveZh)
    ? (settings.effectiveZh as string)
    : selectedZh;

  const items: TokenizerDictionaryItem[] = [];
  for (const spec of TOKENIZER_DICTIONARIES) {
    const state = stateFor(spec.id);
    const workspaceInstalled = await inspectDictionary({ id: spec.id, version: bindingVersion, dictDir });
    const bundledAsset =
      spec.id === 'ipadic' && bundledDictDir
        ? await inspectDictionary({ id: spec.id, version: bindingVersion, dictDir: bundledDictDir })
        : null;
    const bundled = bundledAsset?.installed === true;
    const deleted = bundled && isBundledDictionaryDeleted(settings, spec.id);
    const installed = !deleted && (workspaceInstalled.upToDate || bundledAsset?.upToDate === true);
    const usable = !deleted && (workspaceInstalled.installed || bundledAsset?.installed === true);
    const installedVersion = deleted
      ? null
      : workspaceInstalled.upToDate
        ? (workspaceInstalled.installedVersion ?? null)
        : bundledAsset?.upToDate
          ? (bundledAsset.installedVersion ?? null)
          : workspaceInstalled.installed
            ? (workspaceInstalled.installedVersion ?? null)
            : null;
    // 韩语只有一套：目录完整即视为「使用中」，不需要选用 / 重建。
    const koActive = spec.language === 'ko' && usable;
    items.push({
      id: spec.id,
      label: spec.label,
      description: spec.description,
      language: spec.language,
      configurable: spec.configurable,
      approxSizeBytes: spec.approxSizeBytes,
      minBindingVersion: spec.minBindingVersion,
      available: isDictionaryAvailable(spec, bindingVersion),
      installed,
      bundled,
      deleted,
      usable,
      installedVersion,
      effective:
        spec.language === 'ja' ? spec.id === effectiveJa : spec.language === 'zh' ? spec.id === effectiveZh : koActive,
      selected:
        spec.language === 'ja' ? spec.id === selectedJa : spec.language === 'zh' ? spec.id === selectedZh : koActive,
      downloading: state.running,
      progressPercent: state.running ? state.percent : null,
      receivedBytes: state.running ? state.receivedBytes : 0,
      totalBytes: state.running ? state.totalBytes : 0,
      error: state.error,
      sha256Pinned: spec.sha256 !== null
    });
  }

  return {
    bindingVersion,
    rebuilding: options?.rebuilding ?? false,
    ja: {
      desired: selectedJa,
      effective: effectiveJa,
      rebuildRequired: selectedJa !== effectiveJa
    },
    zh: {
      desired: selectedZh,
      effective: effectiveZh,
      rebuildRequired: selectedZh !== effectiveZh
    },
    items
  };
}

/**
 * 下载完成钩子。
 *
 * 本模块刻意保持**叶子**（只依赖 `workspaceConfig`）：安装成功之后要做什么（重载查询侧
 * 分析器、补 enrich）是上层编排，由 `apiServer` 组合注入——这里不 import
 * `searchRuntime` / `libraryIndexer`，避免出现「词典资产服务反向依赖索引族」的环。
 */
export interface DictionaryDownloadHooks {
  /** 词典已安装到磁盘（`installDictionary` 成功且校验通过）后调用。 */
  onInstalled?: (id: string) => void | Promise<void>;
}

/**
 * 启动一次下载（立即返回，进度由状态端点轮询）。
 *
 * 接受 catalog 里**任意已知 id**（含 ko / zh）。随包 IPADIC 的恢复走独立标记，
 * 其他词典通过这里下载。是否可「选用」与能否下载是两件事，不在这里耦合。
 *
 * 错误**不抛出**给 HTTP 层，而是记进该词典的 `error` 里：下载是长任务，
 * 失败原因要能留在界面上让用户看到，而不是变成一个瞬时的 500。
 */
export function startDictionaryDownload(
  id: string,
  hooks?: DictionaryDownloadHooks
): { started: boolean; reason?: string } {
  const spec = findTokenizerDictionary(id);
  if (!spec) {
    return { started: false, reason: `未知的词典：${id}` };
  }
  const bindingVersion = getEngineBindingVersion();
  if (!isDictionaryAvailable(spec, bindingVersion)) {
    return {
      started: false,
      reason: `${spec.label} 需要 lindera ≥ ${spec.minBindingVersion}，当前绑定为 ${bindingVersion}`
    };
  }
  if (isDownloading()) {
    return { started: false, reason: '已有下载在进行中，请等它结束。' };
  }

  const state = stateFor(spec.id);
  state.running = true;
  state.percent = -1;
  state.receivedBytes = 0;
  state.totalBytes = 0;
  state.error = null;

  void (async () => {
    try {
      const { dictDir, cacheDir } = await dictionaryDirs();
      const onProgress = (progress: InstallProgress): void => {
        state.percent = progress.percent;
        if (progress.totalBytes > 0) {
          state.receivedBytes = progress.receivedBytes;
          state.totalBytes = progress.totalBytes;
        }
      };
      const result = await installDictionary({
        id: spec.id,
        version: bindingVersion,
        dictDir,
        cacheDir,
        onProgress,
        fetchImpl: resolveDesktopDictionaryFetch()
      });
      state.percent = 100;
      if (result.sha256WasUnpinned) {
        console.warn(`[dictionary] ${spec.label} 未 pin 校验值，请把 sha256 回填到 dict-catalog.ts：${result.sha256}`);
      }
      // 安装已成功，钩子里的失败**不得**倒灌成「下载失败」：否则界面会把一次已经落盘的
      // 词典显示成失败并让用户重下。`state.running` 由 finally 复位，钩子抛错也不影响。
      try {
        await hooks?.onInstalled?.(spec.id);
      } catch (error) {
        console.error(`[dictionary] ${spec.label} 下载完成后的重载/补分词失败：`, error);
      }
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
      console.error(`[dictionary] ${spec.label} 下载失败：`, error);
    } finally {
      state.running = false;
    }
  })();

  return { started: true };
}

/**
 * 选用某套词典。
 *
 * 只写**期望值**：它要等一次全库重建才会真正生效（届时对应语言的 effective 被回填，
 * 查询侧才切过去）。未安装或绑定版本不足的词典不允许被选中——"选了跑不起来"
 * 比禁用更糟。韩语只有一套，安装即生效，不参与选用。
 */
export async function selectDictionary(
  id: string
): Promise<{ ok: true; rebuildRequired: boolean } | { ok: false; reason: string }> {
  const spec = findTokenizerDictionary(id);
  if (!spec) {
    return { ok: false, reason: `未知的词典：${id}` };
  }
  if (!spec.configurable) {
    return { ok: false, reason: `${spec.label} 安装即生效，无需选用。` };
  }
  const language = spec.language as 'ja' | 'zh';
  const bindingVersion = getEngineBindingVersion();
  if (!isDictionaryAvailable(spec, bindingVersion)) {
    return {
      ok: false,
      reason: `${spec.label} 需要 lindera ≥ ${spec.minBindingVersion}，当前绑定为 ${bindingVersion}`
    };
  }
  const { dictDir, bundledDictDir } = await dictionaryDirs();
  const settings = await readTokenizerDictionarySettings();
  const bundledDeleted = spec.id === 'ipadic' && isBundledDictionaryDeleted(settings, spec.id);
  const workspaceInstalled = await inspectDictionary({ id, version: bindingVersion, dictDir });
  const bundledInstalled =
    spec.id === 'ipadic' && bundledDictDir && !bundledDeleted
      ? await inspectDictionary({ id: spec.id, version: bindingVersion, dictDir: bundledDictDir })
      : null;
  const resolved = bundledDeleted ? null : resolveDictionaryDirectory({ dictDir, bundledDictDir, id });
  if (!workspaceInstalled.upToDate && bundledInstalled?.upToDate !== true && !resolved) {
    return { ok: false, reason: `${spec.label} 尚未下载完成，请先下载。` };
  }

  await writeTokenizerDictionarySetting(language, id);
  const nextSettings = await readTokenizerDictionarySettings();
  const effective = language === 'ja' ? (nextSettings.effectiveJa ?? id) : (nextSettings.effectiveZh ?? id);
  return { ok: true, rebuildRequired: effective !== id };
}

/**
 * 删除本地词典：只删 `data/dicts/lindera-<id>` 与当前绑定版本的缓存 zip。
 *
 * 不删索引 / `lyric_tokens` / `line_token_cache` / 用户词典：既有分词结果仍由该词典
 * 产出且有效；重新下载同版本即可继续使用。下载中拒绝删除（避免与安装器并发写目录）。
 */
export async function removeDictionary(id: string): Promise<{ removed: true } | { removed: false; reason: string }> {
  const spec = findTokenizerDictionary(id);
  if (!spec) {
    return { removed: false, reason: `未知的词典：${id}` };
  }
  if (isDownloading()) {
    return { removed: false, reason: '已有下载在进行中，请等它结束。' };
  }

  const bindingVersion = getEngineBindingVersion();
  const { dictDir, cacheDir, bundledDictDir } = await dictionaryDirs();
  const targetDir = path.join(dictDir, dictionaryDirName(spec.id));
  const settings = await readTokenizerDictionarySettings();
  const bundledInstalled =
    spec.id === 'ipadic' && bundledDictDir
      ? await inspectDictionary({ id: spec.id, version: bindingVersion, dictDir: bundledDictDir })
      : null;
  const hasBundledAsset = bundledInstalled?.installed === true;

  if (hasBundledAsset) {
    const selectedJa = settings.ja ?? DEFAULT_JA_DICT_KIND;
    const effectiveJa = settings.effectiveJa ?? selectedJa;
    const alternativeJa =
      selectedJa === effectiveJa && effectiveJa !== spec.id
        ? await inspectDictionary({ id: effectiveJa, version: bindingVersion, dictDir })
        : null;
    if (!alternativeJa?.installed) {
      return {
        removed: false,
        reason: `请先下载并应用另一套日语词典，再删除 ${spec.label}。`
      };
    }
    if (bundledDictDir && isPathInsideDirectory(targetDir, bundledDictDir)) {
      return { removed: false, reason: `${spec.label} 的只读安装资源不允许直接写入。` };
    }
    if (existsSync(targetDir)) {
      try {
        await rm(targetDir, { recursive: true, force: true });
      } catch (error) {
        if (existsSync(targetDir)) {
          const reason = error instanceof Error ? error.message : String(error);
          return { removed: false, reason: `删除 ${spec.label} 失败：${reason}` };
        }
      }
    }
    try {
      const cachedZip = path.join(cacheDir, dictionaryAssetName(spec.id, bindingVersion));
      await rm(cachedZip, { force: true });
      await rm(`${cachedZip}.part`, { force: true });
    } catch (error) {
      console.warn(`[dictionary] ${spec.label} 缓存清理失败：`, error);
    }
    await setBundledDictionaryDeleted(spec.id, true);
    downloads.delete(spec.id);
    return { removed: true };
  }

  if (!existsSync(targetDir)) {
    return { removed: false, reason: `${spec.label} 尚未下载。` };
  }
  if (bundledDictDir && isPathInsideDirectory(targetDir, bundledDictDir)) {
    return { removed: false, reason: `${spec.label} 由安装包以只读资产提供，无法从设置页删除。` };
  }

  try {
    await rm(targetDir, { recursive: true, force: true });
  } catch (error) {
    // Windows 上可能部分删除后仍报 EBUSY；只要目录已经不在了，功能上的删除已完成。
    if (existsSync(targetDir)) {
      const reason = error instanceof Error ? error.message : String(error);
      return { removed: false, reason: `删除 ${spec.label} 失败：${reason}` };
    }
  }

  try {
    const cachedZip = path.join(cacheDir, dictionaryAssetName(spec.id, bindingVersion));
    await rm(cachedZip, { force: true });
    await rm(`${cachedZip}.part`, { force: true });
  } catch (error) {
    // 目录已删除；缓存 zip 清不掉只是没释放那块空间，不把整个删除标成失败。
    console.warn(`[dictionary] ${spec.label} 缓存清理失败：`, error);
  }

  downloads.delete(spec.id);
  return { removed: true };
}

/** 恢复用户此前删除的随包词典；只改变 settings 中的停用标记。 */
export async function restoreBundledDictionary(
  id: string
): Promise<{ restored: true } | { restored: false; reason: string }> {
  const spec = findTokenizerDictionary(id);
  if (!spec || id !== 'ipadic') {
    return { restored: false, reason: `未知的内置词典：${id}` };
  }
  const { dictDir, bundledDictDir } = await dictionaryDirs();
  const bundledInstalled = bundledDictDir
    ? await inspectDictionary({
        id: spec.id,
        version: getEngineBindingVersion(),
        dictDir: bundledDictDir
      })
    : null;
  if (bundledInstalled?.installed !== true || !resolveDictionaryDirectory({ dictDir, bundledDictDir, id: spec.id })) {
    return { restored: false, reason: `${spec.label} 的安装资源不可用。` };
  }
  await setBundledDictionaryDeleted(spec.id, false);
  return { restored: true };
}
