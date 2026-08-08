/**
 * 汉字变体扩展（ADR-0009）：新字体↔旧字体↔简体↔繁体的对称闭包，
 * 使 铁/鐵/鉄 之类的跨输入法查询互搜成为可能。只用于查询候选构造，
 * 绝不作用于索引侧。
 *
 * 数据为静态资产，存于仓库根 <root>/assets/kanji-variants/（git 受管），
 * 由 scripts/build-kanji-map.mjs 生成：
 *   - kanji-variants-trad-simp.json：繁→简 chars + words(≤2字)，源自 CC-CEDICT 源文本（CC BY-SA）
 *   - kanji-variants-kyushin.json：新字体↔旧字体，源自文化庁《常用漢字表》
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { containsHan } from "./language.js";
import { resolveAssetsDir } from "./dict-paths.js";

interface TradSimpTable {
  chars: Record<string, string>;
  words: Record<string, string>;
}

interface KyushinTable {
  newToOld: Record<string, string>;
  oldToNew: Record<string, string>;
}

interface VariantTables {
  tradToSimpChar: Map<string, string>;
  simpToTradChar: Map<string, string>;
  tradToSimpWord: Map<string, string>;
  simpToTradWord: Map<string, string>;
  newToOld: Map<string, string>;
  oldToNew: Map<string, string>;
}

let cachedTables: VariantTables | null | undefined;

function loadJsonIfExists(fileName: string): Record<string, unknown> | null {
  try {
    const filePath = path.join(resolveAssetsDir(), "kanji-variants", fileName);
    if (!existsSync(filePath)) {
      return null;
    }
    return JSON.parse(readFileSync(filePath, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function toMap(record: Record<string, string> | undefined): Map<string, string> {
  return new Map(Object.entries(record ?? {}));
}

function invert(map: Map<string, string>): Map<string, string> {
  const inverted = new Map<string, string>();
  for (const [key, value] of map) {
    if (!inverted.has(value)) {
      inverted.set(value, key);
    }
  }
  return inverted;
}

/** 懒加载变体表；数据文件缺失时返回 null（调用方优雅降级为空扩展）。 */
function getTables(): VariantTables | null {
  if (cachedTables !== undefined) {
    return cachedTables;
  }

  const tradSimp = loadJsonIfExists("kanji-variants-trad-simp.json") as TradSimpTable | null;
  const kyushin = loadJsonIfExists("kanji-variants-kyushin.json") as KyushinTable | null;
  if (!tradSimp && !kyushin) {
    cachedTables = null;
    return null;
  }

  const tradToSimpChar = toMap(tradSimp?.chars);
  const tradToSimpWord = toMap(tradSimp?.words);
  cachedTables = {
    tradToSimpChar,
    simpToTradChar: invert(tradToSimpChar),
    tradToSimpWord,
    simpToTradWord: invert(tradToSimpWord),
    newToOld: toMap(kyushin?.newToOld),
    oldToNew: toMap(kyushin?.oldToNew)
  };
  return cachedTables;
}

/** 词级整词查表；未命中则退到字级逐字替换。 */
function applyTransform(
  text: string,
  wordMap: Map<string, string>,
  charMap: Map<string, string>
): string | null {
  const whole = wordMap.get(text);
  if (whole) {
    return whole;
  }

  let changed = false;
  const mapped = [...text]
    .map((char) => {
      const replacement = charMap.get(char);
      if (replacement) {
        changed = true;
        return replacement;
      }
      return char;
    })
    .join("");

  return changed ? mapped : null;
}

/**
 * 生成 term 的汉字变体候选（不含原词自身）。
 *
 * 对称闭包深度 2：铁 --繁→ 鐵 --新→ 鉄 这类跨两张表的链式映射需要两步。
 * 分支上限 = 4 个变换方向，深度 2 最多 1+4+16 个串，去重后按 limit 截断。
 * 非汉字输入（纯假名/谚文/拉丁）直接返回空数组。
 */
export function expandKanjiVariants(term: string, limit = 12): string[] {
  const cleaned = term.trim();
  if (!cleaned || !containsHan(cleaned)) {
    return [];
  }

  const tables = getTables();
  if (!tables) {
    return [];
  }

  const transforms: Array<{ wordMap: Map<string, string>; charMap: Map<string, string> }> = [
    { wordMap: tables.tradToSimpWord, charMap: tables.tradToSimpChar },
    { wordMap: tables.simpToTradWord, charMap: tables.simpToTradChar },
    { wordMap: new Map(), charMap: tables.newToOld },
    { wordMap: new Map(), charMap: tables.oldToNew }
  ];

  const variants: string[] = [];
  const seen = new Set<string>([cleaned]);
  let frontier = [cleaned];

  for (let depth = 0; depth < 2 && variants.length < limit; depth += 1) {
    const next: string[] = [];
    for (const current of frontier) {
      for (const transform of transforms) {
        const candidate = applyTransform(current, transform.wordMap, transform.charMap);
        if (!candidate || seen.has(candidate)) {
          continue;
        }
        seen.add(candidate);
        variants.push(candidate);
        next.push(candidate);
        if (variants.length >= limit) {
          break;
        }
      }
      if (variants.length >= limit) {
        break;
      }
    }
    frontier = next;
    if (frontier.length === 0) {
      break;
    }
  }

  return variants;
}
