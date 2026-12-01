/**
 * 韩文现行罗马字转写（Revised Romanization of Korean，ADR-0082）。
 *
 * 读时实时计算，不落库；服务滚动歌词、单行分词与段落分词的「罗马音」开关。
 * 覆盖 Unicode 谚文音节拆解、标准连音（받침 + ㅇ）、ㅎ 脱落、鼻音化与流音化。
 */

const HANGUL_BASE = 0xac00;
const HANGUL_END = 0xd7a3;
const HANGUL_SYLLABLE_PATTERN = /[\uAC00-\uD7A3]/u;

// 19 初声
const CHOSEONG = [
  'ㄱ',
  'ㄲ',
  'ㄴ',
  'ㄷ',
  'ㄸ',
  'ㄹ',
  'ㅁ',
  'ㅂ',
  'ㅃ',
  'ㅅ',
  'ㅆ',
  'ㅇ',
  'ㅈ',
  'ㅉ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ'
] as const;

const CHO_ROMAJI: readonly string[] = [
  'g',
  'kk',
  'n',
  'd',
  'tt',
  'r',
  'm',
  'b',
  'pp',
  's',
  'ss',
  '',
  'j',
  'jj',
  'ch',
  'k',
  't',
  'p',
  'h'
];

// 21 中声
const JUNG_ROMAJI: readonly string[] = [
  'a',
  'ae',
  'ya',
  'yae',
  'eo',
  'e',
  'yeo',
  'ye',
  'o',
  'wa',
  'wae',
  'oe',
  'yo',
  'u',
  'wo',
  'we',
  'wi',
  'yu',
  'eu',
  'ui',
  'i'
];

// 28 终声
const JONGSEONG = [
  '',
  'ㄱ',
  'ㄲ',
  'ㄳ',
  'ㄴ',
  'ㄵ',
  'ㄶ',
  'ㄷ',
  'ㄹ',
  'ㄺ',
  'ㄻ',
  'ㄼ',
  'ㄽ',
  'ㄾ',
  'ㄿ',
  'ㅀ',
  'ㅁ',
  'ㅂ',
  'ㅄ',
  'ㅅ',
  'ㅆ',
  'ㅇ',
  'ㅈ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ'
] as const;

const JONG_ROMAJI: readonly string[] = [
  '',
  'k',
  'k',
  'k',
  'n',
  'n',
  'n',
  't',
  'l',
  'k',
  'm',
  'l',
  'l',
  'l',
  'p',
  'l',
  'm',
  'p',
  'p',
  't',
  't',
  'ng',
  't',
  't',
  'k',
  't',
  'p',
  't'
];

/** 复终声在连音（后接 ㅇ）时的拆分：[留作当前终声的罗马字, 移作下字初声的罗马字]。 */
const CLUSTER_LIAISON: Readonly<Record<string, readonly [string, string]>> = {
  ㄳ: ['k', 's'],
  ㄵ: ['n', 'j'],
  ㄶ: ['n', ''],
  ㄺ: ['l', 'g'],
  ㄻ: ['l', 'm'],
  ㄼ: ['l', 'b'],
  ㄽ: ['l', 's'],
  ㄾ: ['l', 't'],
  ㄿ: ['l', 'p'],
  ㅀ: ['l', ''],
  ㅄ: ['p', 's']
};

/** 单终声在连音（后接 ㅇ）时作下字初声的罗马字。 */
const SINGLE_LIAISON_ONSET: Readonly<Record<string, string>> = {
  ㄱ: 'g',
  ㄲ: 'kk',
  ㄴ: 'n',
  ㄷ: 'd',
  ㄹ: 'r',
  ㅁ: 'm',
  ㅂ: 'b',
  ㅅ: 's',
  ㅆ: 'ss',
  ㅈ: 'j',
  ㅊ: 'ch',
  ㅋ: 'k',
  ㅌ: 't',
  ㅍ: 'p',
  ㅎ: ''
};

const K_STOP_JONG = new Set(['ㄱ', 'ㄲ', 'ㅋ', 'ㄳ', 'ㄺ']);
const T_STOP_JONG = new Set(['ㄷ', 'ㅅ', 'ㅆ', 'ㅈ', 'ㅊ', 'ㅌ', 'ㅎ']);
const P_STOP_JONG = new Set(['ㅂ', 'ㅍ', 'ㅄ', 'ㄼ', 'ㄿ']);

interface SyllableParts {
  cho: number;
  jung: number;
  jong: number;
}

