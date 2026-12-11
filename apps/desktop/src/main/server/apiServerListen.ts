import type { Server } from 'node:http';

/** 绑定 API 监听端口。正常实例容忍占用；预览实例由调用方要求直接拒绝。 */
export async function listenInProcessApiServer(server: Server, port: number, failOnPortInUse = false): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      console.log(`✓ In-process backend API server running at http://127.0.0.1:${port}`);
      resolve();
    });
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EADDRINUSE' || failOnPortInUse) {
      throw error;
    }
    // Port conflicts are an environment problem, not a reason to leave the
    // app windowless. The caller logs the bootstrap failure, but the window
    // must still be created so the user sees a real application.
    console.error(
      `In-process API server could not listen on 127.0.0.1:${port}: ${error.message}. ` +
        'The window will still open; API-backed features are unavailable until the port is free.'
    );
  });
}
