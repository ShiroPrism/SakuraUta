/**
 * 文件名/目录名清洗与批内去重序号（design.md §6）。
 *
 * 清洗规则（NFC 起手）：去控制字符 → Windows 非法字符替换为 `_` → 折叠连续空白为单空格
 * → 去结尾 `.` 与空格 → 截断（保留扩展名）→ 空串回落 `Unknown`。
 */

/** 与 `packages/indexer/src/scanner.ts` 的 `AUDIO_EXTENSIONS` 对齐（含前导点）。 */
export const AUDIO_EXTENSIONS: readonly string[] = ['.mp3', '.flac', '.wav', '.m4a', '.ogg', '.aac', '.opus'];

/** 文件名总长上限（含扩展名）。 */
export const MAX_FILE_NAME_LENGTH = 120;
/** 白名单里最长的音频扩展名长度（`.flac` / `.opus`），用于预留扩展名空间。 */
export const MAX_EXTENSION_LENGTH = 5;
/** 空名回落值。 */
export const UNKNOWN_NAME = 'Unknown';
/** 多艺人的展示分隔符。 */
export const ARTIST_SEPARATOR = '、';

// 控制字符（保留 \t/\n/\r，交给「折叠空白」步骤处理为空格）
// eslint-disable-next-line no-control-regex -- 清洗文件名必须匹配控制字符范围（\u0000-\u001f），这是该规则的预期例外
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const ILLEGAL_CHARS = /[<>:"/\\|?*]/g;
const TRAILING_DOTS_OR_SPACES = /[. ]+$/g;

/** NFC 归一化 + 逐条清洗；空串回落 `Unknown`。 */
export function sanitizeSegment(text: string): string {
  const cleaned = (text ?? '')
    .normalize('NFC')
    .replace(CONTROL_CHARS, '')
    .replace(ILLEGAL_CHARS, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(TRAILING_DOTS_OR_SPACES, '');
  return cleaned || UNKNOWN_NAME;
}

/** 按字符数截断，且不切断代理对（避免半个 emoji）。 */
export function truncateText(text: string, maxLength: number): string {
  if (maxLength <= 0) return '';
  if (text.length <= maxLength) return text;
  let head = text.slice(0, maxLength);
  if (/[\uD800-\uDBFF]$/.test(head)) {
    head = head.slice(0, -1);
  }
  return head;
}

/** 截断到「基名 + 扩展名」总长 ≤ max，保留扩展名。 */
export function truncateFileName(base: string, ext: string, max = MAX_FILE_NAME_LENGTH): string {
  const limit = Math.max(0, max - ext.length);
  let head = truncateText(base, limit).replace(TRAILING_DOTS_OR_SPACES, '');
  if (!head) {
    head = truncateText(UNKNOWN_NAME, limit) || UNKNOWN_NAME;
  }
  return `${head}${ext}`;
}

/**
 * 曲目文件基名（不含扩展名）：`<歌手> - <标题>`。
 *
 * 多个艺人以 `、` 连接；为保证后续拼接任意白名单扩展名后总长仍 ≤120，
 * 此处按 `120 - 最长扩展名长度` 截断。保持唯一一处 ` - ` 分隔，
 * 兼容 `songLibraryService.parseSongIdFallback`。
 */
export function buildTrackBase(artists: string[], title: string): string {
  const artistParts = (artists ?? [])
    .map((artist) => artist.trim())
    .filter(Boolean)
    .map(sanitizeSegment);
  const artistLabel = artistParts.length ? artistParts.join(ARTIST_SEPARATOR) : UNKNOWN_NAME;
  const titleLabel = sanitizeSegment(title);
  const base = truncateText(`${artistLabel} - ${titleLabel}`, MAX_FILE_NAME_LENGTH - MAX_EXTENSION_LENGTH).replace(
    TRAILING_DOTS_OR_SPACES,
    ''
  );
  return base || UNKNOWN_NAME;
}

/** 曲目完整文件名（含扩展名）。 */
export function buildTrackFileName(artists: string[], title: string, ext: string): string {
  return truncateFileName(buildTrackBase(artists, title), ext);
}

/** 歌单目录名：`<平台展示名> - <歌单名>`。 */
export function buildPlaylistDirName(platformLabel: string, playlistName: string): string {
  const label = sanitizeSegment(platformLabel);
  const name = sanitizeSegment(playlistName);
  const base = truncateText(`${label} - ${name}`, MAX_FILE_NAME_LENGTH).replace(TRAILING_DOTS_OR_SPACES, '');
  return base || UNKNOWN_NAME;
}

/** 批内重名去重：基名追加 ` (n)`（n ≥ 2），并保持总长约束。 */
export function numberedBase(base: string, n: number): string {
  if (n < 2) return base;
  const numbered = truncateText(`${base} (${n})`, MAX_FILE_NAME_LENGTH - MAX_EXTENSION_LENGTH).replace(
    TRAILING_DOTS_OR_SPACES,
    ''
  );
  return numbered || base;
}

/** 批内重名去重（完整文件名形式）：在扩展名前插入 ` (n)`。 */
export function numberedFileName(fileName: string, n: number): string {
  if (n < 2) return fileName;
  const dot = fileName.lastIndexOf('.');
  const ext = dot > 0 ? fileName.slice(dot) : '';
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  return `${numberedBase(base, n)}${ext}`;
}
