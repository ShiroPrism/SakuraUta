import { createHash } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { WebDavClient } from './client.js';
import type { WebDavEntry } from './client.js';
import type { WebDavScanConnection } from './types.js';

export async function cacheRemoteSubtitle(input: {
  connection: WebDavScanConnection;
  entry: WebDavEntry;
  cacheDir: string;
  signal?: AbortSignal;
}): Promise<{ textPath: string; contentHash: string }> {
  const { connection, entry, cacheDir, signal } = input;
  const extension = path.posix.extname(entry.path).toLowerCase() || '.txt';
  const validator = [entry.etag ?? '', entry.lastModified ?? '', entry.sizeBytes ?? ''].join('\0');
  const connectionCacheDir = path.join(cacheDir, connection.id);
  await mkdir(connectionCacheDir, { recursive: true });
  const hasValidator = validator.replaceAll('\0', '').length > 0;
  const validatorKey = hasValidator
    ? createHash('sha256')
        .update(connection.id)
        .update('\0')
        .update(entry.path)
        .update('\0')
        .update(validator)
        .digest('hex')
    : null;

  if (validatorKey) {
    const cachedPath = path.join(connectionCacheDir, `${validatorKey}${extension}`);
    try {
      await access(cachedPath);
      const contentHash = createHash('sha256')
        .update(await readFile(cachedPath))
        .digest('hex');
      return { textPath: cachedPath, contentHash };
    } catch {
      // cache miss
    }
  }

  const client = WebDavClient.fromConnection(connection, connection.password);
  const text = await client.readText(entry.path, signal ? { signal } : {});
  const contentHash = createHash('sha256').update(text).digest('hex');
  const cacheKey =
    validatorKey ??
    createHash('sha256')
      .update(connection.id)
      .update('\0')
      .update(entry.path)
      .update('\0')
      .update(contentHash)
      .digest('hex');
  const textPath = path.join(connectionCacheDir, `${cacheKey}${extension}`);
  const temporaryPath = `${textPath}.${process.pid}.${Date.now()}.part`;
  await writeFile(temporaryPath, text, 'utf8');
  await rename(temporaryPath, textPath);
  return { textPath, contentHash };
}
