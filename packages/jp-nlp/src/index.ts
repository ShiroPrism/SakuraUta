import { spawnSync } from "node:child_process";
import path from "node:path";
import { access } from "node:fs/promises";
import kuromoji from "kuromoji";

export interface Token {
  surface: string;
  base: string;
  pos: string;
  reading?: string;
}

export interface JpNlpAnalyzer {
  analyze(text: string): Promise<Token[]>;
  analyzeBatch?(texts: string[]): Promise<Token[][]>;
}

const GODAN_TE_RULES: Array<{ ending: string; te: string; ta: string; de?: string; da?: string }> = [
  { ending: "う", te: "って", ta: "った" },
  { ending: "つ", te: "って", ta: "った" },
  { ending: "る", te: "って", ta: "った" },
  { ending: "む", te: "んで", ta: "んだ", de: "んで", da: "んだ" },
  { ending: "ぶ", te: "んで", ta: "んだ", de: "んで", da: "んだ" },
  { ending: "ぬ", te: "んで", ta: "んだ", de: "んで", da: "んだ" },
  { ending: "く", te: "いて", ta: "いた" },
  { ending: "ぐ", te: "いで", ta: "いだ", de: "いで", da: "いだ" },
  { ending: "す", te: "して", ta: "した" }
];

const GODAN_ENDING_TRANSFORMS: Record<
  string,
  {
    a: string;
    i: string;
    e: string;
    o: string;
  }
> = {
  う: { a: "わ", i: "い", e: "え", o: "お" },
  く: { a: "か", i: "き", e: "け", o: "こ" },
  ぐ: { a: "が", i: "ぎ", e: "げ", o: "ご" },
  す: { a: "さ", i: "し", e: "せ", o: "そ" },
  つ: { a: "た", i: "ち", e: "て", o: "と" },
  ぬ: { a: "な", i: "に", e: "ね", o: "の" },
  ぶ: { a: "ば", i: "び", e: "べ", o: "ぼ" },
  む: { a: "ま", i: "み", e: "め", o: "も" },
  る: { a: "ら", i: "り", e: "れ", o: "ろ" }
};

function splitLastChar(word: string): { stem: string; last: string } | null {
  const chars = [...word];
  if (chars.length === 0) {
    return null;
  }

  const last = chars.pop();
  if (!last) {
    return null;
  }

  return {
    stem: chars.join(""),
    last
  };
}

function isLikelyJapaneseWord(word: string): boolean {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word);
}

const ICHIDAN_PRE_RU_CHARS = new Set([
  "い",
  "き",
  "ぎ",
  "し",
  "じ",
  "ち",
  "ぢ",
  "に",
  "ひ",
  "び",
  "ぴ",
  "み",
  "り",
  "え",
  "け",
  "げ",
  "せ",
  "ぜ",
  "て",
  "で",
  "ね",
  "へ",
  "べ",
  "ぺ",
  "め",
  "れ"
]);

function isLikelyIchidan(word: string): boolean {
  if (!word.endsWith("る")) {
    return false;
  }

  const chars = [...word];
  if (chars.length < 2) {
    return false;
  }

  const pre = chars[chars.length - 2];
  return ICHIDAN_PRE_RU_CHARS.has(pre);
}

