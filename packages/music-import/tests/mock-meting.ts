/**
 * music-import 测试共用的 Meting mock 与曲目夹具（离线，零网络）。
 *
 * `MetingClient` 是接口而非类：mock 必须覆盖全部方法（含 `pic`）才能通过类型检查 ——
 * 这不是噪音，而是「provider 能力面」的显式声明。
 */

import type { GdstudioClient } from '../src/providers/gdstudio.js';
import type { MetingClient } from '../src/providers/meting.js';
import type { RemotePlaylist, RemoteTrack } from '../src/types.js';

/** gdstudio 通道 mock（离线，零网络）。 */
export function mockGdstudio(url: GdstudioClient['url']): GdstudioClient {
  return { url };
}

export interface MetingHandlers {
  playlist?: MetingClient['playlist'];
  url?: MetingClient['url'];
  lyric?: MetingClient['lyric'];
  search?: MetingClient['search'];
  pic?: MetingClient['pic'];
}

export function mockMeting(handlers: MetingHandlers = {}): MetingClient {
  return {
    playlist: handlers.playlist ?? (async () => ({ platform: 'netease', id: 'p1', name: 'MyList', tracks: [] })),
    url: handlers.url ?? (async () => ({ url: '' })),
    lyric: handlers.lyric ?? (async () => ({ lyric: '', tlyric: '' })),
    search: handlers.search ?? (async () => []),
    pic: handlers.pic ?? (async () => ({ url: '' }))
  };
}

export function track(overrides: Partial<RemoteTrack> = {}): RemoteTrack {
  return {
    platform: 'netease',
    id: '1',
    urlId: 'u1',
    lyricId: 'l1',
    title: 'Song',
    artists: ['Artist'],
    playable: true,
    ...overrides
  };
}

export function playlist(tracks: RemoteTrack[], name = 'MyList'): RemotePlaylist {
  return { platform: 'netease', id: 'p1', name, tracks };
}
