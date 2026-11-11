/**
 * 必须在 edgeTtsWorker 的 `@okashi/tts` / `ws` 加载前执行。
 * Edge 端点的 IPv4 路径返回 200 + 空音频；worker 内先把 DNS 结果设为 IPv6 优先。
 */
import { setDefaultResultOrder } from 'node:dns';

setDefaultResultOrder('ipv6first');