export function expandJapaneseVerbForms(term: string): string[] {
  const normalized = term.trim();
  if (!normalized || !isLikelyJapaneseWord(normalized)) {
    return [];
  }

  const variants = new Set<string>([normalized]);
  const endsWith = (suffix: string): boolean => normalized.endsWith(suffix);

  const addIchidanForms = (dictionary: string): void => {
    if (!dictionary.endsWith("る") || dictionary.length < 2) {
      return;
    }
    const stem = dictionary.slice(0, -1);
    variants.add(dictionary);
    variants.add(`${stem}て`);
    variants.add(`${stem}た`);
    variants.add(`${stem}ない`);
    variants.add(`${stem}ます`);
    variants.add(`${stem}れば`);
    variants.add(`${stem}よう`);
    variants.add(`${stem}ろ`);
    variants.add(`${stem}られる`);
    variants.add(`${stem}させる`);
    variants.add(`${stem}させられる`);
    variants.add(`${stem}よう`);
  };

  const addGodanForwardForms = (dictionary: string): void => {
    const split = splitLastChar(dictionary);
    if (!split) {
      return;
    }

    for (const rule of GODAN_TE_RULES) {
      if (split.last !== rule.ending) {
        continue;
      }
      variants.add(`${split.stem}${rule.te}`);
      variants.add(`${split.stem}${rule.ta}`);
      if (rule.de) {
        variants.add(`${split.stem}${rule.de}`);
      }
      if (rule.da) {
        variants.add(`${split.stem}${rule.da}`);
      }
      if (rule.ending === "す") {
        variants.add(`${split.stem}します`);
        variants.add(`${split.stem}しない`);
        variants.add(`${split.stem}しろ`);
      }
    }

    const transform = GODAN_ENDING_TRANSFORMS[split.last];
    if (!transform) {
      return;
    }

    variants.add(`${split.stem}${transform.i}ます`);
    variants.add(`${split.stem}${transform.a}ない`);
    variants.add(`${split.stem}${transform.e}ば`);
    variants.add(`${split.stem}${transform.o}う`);
    variants.add(`${split.stem}${transform.e}`);
    variants.add(`${split.stem}${transform.e}る`);
    variants.add(`${split.stem}${transform.a}れる`);
    variants.add(`${split.stem}${transform.a}せる`);
    variants.add(`${split.stem}${transform.a}せられる`);
  };

  const addGodanReverseForms = (word: string): void => {
    for (const [ending, transform] of Object.entries(GODAN_ENDING_TRANSFORMS)) {
      const appendDictionary = (suffix: string): void => {
        if (!word.endsWith(suffix)) {
          return;
        }

        const stem = word.slice(0, -suffix.length);
        variants.add(`${stem}${ending}`);
      };

      appendDictionary(`${transform.i}ます`);
      appendDictionary(`${transform.a}ない`);
      appendDictionary(`${transform.e}ば`);
      appendDictionary(`${transform.o}う`);
      appendDictionary(`${transform.e}る`);
      appendDictionary(`${transform.a}れる`);
      appendDictionary(`${transform.a}せる`);
      appendDictionary(`${transform.a}せられる`);
    }
  };

  const addSuruVariants = (): void => {
    variants.add("する");
    variants.add("して");
    variants.add("した");
    variants.add("しない");
    variants.add("します");
    variants.add("しよう");
    variants.add("すれば");
    variants.add("しろ");
    variants.add("される");
    variants.add("させる");
    variants.add("させられる");
    variants.add("できる");
  };

  const addKuruVariants = (): void => {
    variants.add("来る");
    variants.add("くる");
    variants.add("来て");
    variants.add("きて");
    variants.add("来た");
    variants.add("きた");
    variants.add("来ない");
    variants.add("こない");
    variants.add("来ます");
    variants.add("きます");
    variants.add("来られる");
    variants.add("こられる");
    variants.add("来させる");
    variants.add("こさせる");
    variants.add("来させられる");
    variants.add("こさせられる");
    variants.add("来よう");
    variants.add("こよう");
    variants.add("来れば");
    variants.add("くれば");
    variants.add("来い");
    variants.add("こい");
  };

  const split = splitLastChar(normalized);
  if (split && Object.hasOwn(GODAN_ENDING_TRANSFORMS, split.last)) {
    if (split.last !== "る" || !isLikelyIchidan(normalized)) {
      addGodanForwardForms(normalized);
    }
  }

  if (endsWith("る")) {
    addGodanReverseForms(normalized);
    addIchidanForms(normalized);
  }

  if (endsWith("て")) {
    const stem = normalized.slice(0, -1);
    addIchidanForms(`${stem}る`);

    if (normalized.endsWith("って")) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}う`);
      variants.add(`${root}つ`);
      variants.add(`${root}る`);
    } else if (normalized.endsWith("んで")) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}む`);
      variants.add(`${root}ぶ`);
      variants.add(`${root}ぬ`);
    } else if (normalized.endsWith("いて")) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}く`);
    } else if (normalized.endsWith("いで")) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}ぐ`);
    } else if (normalized.endsWith("して")) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}す`);
      variants.add(`${root}する`);
    }
  }

  if (endsWith("た")) {
    const stem = normalized.slice(0, -1);
    addIchidanForms(`${stem}る`);

    if (normalized.endsWith("った")) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}う`);
      variants.add(`${root}つ`);
      variants.add(`${root}る`);
    } else if (normalized.endsWith("んだ")) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}む`);
      variants.add(`${root}ぶ`);
      variants.add(`${root}ぬ`);
    } else if (normalized.endsWith("いた")) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}く`);
    } else if (normalized.endsWith("いだ")) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}ぐ`);
    } else if (normalized.endsWith("した")) {
      const root = normalized.slice(0, -2);
      variants.add(`${root}す`);
      variants.add(`${root}する`);
    }
  }

  if (endsWith("ます")) {
    const stem = normalized.slice(0, -2);
    addIchidanForms(`${stem}る`);
    variants.add(`${stem}す`);
  }

  if (endsWith("ない")) {
    const stem = normalized.slice(0, -2);
    addIchidanForms(`${stem}る`);
    addGodanReverseForms(normalized);
  }

  if (endsWith("られる")) {
    const stem = normalized.slice(0, -3);
    addIchidanForms(`${stem}る`);
  }

  if (endsWith("させる")) {
    const stem = normalized.slice(0, -3);
    addIchidanForms(`${stem}る`);
  }

  if (endsWith("させられる")) {
    const stem = normalized.slice(0, -5);
    addIchidanForms(`${stem}る`);
  }

  if (endsWith("ます")) {
    addGodanReverseForms(normalized);
  }

  if (endsWith("れば") || endsWith("よう") || endsWith("れる") || endsWith("せる") || endsWith("せられる")) {
    addGodanReverseForms(normalized);
  }

  if (
    ["する", "して", "した", "しない", "します", "される", "させる", "させられる", "できる"].includes(normalized)
  ) {
    addSuruVariants();
  }

  if (
    [
      "来る",
      "くる",
      "来て",
      "きて",
      "来た",
      "きた",
      "来ない",
      "こない",
      "来られる",
      "こられる",
      "来させる",
      "こさせる",
      "来させられる",
      "こさせられる"
    ].includes(normalized)
  ) {
    addKuruVariants();
  }

  return [...variants].filter((value) => value.length > 0);
}

function tokenizeFallback(text: string): Token[] {
  const cleaned = text.trim();
  if (!cleaned) {
    return [];
  }

  const chunks =
    cleaned.match(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+|[A-Za-z0-9]+(?:['’._-][A-Za-z0-9]+)*)/gu) ?? [];

  if (chunks.length === 0) {
    return [];
  }

  const terms = new Set<string>();
  for (const chunk of chunks) {
    terms.add(chunk);

    if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(chunk)) {
      const chars = [...chunk];

      for (const char of chars) {
        if (/^[\p{Script=Han}]$/u.test(char)) {
          terms.add(char);
        }
      }

      const maxLen = Math.min(6, chars.length);
      for (let len = 2; len <= maxLen; len += 1) {
        for (let start = 0; start + len <= chars.length; start += 1) {
          terms.add(chars.slice(start, start + len).join(""));
        }
      }

      if (chunk.endsWith("う") && chars.length >= 2) {
        terms.add(chars.slice(0, -1).join(""));
      }
    }
  }

  return [...terms].map((surface) => ({
    surface,
    base: surface,
    pos: "unknown"
  }));
}

export class SimpleJpNlpAnalyzer implements JpNlpAnalyzer {
  async analyze(text: string): Promise<Token[]> {
    return tokenizeFallback(text);
  }

  async analyzeBatch(texts: string[]): Promise<Token[][]> {
    return texts.map((text) => tokenizeFallback(text));
  }
}

function parseMecabOutput(stdout: string): Token[] {
  const tokens: Token[] = [];

  for (const line of stdout.split(/\r?\n/)) {
    if (!line || line === "EOS") {
      continue;
    }

    const [surface, featureText = ""] = line.split("\t");
    if (!surface) {
      continue;
    }

    const features = featureText.split(",");
    const pos = features[0] || "unknown";
    const base = features[6] && features[6] !== "*" ? features[6] : surface;
    const reading = features[7] && features[7] !== "*" ? features[7] : undefined;

    tokens.push({
      surface,
      base,
      pos,
      reading
    });
  }

  return tokens;
}

function parseMecabBatchOutput(stdout: string, expectedCount: number): Token[][] {
  const groups: Token[][] = [];
  let current: Token[] = [];

  for (const line of stdout.split(/\r?\n/)) {
    if (!line) {
      continue;
    }

    if (line === "EOS") {
      groups.push(current);
      current = [];
      continue;
    }

    const [surface, featureText = ""] = line.split("\t");
    if (!surface) {
      continue;
    }

    const features = featureText.split(",");
    const pos = features[0] || "unknown";
    const base = features[6] && features[6] !== "*" ? features[6] : surface;
    const reading = features[7] && features[7] !== "*" ? features[7] : undefined;

    current.push({
      surface,
      base,
      pos,
      reading
    });
  }

  if (current.length > 0) {
    groups.push(current);
  }

  if (groups.length < expectedCount) {
    while (groups.length < expectedCount) {
      groups.push([]);
    }
  } else if (groups.length > expectedCount) {
    groups.length = expectedCount;
  }

  return groups;
}

function runMecab(text: string): string | null {
  const result = spawnSync("mecab", [], {
    input: text,
    encoding: "utf8"
  });

  if (result.error || result.status !== 0) {
    return null;
  }

  return result.stdout ?? "";
}

export class MecabJpNlpAnalyzer implements JpNlpAnalyzer {
  async analyze(text: string): Promise<Token[]> {
    const output = runMecab(text);
    if (output === null) {
      return tokenizeFallback(text);
    }

    const tokens = parseMecabOutput(output);
    return tokens.length > 0 ? tokens : tokenizeFallback(text);
  }

  async analyzeBatch(texts: string[]): Promise<Token[][]> {
    if (texts.length === 0) {
      return [];
    }

    const output = runMecab(texts.join("\n"));
    if (output === null) {
      return texts.map((text) => tokenizeFallback(text));
    }

    const batches = parseMecabBatchOutput(output, texts.length);
    return batches.map((tokens, index) => (tokens.length > 0 ? tokens : tokenizeFallback(texts[index])));
  }
}

function mapKuromojiToken(token: kuromoji.IpadicFeatures): Token {
  const surface = token.surface_form || "";
  const base = token.basic_form && token.basic_form !== "*" ? token.basic_form : surface;
  const pos = [token.pos, token.pos_detail_1].filter((part) => Boolean(part && part !== "*")).join("-") || "unknown";
  const reading = token.reading && token.reading !== "*" ? token.reading : undefined;

  return {
    surface,
    base,
    pos,
    reading
  };
}

async function findWorkspaceRoot(startDir: string): Promise<string> {
  let current = startDir;
  while (true) {
    try {
      await access(path.join(current, "pnpm-workspace.yaml"));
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

async function resolveKuromojiDictPath(explicitPath?: string): Promise<string | null> {
  const workspaceRoot = await findWorkspaceRoot(process.cwd());
  const candidates = [
    explicitPath,
    process.env.KUROMOJI_DICT_PATH,
    path.join(workspaceRoot, "apps", "desktop", "node_modules", "kuromoji", "dict"),
    path.join(workspaceRoot, "node_modules", "kuromoji", "dict"),
    path.join(process.cwd(), "node_modules", "kuromoji", "dict"),
    path.join(process.cwd(), "apps", "desktop", "node_modules", "kuromoji", "dict")
  ].filter((candidate): candidate is string => Boolean(candidate && candidate.trim()));

  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }

  return null;
}

export interface KuromojiJpNlpAnalyzerOptions {
  dictPath?: string;
}

export class KuromojiJpNlpAnalyzer implements JpNlpAnalyzer {
  private tokenizerPromise: Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null> | null = null;
  private readonly dictPath?: string;

  constructor(options?: KuromojiJpNlpAnalyzerOptions) {
    this.dictPath = options?.dictPath;
  }

  private async getTokenizer(): Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null> {
    if (!this.tokenizerPromise) {
      this.tokenizerPromise = (async () => {
        const dictPath = await resolveKuromojiDictPath(this.dictPath);
        if (!dictPath) {
          return null;
        }

        return await new Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null>((resolve) => {
          kuromoji.builder({ dicPath: dictPath }).build((error: Error | null, tokenizer?: kuromoji.Tokenizer<kuromoji.IpadicFeatures>) => {
            if (error || !tokenizer) {
              resolve(null);
              return;
            }
            resolve(tokenizer);
          });
        });
      })();
    }

    return this.tokenizerPromise;
  }

  async analyze(text: string): Promise<Token[]> {
    const cleaned = text.trim();
    if (!cleaned) {
      return [];
    }

    const tokenizer = await this.getTokenizer();
    if (!tokenizer) {
      return tokenizeFallback(text);
    }

    try {
      const tokens = tokenizer
        .tokenize(text)
        .map((token: kuromoji.IpadicFeatures) => mapKuromojiToken(token))
        .filter((token: Token) => token.surface.trim().length > 0);
      return tokens.length > 0 ? tokens : tokenizeFallback(text);
    } catch {
      return tokenizeFallback(text);
    }
  }

  async analyzeBatch(texts: string[]): Promise<Token[][]> {
    if (texts.length === 0) {
      return [];
    }

    const tokenizer = await this.getTokenizer();
    if (!tokenizer) {
      return texts.map((text) => tokenizeFallback(text));
    }

    return texts.map((text) => {
      const cleaned = text.trim();
      if (!cleaned) {
        return [];
      }

      try {
        const tokens = tokenizer
          .tokenize(text)
          .map((token: kuromoji.IpadicFeatures) => mapKuromojiToken(token))
          .filter((token: Token) => token.surface.trim().length > 0);
        return tokens.length > 0 ? tokens : tokenizeFallback(text);
      } catch {
        return tokenizeFallback(text);
      }
    });
  }
}

export class StubJpNlpAnalyzer extends SimpleJpNlpAnalyzer {}