function decomposeHangul(char: string): SyllableParts | null {
  const code = char.codePointAt(0);
  if (code === undefined || code < HANGUL_BASE || code > HANGUL_END) {
    return null;
  }
  const offset = code - HANGUL_BASE;
  const cho = Math.floor(offset / 588);
  const jung = Math.floor((offset % 588) / 28);
  const jong = offset % 28;
  return { cho, jung, jong };
}

function romanizeHangulRun(run: string): string {
  const syllables = [...run].map((char) => decomposeHangul(char)!);
  let out = '';
  let nextOnsetOverride: string | null = null;

  for (let i = 0; i < syllables.length; i += 1) {
    const curr = syllables[i];
    const next = syllables[i + 1];

    const onset = nextOnsetOverride ?? CHO_ROMAJI[curr.cho];
    nextOnsetOverride = null;

    const medial = JUNG_ROMAJI[curr.jung];
    let coda = JONG_ROMAJI[curr.jong];

    if (next && curr.jong !== 0) {
      const currJongChar = JONGSEONG[curr.jong];
      const nextChoChar = CHOSEONG[next.cho];

      if (nextChoChar === 'ㅇ') {
        const cluster = CLUSTER_LIAISON[currJongChar];
        if (cluster) {
          coda = cluster[0];
          nextOnsetOverride = cluster[1];
        } else if (currJongChar !== 'ㅇ') {
          coda = '';
          nextOnsetOverride = SINGLE_LIAISON_ONSET[currJongChar] ?? '';
        }
      } else if (nextChoChar === 'ㄴ' || nextChoChar === 'ㅁ') {
        if (K_STOP_JONG.has(currJongChar)) {
          coda = 'ng';
        } else if (T_STOP_JONG.has(currJongChar)) {
          coda = 'n';
        } else if (P_STOP_JONG.has(currJongChar)) {
          coda = 'm';
        } else if (currJongChar === 'ㄹ' && nextChoChar === 'ㄴ') {
          coda = 'l';
          nextOnsetOverride = 'l';
        }
      } else if (currJongChar === 'ㄴ' && nextChoChar === 'ㄹ') {
        coda = 'l';
        nextOnsetOverride = 'l';
      } else if (currJongChar === 'ㄹ' && nextChoChar === 'ㄹ') {
        nextOnsetOverride = 'l';
      } else if (currJongChar === 'ㅇ' && nextChoChar === 'ㄹ') {
        coda = 'ng';
        nextOnsetOverride = 'n';
      } else if (currJongChar === 'ㅎ') {
        const aspirated: Readonly<Record<string, string>> = { ㄱ: 'k', ㄷ: 't', ㅈ: 'ch' };
        if (aspirated[nextChoChar]) {
          coda = '';
          nextOnsetOverride = aspirated[nextChoChar];
        }
      }
    }

    out += `${onset}${medial}${coda}`;
  }

  return out;
}

/**
 * 将韩文文本按现行罗马字转写规则（Revised Romanization）转为拉丁转写；
 * 保留原文中的空白与拉丁词，不含谚文则返回 `undefined`。
 */
export function romanizeKorean(text: string): string | undefined {
  const cleaned = text.trim();
  if (!cleaned || !HANGUL_SYLLABLE_PATTERN.test(cleaned)) {
    return undefined;
  }

  let result = '';
  let hangulBuffer = '';

  const flushHangul = () => {
    if (hangulBuffer.length > 0) {
      result += romanizeHangulRun(hangulBuffer);
      hangulBuffer = '';
    }
  };

  for (const char of cleaned) {
    if (decomposeHangul(char)) {
      hangulBuffer += char;
    } else {
      flushHangul();
      result += char;
    }
  }
  flushHangul();

  const normalized = result.replace(/\s+/g, ' ').trim();
  return normalized.length > 0 ? normalized : undefined;
}

/**
 * 韩语逐词罗马音串：每个可识别词元转为 Revised Romanization（或保留拉丁词形），
 * 跳过纯标点符号，用单个空格连接。
 */
export function buildKoreanPerTokenRomajiText(tokens: readonly { surface: string }[]): string | undefined {
  const pieces: string[] = [];
  for (const token of tokens) {
    const surface = token.surface.trim();
    if (!surface) {
      continue;
    }
    const converted = romanizeKorean(surface);
    const piece = converted ?? (/[A-Za-z0-9]/.test(surface) ? surface : '');
    if (piece && /[A-Za-z0-9]/.test(piece)) {
      pieces.push(piece);
    }
  }
  return pieces.length > 0 ? pieces.join(' ') : undefined;
}
