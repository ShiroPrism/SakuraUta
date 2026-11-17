/**
 * ASS 样式角色推断（ADR-0066，扩展 ADR-0029 §3）。
 *
 * 顺序固定：显式排除 → 显式语言词元 → 同族样式 → 样式级脚本统计 → 事件级/时间戳兜底。
 * 不能用全文件「单行含假名」判语言：真实 OPJP 有纯汉字行（`蟻!? 梨!?`），
 * 而 OPCN 也有汉字。脚本统计只作没有显式样式语义时的兜底。
 */

import type { SubtitleLanguageHint, SubtitleLineRole, SubtitleRoleSource } from './types.js';
import { inspectScript } from './script.js';
import { cleanSubtitleText, splitAssTextSegments } from './text.js';

export interface StyleRoleDecision {
  role: SubtitleLineRole;
  language: SubtitleLanguageHint;
  roleSource: SubtitleRoleSource;
  ambiguous: boolean;
  excludedReason?: 'style';
}

export interface AssStyleProfile {
  name: string;
  familyKey: string;
  explicitLanguage: SubtitleLanguageHint | null;
  eventCount: number;
  kanaEventCount: number;
  hanOnlyEventCount: number;
  latinEventCount: number;
  sameEventBilingualCount: number;
  mixedScript: boolean;
  hasFamilyJapanese: boolean;
  hasFamilyChinese: boolean;
  resolvedLanguage: SubtitleLanguageHint;
  resolvedRole: SubtitleLineRole | null;
  resolvedRoleSource: SubtitleRoleSource | null;
  resolvedAmbiguous: boolean;
}

export interface AssStyleContext {
  profiles: Map<string, AssStyleProfile>;
  /** 是否存在日文**对白**样式（日文 OP/ED 歌词不算）。 */
  hasJapaneseDialogueStyle: boolean;
  hasChineseStyle: boolean;
}

const ZH_EXACT_TOKENS = new Set([
  'cn',
  'chs',
  'cht',
  'ch',
  'sc',
  'tc',
  'zh',
  'zw',
  'tw',
  'hk',
  'gb',
  'big5',
  'chi',
  'zho',
  'simp',
  'trad'
]);
const JA_EXACT_TOKENS = new Set(['jp', 'jpn', 'jap', 'ja', 'japanese']);
const EN_EXACT_TOKENS = new Set(['en', 'eng', 'english']);

const ZH_SUFFIXES = ['chs', 'cht', 'cn', 'sc', 'tc', 'zh', 'zw', 'tw', 'hk', 'gb', 'big5'];
const JA_SUFFIXES = ['jpn', 'jap', 'jp', 'ja'];
const KNOWN_CONCAT_PREFIXES = [
  'op',
  'ed',
  'in',
  'dial',
  'text',
  'cmt',
  'song',
  'title',
  'the',
  'default',
  'defau',
  'happy',
  'sunny',
  'peace',
  'march',
  'beaut',
  'candy',
  'ras',
  'pastelpalettes',
  'afterglow',
  'roselia',
  'poppinparty',
  'hellohappyworld',
  'bangdreamreturns'
];

/**
 * 非台词样式黑名单（按样式名分词、大小写不敏感）。
 * `cmt` / `comment` 是注释；其余沿用 ADR-0029。
 */
const EXCLUDED_STYLE_TOKENS = new Set([
  'sign',
  'ruby',
  'rubi',
  'note',
  'cmt',
  'comment',
  'title',
  'optitle',
  'notes',
  'screen',
  'typeset',
  'typesetting',
  'staff',
  'credit',
  'credits',
  'logo'
]);

