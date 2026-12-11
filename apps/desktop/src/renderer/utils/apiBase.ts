/**
 * 进程内 HTTP API 的基址 —— **全仓唯一一处**。
 *
 * 服务端只绑 IPv4 `127.0.0.1`（`main/server/apiServer.ts` 的 `listen`），所以这里必须写
 * `127.0.0.1` 而不是 `localhost`：在偏好 IPv6 的机器上 `localhost` 会先解析到 `::1`，
 * 连不上只监听 IPv4 的服务端。
 *
 * 业务 JSON 请求（`utils/apiClient.ts`）与媒体字节 URL（`utils/audioUrl.ts` /
 * `utils/mediaUrl.ts` / `utils/coverUrl.ts`）**共用这一份**。此前基址有两份互相矛盾的
 * 真相（apiClient 用 `127.0.0.1`、其余全用 `localhost`），改端口或改绑定地址时必然漏改。
 */
declare const __OKASHI_PREVIEW_API_PORT__: number | null;

const previewPort = typeof __OKASHI_PREVIEW_API_PORT__ === 'undefined' ? null : __OKASHI_PREVIEW_API_PORT__;

/** 从窗口查询串解析主进程注入的动态 API 端口；无效或缺失时回退预览端口或 3001。 */
export function resolveApiPort(search: string, fallbackPreviewPort: number | null = null): number {
  const raw = new URLSearchParams(search).get('apiPort')?.trim();
  if (raw && /^\d+$/.test(raw)) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
      return parsed;
    }
  }
  return fallbackPreviewPort ?? 3001;
}

const runtimeSearch = typeof window !== 'undefined' ? (window.location?.search ?? '') : '';

export const API_BASE = `http://127.0.0.1:${resolveApiPort(runtimeSearch, previewPort)}`;
