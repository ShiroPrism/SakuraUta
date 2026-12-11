import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ListenInProcessApiServerOptions {
  /** 端口被占用时是否回退到系统分配的临时端口（`0`）。 */
  fallbackToEphemeral?: boolean;
  /** 端口被占用时是否直接抛错失败（默认 true；传入 fallbackToEphemeral 时以回退为准）。 */
  failOnPortInUse?: boolean;
}

const LOOPBACK_HOST_HEADER_RE = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;

/** 仅允许本地回环 Host 头，拦截通过 DNS rebinding 访问进程内 HTTP API 的请求。 */
export function isLoopbackHostHeader(host: string | undefined): boolean {
  if (!host) {
    return true;
  }
  return LOOPBACK_HOST_HEADER_RE.test(host.trim());
}

async function bindServer(server: Server, port: number): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('In-process API server did not resolve a TCP port'));
        return;
      }
      resolve((address as AddressInfo).port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

/**
 * 绑定进程内 API 监听端口并返回实际监听端口。
 * - `port = 0`：直接由操作系统分配可用空闲端口；
 * - 显式端口遇到 `EADDRINUSE` 时，仅当 `fallbackToEphemeral` 且未要求 `failOnPortInUse` 才回退到端口 `0`，
 *   其余情况直接抛出错误，避免静默吞错导致窗口打开后请求全部失效。
 */
export async function listenInProcessApiServer(
  server: Server,
  port: number,
  options: boolean | ListenInProcessApiServerOptions = {}
): Promise<number> {
  const resolvedOptions: ListenInProcessApiServerOptions =
    typeof options === 'boolean' ? { failOnPortInUse: options } : options;

  try {
    const actualPort = await bindServer(server, port);
    console.log(`✓ In-process backend API server running at http://127.0.0.1:${actualPort}`);
    return actualPort;
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (
      err.code === 'EADDRINUSE' &&
      port !== 0 &&
      resolvedOptions.fallbackToEphemeral === true &&
      resolvedOptions.failOnPortInUse !== true
    ) {
      console.warn(`In-process API server port 127.0.0.1:${port} is in use; falling back to an ephemeral port.`);
      const actualPort = await bindServer(server, 0);
      console.log(`✓ In-process backend API server running at http://127.0.0.1:${actualPort}`);
      return actualPort;
    }
    throw error;
  }
}
