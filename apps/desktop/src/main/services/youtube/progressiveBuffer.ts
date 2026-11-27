import { Readable } from 'node:stream';
import type { RemoteAudioStream } from '../remotePlaybackService.js';

/**
 * 在途渐进音频缓冲（ADR-0077）：SABR 边写入 `.part` 边按 `Range` 推送给 `<audio>`，
 * 全程避免对 `.part` 并发持读句柄引发 Windows `fs.rename` 文件锁冲突。
 */
export class ProgressiveAudioBuffer {
  private readonly chunks: Buffer[] = [];
  private readonly chunkStarts: number[] = [];
  private writtenBytes = 0;
  private completed = false;
  private error: Error | null = null;
  private readonly waiters = new Set<() => void>();

  constructor(
    public readonly expectedTotal: number,
    public readonly contentType: string
  ) {}

  get byteLength(): number {
    return this.writtenBytes;
  }

  get isDone(): boolean {
    return this.completed || this.error !== null;
  }

  private notifyWaiters(): void {
    if (this.waiters.size === 0) {
      return;
    }
    const pending = [...this.waiters];
    this.waiters.clear();
    for (const resolve of pending) {
      resolve();
    }
  }

  append(chunk: Buffer): void {
    if (!chunk || chunk.length === 0 || this.completed || this.error) {
      return;
    }
    this.chunkStarts.push(this.writtenBytes);
    this.chunks.push(chunk);
    this.writtenBytes += chunk.length;
    this.notifyWaiters();
  }

  finish(): void {
    if (this.completed || this.error) {
      return;
    }
    this.completed = true;
    this.notifyWaiters();
  }

  fail(err: unknown): void {
    if (this.completed || this.error) {
      return;
    }
    this.error = err instanceof Error ? err : new Error(String(err));
    this.notifyWaiters();
  }

  async waitForFirstChunk(): Promise<void> {
    while (this.writtenBytes === 0 && !this.completed && !this.error) {
      await new Promise<void>((resolve) => {
        this.waiters.add(resolve);
      });
    }
    if (this.writtenBytes === 0) {
      if (this.error) {
        throw this.error;
      }
      throw new Error('YouTube SABR 未返回任何音频字节');
    }
  }

  readAvailableSlice(offset: number, endInclusive: number): Buffer {
    if (offset < 0 || offset >= this.writtenBytes || endInclusive < offset || this.chunks.length === 0) {
      return Buffer.alloc(0);
    }
    let lo = 0;
    let hi = this.chunkStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.chunkStarts[mid] <= offset) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    const chunk = this.chunks[lo];
    const chunkStart = this.chunkStarts[lo];
    const localStart = offset - chunkStart;
    const localEnd = Math.min(chunk.length, endInclusive - chunkStart + 1);
    if (localStart >= localEnd) {
      return Buffer.alloc(0);
    }
    return chunk.subarray(localStart, localEnd);
  }

  createRangeStream(rangeHeader?: string): RemoteAudioStream {
    const total = this.expectedTotal;
    let status = 200;
    let start = 0;
    let end = total - 1;

    if (rangeHeader) {
      const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
      if (!match || (!match[1] && !match[2])) {
        return {
          status: 416,
          headers: { 'Content-Range': `bytes */${total}` },
          body: Readable.from([]),
          abort: () => undefined
        };
      }
      if (!match[1]) {
        const suffixLength = Number(match[2]);
        start = Math.max(0, total - suffixLength);
        end = total - 1;
      } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= total) {
        return {
          status: 416,
          headers: { 'Content-Range': `bytes */${total}` },
          body: Readable.from([]),
          abort: () => undefined
        };
      }
      status = 206;
    }

    const headers: Record<string, string> = {
      'Accept-Ranges': 'bytes',
      'Content-Type': this.contentType,
      'Content-Length': String(end - start + 1)
    };
    if (status === 206) {
      headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
    }

    let cursor = start;
    let closed = false;
    let pumping = false;
    let activeWaiter: (() => void) | null = null;

    const releaseWaiter = () => {
      if (activeWaiter) {
        const resolve = activeWaiter;
        activeWaiter = null;
        this.waiters.delete(resolve);
        resolve();
      }
    };

    const body = new Readable({
      read: () => {
        if (pumping || closed) {
          return;
        }
        pumping = true;
        void (async () => {
          try {
            while (!closed && cursor <= end) {
              if (cursor < this.writtenBytes) {
                const slice = this.readAvailableSlice(cursor, end);
                if (slice.length > 0) {
                  cursor += slice.length;
                  if (!body.push(slice)) {
                    return;
                  }
                  continue;
                }
              }
              if (this.error) {
                closed = true;
                body.destroy(this.error);
                return;
              }
              if (this.completed) {
                closed = true;
                body.push(null);
                return;
              }
              await new Promise<void>((resolve) => {
                activeWaiter = resolve;
                this.waiters.add(resolve);
              });
              activeWaiter = null;
            }
            if (!closed && cursor > end) {
              closed = true;
              body.push(null);
            }
          } finally {
            pumping = false;
          }
        })();
      },
      destroy: (err, cb) => {
        closed = true;
        releaseWaiter();
        cb(err);
      }
    });

    return {
      status,
      headers,
      body,
      abort: () => {
        closed = true;
        releaseWaiter();
        body.destroy();
      }
    };
  }
}
