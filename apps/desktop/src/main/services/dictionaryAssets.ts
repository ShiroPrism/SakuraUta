/**
 * 分词词典资产服务（ADR-0020）——设置页「分词词典」的数据面。
 *
 * 职责刻意做薄：真正的下载/校验/解压/落盘全在 `@okashi/jp-nlp` 的 `dict-install.ts`
 * 里（与 `pnpm fetch:dicts` 共用一份实现）。本模块只负责：
 *   1. 持有**下载进度内存态**（与 `rebuildProgress` 同一种形态）；
 *   2. 把「引擎状态 + catalog + 本机安装状态 + 用户选择」汇总成一份可供 UI 渲染的快照；
 *   3. 串行化下载（同一时刻只允许一个）。
 */

import path from 'node:path';

import {
  JA_TOKENIZER_DICTIONARIES,
  getEngineBindingVersion,
  installDictionary,
  inspectDictionary,
  isDictionaryAvailable,
  type InstallProgress
} from '@okashi/jp-nlp';

import type { TokenizerDictionaryItem, TokenizerDictionariesResponse } from '@shared/types/tokenizerDictionary.js';
import { findWorkspaceRoot } from './workspaceConfig.js';
import { readTokenizerDictionarySettings, writeTokenizerDictionarySetting } from './workspaceConfig.js';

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

async function dictionaryDirs(): Promise<{ dictDir: string; cacheDir: string }> {
  const root = await findWorkspaceRoot(process.cwd());
  return {
    dictDir: path.resolve(root, 'data', 'dicts'),
    cacheDir: path.resolve(root, 'data', 'dicts-cache')
  };
}

/**
 * 汇总状态快照。
 *
 * `desired`/`effective` 的区分是这里的核心：用户选了新词典但还没重建时，
 * 查询侧仍用旧词典（与索引同源），界面必须能表达"已选 X，索引仍是 Y，需重建"。
 */
export async function getDictionaryStatus(options?: { rebuilding?: boolean }): Promise<TokenizerDictionariesResponse> {
  const bindingVersion = getEngineBindingVersion();
  const { dictDir } = await dictionaryDirs();
  const settings = await readTokenizerDictionarySettings();

  const selectedId = JA_TOKENIZER_DICTIONARIES.some((spec) => spec.id === settings.ja)
    ? (settings.ja as string)
    : JA_TOKENIZER_DICTIONARIES[0].id;
  const effectiveId = JA_TOKENIZER_DICTIONARIES.some((spec) => spec.id === settings.effectiveJa)
    ? (settings.effectiveJa as string)
    : selectedId;

  const items: TokenizerDictionaryItem[] = [];
  for (const spec of JA_TOKENIZER_DICTIONARIES) {
    const state = stateFor(spec.id);
    const installed = await inspectDictionary({ id: spec.id, version: bindingVersion, dictDir });
    items.push({
      id: spec.id,
      label: spec.label,
      description: spec.description,
      approxSizeBytes: spec.approxSizeBytes,
      minBindingVersion: spec.minBindingVersion,
      available: isDictionaryAvailable(spec, bindingVersion),
      installed: installed.upToDate,
      installedVersion: installed.upToDate ? (installed.installedVersion ?? null) : null,
      effective: spec.id === effectiveId,
      selected: spec.id === selectedId,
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
    desired: selectedId,
    effective: effectiveId,
    rebuildRequired: selectedId !== effectiveId,
    rebuilding: options?.rebuilding ?? false,
    items
  };
}

/**
 * 启动一次下载（立即返回，进度由状态端点轮询）。
 *
 * 错误**不抛出**给 HTTP 层，而是记进该词典的 `error` 里：下载是长任务，
 * 失败原因要能留在界面上让用户看到，而不是变成一个瞬时的 500。
 */
export function startDictionaryDownload(id: string): { started: boolean; reason?: string } {
  const spec = JA_TOKENIZER_DICTIONARIES.find((item) => item.id === id);
  if (!spec) {
    return { started: false, reason: `未知的词典：${id}` };
  }
  const bindingVersion = getEngineBindingVersion();
  if (!isDictionaryAvailable(spec, bindingVersion)) {
    return {
      started: false,
      reason: `${spec.label} 需要 lindera-nodejs ≥ ${spec.minBindingVersion}，当前绑定为 ${bindingVersion}`
    };
  }
  if (isDownloading()) {
    return { started: false, reason: '已有下载在进行中，请等它结束。' };
  }

  const state = stateFor(id);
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
      const result = await installDictionary({ id, version: bindingVersion, dictDir, cacheDir, onProgress });
      state.percent = 100;
      if (result.sha256WasUnpinned) {
        console.warn(
          `[dictionary] ${spec.label} 未 pin 校验值，请把 sha256 回填到 dict-catalog.ts：${result.sha256}`
        );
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
 * 只写**期望值**：它要等一次全库重建才会真正生效（届时 `effectiveJa` 被回填，
 * 查询侧才切过去）。未安装或绑定版本不足的词典不允许被选中——"选了跑不起来"
 * 比禁用更糟。
 */
export async function selectDictionary(id: string): Promise<{ ok: true; rebuildRequired: boolean } | { ok: false; reason: string }> {
  const spec = JA_TOKENIZER_DICTIONARIES.find((item) => item.id === id);
  if (!spec) {
    return { ok: false, reason: `未知的词典：${id}` };
  }
  const bindingVersion = getEngineBindingVersion();
  if (!isDictionaryAvailable(spec, bindingVersion)) {
    return {
      ok: false,
      reason: `${spec.label} 需要 lindera-nodejs ≥ ${spec.minBindingVersion}，当前绑定为 ${bindingVersion}`
    };
  }
  const { dictDir } = await dictionaryDirs();
  const installed = await inspectDictionary({ id, version: bindingVersion, dictDir });
  if (!installed.upToDate) {
    return { ok: false, reason: `${spec.label} 尚未下载完成，请先下载。` };
  }

  await writeTokenizerDictionarySetting(id);
  const settings = await readTokenizerDictionarySettings();
  return { ok: true, rebuildRequired: (settings.effectiveJa ?? id) !== id };
}
