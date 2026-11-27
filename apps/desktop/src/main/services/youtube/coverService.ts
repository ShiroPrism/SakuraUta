import { createReadStream, statSync } from 'node:fs';
import { ensureCachedCover, getCachedCover } from '../remoteAudioCacheService.js';
import type { RemoteCoverStream } from '../remotePlaybackService.js';
import { getMetadataInnertube } from './botguard.js';
import { youtubeFetch } from './net.js';

const COVER_META_TIMEOUT_MS = 8_000;
const GOOGLE_ALBUM_COVER_HOSTS = new Set(['yt3.googleusercontent.com', 'lh3.googleusercontent.com']);

const inflightYoutubeCovers = new Map<string, Promise<{ file: string; contentType: string } | null>>();

function isGoogleAlbumCoverHost(hostname: string): boolean {
  return GOOGLE_ALBUM_COVER_HOSTS.has(hostname.toLowerCase());
}

/**
 * 规范化 Google 专辑封面 URL，将任意分辨率（或无后缀裸串）统一调整为正方形高清封面。
 */
export function normalizeGoogleAlbumCoverUrl(rawUrl: string, size = 600): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || !isGoogleAlbumCoverHost(parsed.hostname)) {
      return rawUrl;
    }
    const stripped = parsed.toString().replace(/=(?:w\d+[^/?#]*|s\d+[^/?#]*)$/, '');
    return `${stripped}=w${size}-h${size}-l90-rj`;
  } catch {
    return rawUrl;
  }
}

function pickGoogleCoverSourceUrl(sources: unknown): string | null {
  if (!Array.isArray(sources)) {
    return null;
  }
  for (const source of sources) {
    const url = (source as { url?: unknown } | null | undefined)?.url;
    if (typeof url !== 'string' || !url.trim()) {
      continue;
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && isGoogleAlbumCoverHost(parsed.hostname)) {
        return url;
      }
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * 从 YouTube `WEB /next` `engagementPanels` 提取 Music 卡片（`horizontalCardListRenderer`）内的官方方形专辑封面 URL。
 */
export function extractMusicAlbumCoverUrlFromNextPayload(payload: unknown): string | null {
  const panels = (payload as { engagementPanels?: unknown } | null | undefined)?.engagementPanels;
  if (!Array.isArray(panels)) {
    return null;
  }

  for (const panel of panels) {
    const items = (
      panel as {
        engagementPanelSectionListRenderer?: {
          content?: { structuredDescriptionContentRenderer?: { items?: unknown } };
        };
      }
    )?.engagementPanelSectionListRenderer?.content?.structuredDescriptionContentRenderer?.items;
    if (!Array.isArray(items)) {
      continue;
    }

    for (const item of items) {
      const renderer = (
        item as {
          horizontalCardListRenderer?: {
            cards?: unknown;
            header?: { richListHeaderRenderer?: { title?: { simpleText?: unknown } } };
            footerButton?: {
              buttonViewModel?: {
                iconName?: unknown;
                onTap?: { innertubeCommand?: { browseEndpoint?: { browseId?: unknown } } };
              };
            };
          };
        }
      )?.horizontalCardListRenderer;
      if (!renderer || !Array.isArray(renderer.cards)) {
        continue;
      }

      const isMusicPanel =
        renderer.footerButton?.buttonViewModel?.iconName === 'MUSIC' ||
        renderer.footerButton?.buttonViewModel?.onTap?.innertubeCommand?.browseEndpoint?.browseId ===
          'UC-9-kyTW8ZkZNDHQJ6FgpwQ' ||
        renderer.header?.richListHeaderRenderer?.title?.simpleText === 'Music';
      if (!isMusicPanel) {
        continue;
      }

      let fallbackUrl: string | null = null;
      for (const card of renderer.cards) {
        const vm = (
          card as {
            videoAttributeViewModel?: { imageStyle?: unknown; image?: { sources?: unknown } };
          }
        )?.videoAttributeViewModel;
        const candidateUrl = pickGoogleCoverSourceUrl(vm?.image?.sources);
        if (!candidateUrl) {
          continue;
        }
        if (vm?.imageStyle === 'VIDEO_ATTRIBUTE_IMAGE_STYLE_SQUARE') {
          return candidateUrl;
        }
        fallbackUrl ??= candidateUrl;
      }
      if (fallbackUrl) {
        return fallbackUrl;
      }
    }
  }

  return null;
}

/**
 * 从 YouTube Music `basic_info.thumbnail` 列表中选出分辨率最高的 Google 正方形专辑封面。
 */
export function extractSquareYoutubeThumbnailUrl(
  thumbnails: ReadonlyArray<{ url?: string; width?: number; height?: number }> | undefined
): string | null {
  if (!Array.isArray(thumbnails)) {
    return null;
  }

  const squareHits: Array<{ url: string; width: number }> = [];
  for (const item of thumbnails) {
    if (
      typeof item?.url !== 'string' ||
      typeof item.width !== 'number' ||
      typeof item.height !== 'number' ||
      item.width <= 0 ||
      item.height <= 0 ||
      item.width !== item.height
    ) {
      continue;
    }
    try {
      const parsed = new URL(item.url);
      if (parsed.protocol === 'https:' && isGoogleAlbumCoverHost(parsed.hostname)) {
        squareHits.push({ url: item.url, width: item.width });
      }
    } catch {
      continue;
    }
  }

  squareHits.sort((left, right) => right.width - left.width);
  return squareHits[0]?.url ?? null;
}

/**
 * 组装 YouTube 封面候选 URL（优先 600×600 官方方形专辑封面，回退 16:9 视频缩略图）。
 */
export function buildYoutubeCoverCandidates(videoId: string, albumCoverRawUrl: string | null): string[] {
  const candidates: string[] = [];
  const pushUnique = (url: string) => {
    if (url && !candidates.includes(url)) {
      candidates.push(url);
    }
  };

  if (albumCoverRawUrl) {
    try {
      const parsed = new URL(albumCoverRawUrl);
      if (parsed.protocol === 'https:') {
        pushUnique(normalizeGoogleAlbumCoverUrl(albumCoverRawUrl, 600));
        pushUnique(albumCoverRawUrl);
      }
    } catch {
      // 忽略无效远程 URL，回落视频缩略图
    }
  }

  pushUnique(`https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`);
  pushUnique(`https://i.ytimg.com/vi/${videoId}/sddefault.jpg`);
  pushUnique(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
  return candidates;
}

async function resolveYoutubeAlbumCoverUrl(videoId: string): Promise<string | null> {
  try {
    return await Promise.race([
      (async () => {
        const yt = await getMetadataInnertube();
        const nextRes = await yt.actions.execute('/next', { videoId, client: 'WEB', parse: false });
        const fromMusicCard = extractMusicAlbumCoverUrlFromNextPayload(nextRes?.data);
        if (fromMusicCard) {
          return fromMusicCard;
        }
        const basicInfo = await yt.getBasicInfo(videoId, { client: 'YTMUSIC' });
        return extractSquareYoutubeThumbnailUrl(basicInfo?.basic_info?.thumbnail);
      })(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), COVER_META_TIMEOUT_MS))
    ]);
  } catch (error) {
    console.warn(
      `[youtube] 解析 ${videoId} 专辑封面失败，回退视频缩略图：${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return null;
  }
}

/**
 * 拉取并缓存 YouTube 封面（优先官方 600×600 方形专辑封面，回退 maxresdefault / sddefault / hqdefault）。
 */
export async function openYoutubeThumbnailStream(dbPath: string, videoId: string): Promise<RemoteCoverStream | null> {
  const cacheRef = `yt-album-cover:${videoId}`;
  const existing = getCachedCover(dbPath, cacheRef);
  if (existing) {
    const size = statSync(existing.file).size;
    const body = createReadStream(existing.file);
    return {
      contentType: existing.contentType,
      contentLength: size,
      body,
      abort: () => body.destroy()
    };
  }

  const flightKey = `${dbPath}::${videoId}`;
  let task = inflightYoutubeCovers.get(flightKey);
  if (!task) {
    task = (async () => {
      try {
        const albumCoverUrl = await resolveYoutubeAlbumCoverUrl(videoId);
        const candidates = buildYoutubeCoverCandidates(videoId, albumCoverUrl);
        for (const url of candidates) {
          const cached = await ensureCachedCover(dbPath, cacheRef, url, youtubeFetch);
          if (cached) {
            return cached;
          }
        }
        return null;
      } finally {
        inflightYoutubeCovers.delete(flightKey);
      }
    })();
    inflightYoutubeCovers.set(flightKey, task);
  }

  const cached = await task;
  if (!cached) {
    return null;
  }
  const size = statSync(cached.file).size;
  const body = createReadStream(cached.file);
  return {
    contentType: cached.contentType,
    contentLength: size,
    body,
    abort: () => body.destroy()
  };
}