/** 样式名 → 小写字母数字词元（CJK 与标点一律视作分隔符）。 */
function styleTokens(styleName: string): string[] {
  return styleName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function stripTrailingDigits(token: string): string {
  return token.replace(/\d+$/, '');
}

function matchesKnownConcat(token: string, suffixes: readonly string[]): string | null {
  for (const prefix of KNOWN_CONCAT_PREFIXES) {
    for (const suffix of suffixes) {
      if (token.startsWith(prefix) && token.slice(prefix.length) === suffix) {
        return prefix;
      }
    }
  }
  return null;
}

/**
 * `OPCN` / `DefauJP` / `ToghtJP` 这类没有分隔符的拼接样式。
 * `ch` 只允许出现在显式词元或已知前缀里，避免 `Chocola` 被误判。
 */
function detectConcatenatedLanguage(token: string): SubtitleLanguageHint | null {
  const base = stripTrailingDigits(token);
  if (matchesKnownConcat(base, ZH_SUFFIXES)) {
    return 'zh';
  }
  if (matchesKnownConcat(base, JA_SUFFIXES)) {
    return 'ja';
  }
  if (matchesKnownConcat(base, ['en', 'eng'])) {
    return 'en';
  }

  // 无分隔符后缀：jp/jpn/jap/ja 足够安全；中文只接 cn/chs/...，
  // 不接单独的 ch（避免 Sandwich / Peach / March）。
  if (base.length > 4 && JA_SUFFIXES.some((suffix) => base.endsWith(suffix))) {
    return 'ja';
  }
  if (
    base.length > 5 &&
    ['chs', 'cht', 'cn', 'sc', 'tc', 'zh', 'zw', 'tw', 'hk', 'gb', 'big5'].some((suffix) => base.endsWith(suffix))
  ) {
    return 'zh';
  }
  return null;
}

export function detectStyleLanguage(styleName: string): SubtitleLanguageHint | null {
  if (/(?:日本語|日语|日文)/.test(styleName) || /(?:^|[^A-Za-z])日(?:$|[^A-Za-z])/.test(styleName)) {
    return 'ja';
  }
  if (/(?:简|簡|繁|中文|中字|中|汉|漢)/.test(styleName)) {
    return 'zh';
  }

  for (const token of styleTokens(styleName)) {
    const base = stripTrailingDigits(token);
    if (ZH_EXACT_TOKENS.has(base)) {
      return 'zh';
    }
    if (JA_EXACT_TOKENS.has(base)) {
      return 'ja';
    }
    if (EN_EXACT_TOKENS.has(base)) {
      return 'en';
    }
    const concatenated = detectConcatenatedLanguage(base);
    if (concatenated) {
      return concatenated;
    }
  }
  return null;
}

/** 同族基名：去掉语言词元、尾随数字与分隔符。 */
export function styleFamilyKey(styleName: string): string {
  const parts: string[] = [];
  for (const token of styleTokens(styleName)) {
    const base = stripTrailingDigits(token);
    if (ZH_EXACT_TOKENS.has(base) || JA_EXACT_TOKENS.has(base) || EN_EXACT_TOKENS.has(base)) {
      continue;
    }
    const language = detectConcatenatedLanguage(base);
    if (language) {
      const knownPrefix = matchesKnownConcat(base, [...ZH_SUFFIXES, ...JA_SUFFIXES, 'en', 'eng']);
      if (knownPrefix) {
        parts.push(knownPrefix);
        continue;
      }
      const suffix = [...ZH_SUFFIXES, ...JA_SUFFIXES].find((candidate) => base.endsWith(candidate));
      if (suffix) {
        parts.push(base.slice(0, -suffix.length));
        continue;
      }
    }
    if (base) {
      parts.push(base);
    }
  }
  return parts.join('');
}

export function isExcludedAssStyle(styleName: string): boolean {
  return styleTokens(styleName).some((token) => EXCLUDED_STYLE_TOKENS.has(token));
}

/**
 * 歌词/片头片尾/插入歌样式。它们可以带日文，但不代表「有日文对白」。
 * 这决定中文样式是正文还是译文：只有日文**对白**存在时才默认当译文。
 */
export function isLyricsStyleName(styleName: string, hasNonBareLanguageStyle = false): boolean {
  const lyricsTokens = new Set(['op', 'ed', 'in', 'song', 'music', 'lyric', 'songtitle', 'ylmusic', 'up']);
  const tokens = styleTokens(styleName);
  // 独立词元：`OP` / `ED` / `Songtitle` / `JP - up`。
  if (tokens.some((token) => lyricsTokens.has(stripTrailingDigits(token)))) {
    return true;
  }
  // 拼接语言后缀：`OPJP` / `EDCN` / `IN_JP`。
  const hasConcatenatedLyrics = tokens.some((token) => {
    const base = stripTrailingDigits(token);
    const withoutLanguage = base.replace(/(?:jpn|jap|jp|ja|chs|cht|cn|sc|tc|zh|zw|tw|hk|gb|big5|en|eng)$/, '');
    return withoutLanguage !== base && lyricsTokens.has(withoutLanguage);
  });
  if (hasConcatenatedLyrics) {
    return true;
  }
  // 裸语言样式（`JP` / `CN` / `zw`）**无法自证**是歌词还是对白：
  // - 文件另有非裸语言样式（`the cn` / `Dial-JP` / `Text - JP`）时，裸样式是 OP/ED 歌词
  //   （LoveLive：`JP`/`CN` 是歌词，`the cn`/`the en` 才是对白）；
  // - 文件全是裸样式时，它们就是对白（Nagi no Asukara：`jp` / `zw`）。
  // 没有这个上下文时保守按对白处理，让同时间戳的中文降为译文。
  // 不做 `startsWith('in')` 这类前缀判断，`Instagram` 不会被误判成歌词。
  return styleFamilyKey(styleName) === '' ? hasNonBareLanguageStyle : false;
}

export function createStyleProfile(styleName: string): AssStyleProfile {
  return {
    name: styleName,
    familyKey: styleFamilyKey(styleName),
    explicitLanguage: detectStyleLanguage(styleName),
    eventCount: 0,
    kanaEventCount: 0,
    hanOnlyEventCount: 0,
    latinEventCount: 0,
    sameEventBilingualCount: 0,
    mixedScript: false,
    hasFamilyJapanese: false,
    hasFamilyChinese: false,
    resolvedLanguage: 'unknown',
    resolvedRole: null,
    resolvedRoleSource: null,
    resolvedAmbiguous: false
  };
}

export function accumulateStyleProfile(profile: AssStyleProfile, rawText: string): void {
  const script = inspectScript(cleanSubtitleText(rawText));
  const segments = splitAssTextSegments(rawText);
  const segmentScripts = segments
    .map((segment) => inspectScript(segment.text))
    .filter((item) => item.hasKana || item.hasHan);
  profile.eventCount += 1;
  if (script.hasKana) {
    profile.kanaEventCount += 1;
  } else if (script.hanOnly) {
    profile.hanOnlyEventCount += 1;
  }
  if (script.hasLatin) {
    profile.latinEventCount += 1;
  }
  if (segmentScripts.some((item) => item.hasKana) && segmentScripts.some((item) => item.hanOnly)) {
    profile.sameEventBilingualCount += 1;
  }
  profile.mixedScript =
    (profile.kanaEventCount > 0 && profile.hanOnlyEventCount > 0) || profile.sameEventBilingualCount > 0;
}

function scriptLanguage(profile: AssStyleProfile): SubtitleLanguageHint {
  if (profile.explicitLanguage) {
    return profile.explicitLanguage;
  }
  if (profile.eventCount >= 3 && profile.kanaEventCount / profile.eventCount >= 0.15) {
    return 'ja';
  }
  if (profile.eventCount >= 3 && profile.kanaEventCount === 0 && profile.hanOnlyEventCount > 0) {
    return 'zh';
  }
  if (profile.eventCount >= 3 && profile.latinEventCount / profile.eventCount >= 0.6) {
    return 'en';
  }
  return 'unknown';
}

function setProfileRole(
  profile: AssStyleProfile,
  role: SubtitleLineRole,
  source: SubtitleRoleSource,
  ambiguous: boolean
): void {
  profile.resolvedRole = role;
  profile.resolvedRoleSource = source;
  profile.resolvedAmbiguous = ambiguous;
}

export function finalizeStyleContext(profiles: Map<string, AssStyleProfile>): AssStyleContext {
  const families = new Map<string, AssStyleProfile[]>();
  for (const profile of profiles.values()) {
    const family = families.get(profile.familyKey) ?? [];
    family.push(profile);
    families.set(profile.familyKey, family);
  }

  for (const family of families.values()) {
    const active = family.filter((profile) => profile.eventCount > 0);
    const hasJapanese = active.some((profile) => profile.explicitLanguage === 'ja');
    const hasChinese = active.some((profile) => profile.explicitLanguage === 'zh');
    for (const profile of family) {
      profile.hasFamilyJapanese = hasJapanese;
      profile.hasFamilyChinese = hasChinese;
      profile.resolvedLanguage = scriptLanguage(profile);
    }
  }

  const allProfiles = [...profiles.values()];
  const activeProfiles = allProfiles.filter((profile) => profile.eventCount > 0);
  // 是否存在「非裸语言」的显式语言样式：它标志这份文件有真正的对白轨，
  // 从而裸语言样式（`JP` / `CN`）应视为 OP/ED 歌词。
  const hasNonBareLanguageStyle = activeProfiles.some(
    (profile) => profile.explicitLanguage !== null && styleFamilyKey(profile.name) !== ''
  );
  const hasJapaneseDialogueStyle = activeProfiles.some(
    (profile) =>
      (profile.explicitLanguage === 'ja' || profile.resolvedLanguage === 'ja') &&
      !isLyricsStyleName(profile.name, hasNonBareLanguageStyle)
  );
  const hasChineseStyle = activeProfiles.some(
    (profile) => profile.explicitLanguage === 'zh' || profile.resolvedLanguage === 'zh'
  );

  for (const profile of allProfiles) {
    if (isExcludedAssStyle(profile.name)) {
      setProfileRole(profile, 'excluded', 'excluded', false);
      continue;
    }
    if (profile.explicitLanguage === 'ja') {
      setProfileRole(profile, 'text', 'style', false);
      continue;
    }
    if (profile.explicitLanguage === 'zh') {
      // 有日文正文时中文是译文；中文单语/无日文文件里中文就是正文。
      setProfileRole(profile, hasJapaneseDialogueStyle ? 'translation' : 'text', 'style', false);
      continue;
    }
    if (profile.explicitLanguage === 'en') {
      // 有日文或中文正文时英文是译文候选；英文单语文件里英文是正文。
      setProfileRole(profile, hasJapaneseDialogueStyle || hasChineseStyle ? 'translation' : 'text', 'style', false);
      continue;
    }
    if (profile.hasFamilyJapanese && profile.resolvedLanguage !== 'ja') {
      setProfileRole(profile, 'translation', 'style-pair', false);
      continue;
    }
    if (hasJapaneseDialogueStyle && profile.resolvedLanguage === 'ja') {
      setProfileRole(profile, 'text', 'script', true);
      continue;
    }
    if (hasJapaneseDialogueStyle && (profile.resolvedLanguage === 'zh' || profile.resolvedLanguage === 'en')) {
      setProfileRole(profile, 'translation', 'script', true);
      continue;
    }
    if (!hasJapaneseDialogueStyle && (profile.resolvedLanguage === 'zh' || profile.resolvedLanguage === 'en')) {
      setProfileRole(profile, 'text', 'script', true);
    }
  }

  return {
    profiles,
    hasJapaneseDialogueStyle,
    hasChineseStyle
  };
}

export function buildAssStyleContext(
  styleNames: Iterable<string>,
  events: Iterable<{ styleName: string; rawText: string }>
): AssStyleContext {
  const profiles = new Map<string, AssStyleProfile>();
  const ensure = (styleName: string): AssStyleProfile => {
    const key = styleName.trim().toLowerCase();
    let profile = profiles.get(key);
    if (!profile) {
      profile = createStyleProfile(styleName);
      profiles.set(key, profile);
    }
    return profile;
  };

  for (const styleName of styleNames) {
    ensure(styleName);
  }
  for (const event of events) {
    accumulateStyleProfile(ensure(event.styleName), event.rawText);
  }
  return finalizeStyleContext(profiles);
}

export function resolveAssStyleRole(
  styleName: string,
  actorName: string,
  context: AssStyleContext,
  rawText = ''
): StyleRoleDecision {
  const actor = actorName.trim().toLowerCase();
  if (actor === 'credit') {
    return {
      role: 'excluded',
      language: 'unknown',
      roleSource: 'excluded',
      ambiguous: false,
      excludedReason: 'style'
    };
  }

  const key = styleName.trim().toLowerCase();
  const profile = context.profiles.get(key);
  if (!profile) {
    if (isExcludedAssStyle(styleName)) {
      return {
        role: 'excluded',
        language: 'unknown',
        roleSource: 'excluded',
        ambiguous: false,
        excludedReason: 'style'
      };
    }
    const language = detectStyleLanguage(styleName) ?? 'unknown';
    return {
      role: 'text',
      language,
      roleSource: 'fallback',
      ambiguous: true
    };
  }

  if (profile.resolvedRole === 'excluded') {
    return {
      role: 'excluded',
      language: profile.resolvedLanguage,
      roleSource: 'excluded',
      ambiguous: false,
      excludedReason: 'style'
    };
  }

  if (profile.resolvedRole) {
    return {
      role: profile.resolvedRole,
      language: profile.resolvedLanguage,
      roleSource: profile.resolvedRoleSource ?? 'fallback',
      ambiguous: profile.resolvedAmbiguous
    };
  }

  const script = inspectScript(cleanSubtitleText(rawText));
  return {
    role: 'text',
    language: script.hasKana ? 'ja' : 'unknown',
    roleSource: 'fallback',
    ambiguous: true
  };
}
