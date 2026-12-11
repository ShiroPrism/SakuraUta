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

export const API_BASE = `http://127.0.0.1:${previewPort ?? 3001}`;
