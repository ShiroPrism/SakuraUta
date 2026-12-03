import { t } from '../i18n/index.js';
import type { ImportCompletion, ImportPlatformId } from './useImport.js';

export interface PlaylistIdentity<Provider extends string = ImportPlatformId> {
  provider: Provider;
  externalPlaylistId: string;
  rowId: number;
}

const NETEASE_HOSTS = new Set([['music', '163', 'com'].join('.'), ['163cn', 'tv'].join('.')]);
const NETEASE_ID_PATTERN = /^\d{5,20}$/;
const EXTERNAL_MUSIC_HOSTS = [
  ['qq', 'com'].join('.'),
  ['kugou', 'com'].join('.'),
  ['kuwo', 'cn'].join('.'),
  ['bilibili', 'com'].join('.'),
  ['spotify', 'com'].join('.'),
  ['music', 'apple', 'com'].join('.')
];

export type OnlinePlaylistInputCheck = { ok: true; value: string } | { ok: false; message: string };

/**
 * UI 层的轻量输入门禁：只拦明显的非网易云平台，不承担歌单解析。
 * 真正的平台识别与歌单 ID 提取仍只在 `@okashi/music-import`。
 */
export function checkOnlinePlaylistInput(raw: string): OnlinePlaylistInputCheck {
  const value = raw.trim();
  if (!value) {
    return { ok: false, message: t('playlists.validation.emptyUrl') };
  }
  if (NETEASE_ID_PATTERN.test(value)) {
    return { ok: true, value };
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: true, value };
  }
  if (!/^https?:$/i.test(url.protocol)) {
    return { ok: true, value };
  }

  const host = url.hostname.toLowerCase();
  if ([...NETEASE_HOSTS].some((domain) => host === domain || host === `www.${domain}`)) {
    return { ok: true, value };
  }
  if (EXTERNAL_MUSIC_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
    return { ok: false, message: t('playlists.validation.neteaseOnly') };
  }
  return { ok: true, value };
}

/** 完成后按 provider + externalPlaylistId 找到刷新后的在线歌单；名称不是身份。 */
export function findImportedPlaylistRowId<Provider extends string>(
  completion: ImportCompletion,
  playlists: readonly PlaylistIdentity<Provider>[]
): number | null {
  return (
    playlists.find(
      (item) => item.provider === completion.playlist.platform && item.externalPlaylistId === completion.playlist.id
    )?.rowId ?? null
  );
}

/**
 * 删除成功后选中的相邻歌单：优先原位置的后一项，越界则前一项；列表为空返回 null。
 * `deletedIndex` 是删除前列表中的下标；删除发生前不存在（-1）时回落到第一项。
 */
export function pickPlaylistAfterDelete(
  deletedIndex: number,
  remainingPlaylists: readonly { rowId: number }[]
): number | null {
  if (remainingPlaylists.length === 0) {
    return null;
  }
  const index = Number.isInteger(deletedIndex) && deletedIndex >= 0 ? deletedIndex : 0;
  return remainingPlaylists[Math.min(index, remainingPlaylists.length - 1)]?.rowId ?? null;
}
