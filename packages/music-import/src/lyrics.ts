/**
 * 平台歌词 + tlyric 译文行合并（design.md §5）。
 *
 * 规则：分别解析主 LRC 与译文 LRC 的 `[mm:ss.xx]` 时间戳，把译文行**追加**到主 LRC 中
 * 同时间戳行的后面（同一时间戳两行 → 展示层已按「含假名者为正文行，另一行为译文」处理，
 * `fileResolver.buildLyricsEntries` 零改动）。时间戳无对应主行的译文行丢弃；
 * 纯字符串级操作，不做额外解析。
 */

const TIMESTAMPED_LINE = /^\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\](.*)$/;

function splitLines(text: string): string[] {
  return text.split(/\r\n|\n|\r/);
}

function timestampKey(minutes: string, seconds: string, fraction?: string): number {
  const milli = Number((fraction ?? '0').padEnd(3, '0').slice(0, 3));
  return Number(minutes) * 60_000 + Number(seconds) * 1_000 + milli;
}

function collectTranslation(translationLrc: string): Map<number, string[]> {
  const map = new Map<number, string[]>();
  for (const line of splitLines(translationLrc)) {
    const match = TIMESTAMPED_LINE.exec(line);
    if (!match) continue;
    const text = match[4].trim();
    if (!text) continue; // 空译文行丢弃
    const key = timestampKey(match[1], match[2], match[3]);
    const bucket = map.get(key);
    if (bucket) {
      bucket.push(text);
    } else {
      map.set(key, [text]);
    }
  }
  return map;
}

/** 把译文行按同时间戳合并进主 LRC；无译文时原样返回。 */
export function mergeTranslation(mainLrc: string, translationLrc: string): string {
  if (!translationLrc || !translationLrc.trim()) {
    return mainLrc;
  }

  const translations = collectTranslation(translationLrc);
  if (translations.size === 0) {
    return mainLrc;
  }

  const output: string[] = [];
  const appended = new Set<number>();

  for (const line of splitLines(mainLrc)) {
    output.push(line);

    const match = TIMESTAMPED_LINE.exec(line);
    if (!match) continue;

    const key = timestampKey(match[1], match[2], match[3]);
    if (appended.has(key)) continue; // 主 LRC 同时间戳重复行只追加一次译文

    const texts = translations.get(key);
    if (!texts) continue;

    appended.add(key);
    const prefix = line.slice(0, line.indexOf(']') + 1);
    for (const text of texts) {
      output.push(`${prefix}${text}`);
    }
  }

  // 未匹配到主行的时间戳译文自然被丢弃
  return output.join('\n');
}
