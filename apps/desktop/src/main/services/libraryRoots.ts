import path from 'node:path';

/**
 * 曲库目录的**归属判定**（文件夹视图的建树基准，design.md §4）。
 *
 * 为什么需要它：`songId` 相对的是**歌词根**（`scanner.ts` 的配对 key），音频根与歌词根
 * 可以分开配置，所以"这首歌属于哪个扫描根、在根下的哪一层"只能由绝对路径 `media_path`
 * 反推。归属与路径规整属文件系统层，故落在主进程（design.md Key Decisions）。
 *
 * ⚠️ 本模块**只吃字符串**：不 import Electron / better-sqlite3 / vue。
 * 这样 `tests/check-library-roots.mjs` 能直接在 node 里把六条规则钉死（环境无关，
 * 不需要真实磁盘、不需要运行中的应用）。
 */

/** 两侧比较都要先过的归一化：`path.resolve` → 分隔符统一为 `/` → 去掉尾部 `/`。 */
function toComparisonKey(input: string): string {
  const resolved = path.resolve(input).replace(/\\/g, '/');
  const trimmed = resolved.replace(/\/+$/, '');
  return trimmed || '/';
}

/**
 * 比较用的长度归一形式。
 *
 * ⚠️ 返回值**不是**一条可靠的磁盘路径（分隔符被统一成 `/`），只用于比较
 * （它甚至可能带上 `process.cwd()` 前缀，见 `path.resolve`）。对外的
 * `rootPath` / `dirPath` 一律用配置与 DB 里的**原始拼写**。
 *
 * 大小写：Windows 下文件系统不区分大小写，故命中判定再 `.toLowerCase()`
 * （见 `foldKey`）；POSIX 下保持大小写敏感。
 */
export function normalizeRoot(root: string): string {
  return toComparisonKey(root);
}

const CASE_INSENSITIVE = process.platform === 'win32';

/**
 * 大小写折叠**只用于比较**（design.md §4 规则 1）。
 *
 * ⚠️ 绝不能把折叠后的串当结果用：`F:\Music\jp\AAA` 折叠成 `.../jp/aaa` 会改写真实目录名，
 * 左栏会显示小写、节点身份也不再等于 DB 里的 `dirPath`。所以下面同时保留两份键 ——
 * 命中判定用折叠键，切片取值用原始键（见 `resolveLibraryRoot`）。
 */
function foldKey(normalizedKey: string): string {
  return CASE_INSENSITIVE ? normalizedKey.toLowerCase() : normalizedKey;
}

/** 取比较键的父目录（纯字符串，不依赖平台分隔符）。 */
function parentKey(normalizedKey: string): string {
  const index = normalizedKey.lastIndexOf('/');
  if (index < 0) {
    return normalizedKey;
  }
  return index === 0 ? '/' : normalizedKey.slice(0, index);
}

export interface LibraryRootMatch {
  /** 命中的扫描根，用配置里的**原始拼写**（与 `/api/songs` 的 `roots` 逐字相同）。 */
  rootPath: string;
  /** 相对该根的目录，正斜杠；根下直存为 `''`。 */
  relativeDir: string;
}

/**
 * 把音频文件的绝对路径归属到某个扫描根。
 *
 * 六条规则（design.md §4）：大小写不敏感（仅 Windows）／目录边界／最长前缀优先／
 * 重复根在 `dedupeRoots` 里去掉／无归属返回 `null`／不 import 任何运行时依赖。
 */
export function resolveLibraryRoot(mediaPath: string, roots: string[]): LibraryRootMatch | null {
  if (typeof mediaPath !== 'string' || !mediaPath.trim()) {
    return null;
  }

  // 归属的是**文件所在目录**：根下直存的文件其目录键恰等于根键 → relativeDir = ''。
  const fileDirKey = parentKey(toComparisonKey(mediaPath));
  const fileDirFoldedKey = foldKey(fileDirKey);

  let best: { rootPath: string; key: string; foldedKey: string } | null = null;
  for (const candidate of roots) {
    if (typeof candidate !== 'string' || !candidate.trim()) {
      continue;
    }

    const key = normalizeRoot(candidate);
    const foldedKey = foldKey(key);
    // 目录边界：必须是同一个目录，或"根 + 分隔符"打头的后代目录 ——
    // `F:\Music` 不得吞掉 `F:\Music2`。
    if (fileDirFoldedKey !== foldedKey && !fileDirFoldedKey.startsWith(`${foldedKey}/`)) {
      continue;
    }

    // 最长前缀优先：允许嵌套根（`F:\Music` 与 `F:\Music\jp` 同时配置时命中后者），
    // 同一首歌因此永不被两个节点重复计入。
    if (!best || foldedKey.length > best.foldedKey.length) {
      best = { rootPath: candidate, key, foldedKey };
    }
  }

  if (!best) {
    return null;
  }

  // 取原始键（非折叠键）切片：目录名保持盘上的大小写。
  const relativeDir = fileDirFoldedKey === best.foldedKey ? '' : fileDirKey.slice(best.key.length + 1);
  return { rootPath: best.rootPath, relativeDir };
}

/**
 * 规整后相同的根去重（保留**首次拼写**，即配置顺序里最先出现的那份）。
 *
 * `/api/songs` 的 `roots` 与逐条归属必须用同一份去重结果，否则"重复配置的根"
 * 会在左栏长出两个同内容节点、而歌曲只归其中一个。
 */
export function dedupeRoots(roots: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const root of roots) {
    if (typeof root !== 'string' || !root.trim()) {
      continue;
    }
    const key = foldKey(normalizeRoot(root));
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(root);
  }
  return result;
}
