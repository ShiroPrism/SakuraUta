import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import type { WebDavRange } from '@okashi/indexer';

import type { WebDavVideoStream } from '../handlers/mediaHandlers.js';
import { getClientForSource } from './webDavSourceService.js';
import type { VideoSource } from './videoResolver.js';

export async function openWebDavVideoStream(
  source: Extract<VideoSource, { kind: 'webdav' }>,
  range: WebDavRange,
  signal: AbortSignal
): Promise<WebDavVideoStream> {
  const client = await getClientForSource(source.sourceId);
  const upstream = await client.openRange(source.remotePath, range, { signal });
  return {
    status: 206,
    contentRange: upstream.contentRange,
    contentLength: upstream.contentLength,
    acceptRanges: upstream.acceptRanges,
    body: Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream<Uint8Array>)
  };
}
