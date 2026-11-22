/**
 * 下载 Lindera 预构建分词词典（新环境引导：`pnpm fetch:dicts`）。
 *
 * 这是 `@okashi/nlp` 里 `dict-install.ts` 的**薄 CLI 包装**——下载/校验/解压/
 * 落盘的全部逻辑都在那个模块里，与设置页的下载按钮共用一份实现（ADR-0020）。
 *
 * 为什么用 `tsx` 跑 `.mts` 而不是 plain node 跑 `.mjs`：
 * 引导顺序是 `pnpm install` → `pnpm fetch:dicts` → 构建，即本脚本**必须在没有
 * 任何构建产物时可用**。因此它 import 的是 `packages/nlp/src/*` 的 TS 源码
 * （靠根 devDependencies 里的 tsx 直接执行），而不是 `dist`。若改 import dist，
 * 就得先 build 才能 fetch，引导顺序会被破坏。
 *
 * Usage:
 *   pnpm fetch:dicts                      # 官方日语四项（默认）
 *   pnpm fetch:dicts ipadic unidic        # 只装指定几套
 *   pnpm fetch:dicts --all                # 全部 7 套（含 cc-cedict / jieba / ko-dic）
 *
 * 官方分词词典共 7 套：日语 4（学习 + 搜索）、中文 2（仅词汇搜索）、韩语 1（仅词汇搜索）。
 * 默认只装日语四套以节省磁盘；`--all` 供需要中韩词汇搜索的开发 / 测试环境使用（ADR-0057）。
 *
 * See ADR-0008 / ADR-0020 / ADR-0054 / ADR-0057.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import {
  JA_TOKENIZER_DICTIONARIES,
  TOKENIZER_DICTIONARIES,
  findTokenizerDictionary
} from '../packages/nlp/src/dict-catalog.js';
import { installDictionary, type InstallProgress } from '../packages/nlp/src/dict-install.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const dictDir = path.resolve(repoRoot, 'data', 'dicts');
const cacheDir = path.resolve(repoRoot, 'data', 'dicts-cache');

const nlpRequire = createRequire(path.resolve(repoRoot, 'packages', 'nlp', 'package.json'));

/**
 * 下载版本必须与**已安装的引擎绑定版本**一致：词典二进制格式与该版本绑定
 * （官方有 migration_v5_to_v6 破坏性变更文档），取"最新"会拿到读不了的词典。
 */
function currentBindingVersion(): string {
  const lindera = nlpRequire('lindera') as { version?: () => string };
  const version = typeof lindera.version === 'function' ? lindera.version() : '';
  if (!version) {
    throw new Error('无法读取 lindera 版本；词典版本必须与绑定版本对齐，不能猜。');
  }
  return version;
}

function formatMb(bytes: number): string {
  return `${(bytes / 1e6).toFixed(1)}MB`;
}

/**
 * 进度回调：下载阶段在 TTY 下单行覆盖；`extracting`/`verifying` 各提示一次
 * （大词典解压要几十秒，静默会让人以为卡住）。`checking`/`done` 不打印——
 * 它们的结论由调用方的"已是最新 / 就绪"一句话表达。
 */
function makeProgressLogger(label: string): (progress: InstallProgress) => void {
  let lastPercent = -1;
  const isTty = Boolean(process.stdout.isTTY);
  return (progress) => {
    if (progress.phase === 'verifying' || progress.phase === 'extracting') {
      if (isTty) {
        process.stdout.write('\r');
      }
      console.log(`[fetch-dicts] ${label}: ${progress.phase === 'verifying' ? '校验' : '解压'}中…`);
      return;
    }
    if (progress.phase !== 'downloading') {
      return;
    }
    if (!isTty) {
      return;
    }
    if (progress.percent === lastPercent) {
      return;
    }
    lastPercent = progress.percent;
    const detail =
      progress.percent >= 0
        ? `${progress.percent}% (${formatMb(progress.receivedBytes)} / ${formatMb(progress.totalBytes)})`
        : formatMb(progress.receivedBytes);
    process.stdout.write(`\r[fetch-dicts] ${label}: 下载中 ${detail}   `);
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const all = args.includes('--all');
  const wanted = args.filter((arg) => !arg.startsWith('--'));

  const selected =
    wanted.length > 0
      ? wanted
          .map((name) => {
            const spec = findTokenizerDictionary(name);
            if (!spec) {
              console.error(`[fetch-dicts] 未知词典：${name}`);
              console.error(`[fetch-dicts] 可用：${TOKENIZER_DICTIONARIES.map((d) => d.id).join(', ')}`);
              process.exitCode = 1;
              return null;
            }
            return spec;
          })
          .filter((spec): spec is NonNullable<typeof spec> => spec !== null)
      : all
        ? [...TOKENIZER_DICTIONARIES]
        : [...JA_TOKENIZER_DICTIONARIES];

  if (selected.length === 0) {
    return;
  }

  const version = currentBindingVersion();
  console.log(`[fetch-dicts] 引擎绑定版本 ${version} → 下载对应版本词典`);
  console.log(`[fetch-dicts] 目标目录 ${dictDir}`);

  let failed = 0;
  for (const spec of selected) {
    const label = `${spec.label} (${spec.id})`;
    try {
      console.log(`\n[fetch-dicts] ${label}: ${spec.description}`);
      const result = await installDictionary({
        id: spec.id,
        version,
        dictDir,
        cacheDir,
        onProgress: makeProgressLogger(label)
      });
      if (process.stdout.isTTY) {
        process.stdout.write('\r');
      }
      if (!result.installed) {
        console.log(`[fetch-dicts] ${label}: 已是最新，跳过`);
        continue;
      }
      console.log(`[fetch-dicts] ${label}: 就绪 ${result.targetDir}`);
      if (result.sha256WasUnpinned) {
        console.log(
          `[fetch-dicts] ${label}: 该词典未 pin 校验值，请把 sha256 回填到 dict-catalog.ts：\n` +
            `  sha256: '${result.sha256}'`
        );
      }
    } catch (error) {
      failed += 1;
      console.error(`[fetch-dicts] ${label}: 失败 —— ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (failed > 0) {
    process.exitCode = 1;
  }
}

await main();
