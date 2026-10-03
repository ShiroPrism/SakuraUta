import { ImportError } from './types.js';

/**
 * 网易云歌单链接/ID → playlistId（design.md §1 / prd R1）。
 *
 * 支持的形态：
 * - `https://music.163.com/#/playlist?id=123`
 * - `https://music.163.com/playlist?id=123`
 * - `https://music.163.com/m/playlist?id=123` 与 `.../m/playlist/123`
 * - `https://y.music.163.com/...`（同一套 hash/query 解析）
 * - 纯数字 ID：`123`
 *
 * 无法识别时抛 `ImportError('bad_input')`。
 */

/** 从输入中解析出网易云歌单 ID；非法输入抛 `bad_input`。 */
export function parsePlaylistId(input: string): string {
  const raw = (input ?? '').trim();
  if (!raw) {
    throw new ImportError('bad_input', '请输入网易云歌单链接或歌单 ID');
  }

  // 纯数字 ID
  if (/^\d+$/.test(raw)) {
    return raw;
  }

  // hash 路由（`#/playlist?id=`）需要单独看片段
  const hashIndex = raw.indexOf('#');
  const withoutHash = hashIndex >= 0 ? raw.slice(hashIndex + 1) : raw;

  const idFromQuery = withoutHash.match(/[?&]id=(\d+)/)?.[1] ?? raw.match(/[?&]id=(\d+)/)?.[1];
  const idFromPath = raw.match(/\/playlist\/(\d+)/)?.[1] ?? withoutHash.match(/\/playlist\/(\d+)/)?.[1];
  const id = idFromQuery ?? idFromPath;

  // 必须是歌单语境：拒绝 `music.163.com/song?id=` 之类的其它形态
  if (!id || !/playlist/i.test(raw)) {
    throw new ImportError('bad_input', `无法识别的网易云歌单链接：${raw}`);
  }

  return id;
}
