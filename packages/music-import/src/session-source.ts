/**
 * 登录态取源段的默认实现（Trellis `10-16-netease-account-login` 批 2）。
 *
 * 把「meting 客户端 + 会话 cookie + 完整性闸门 + 会话失效上报」组装成
 * `SessionSourceProvider`，供 `resolveTrackSource` 的首段与 `resolvePlaybackUrl`
 * 的已存通道分支消费。desktop main 与 import worker 各建一份（同一份代码）。
 *
 * 六类区分的映射（用户需求）：
 * - 完整音源 → `ok:true`
 * - 试听片段 → `no_entitlement`（"仅试听片段"）
 * - 无权限（url 为空）→ `no_entitlement`
 * - 下架 / 无版权（`sourceCode=404`）→ `no_copyright`
 * - 登录失效（301/-201）→ `session_invalid`（并触发 `onSessionInvalid` 上报）
 * - 网络失败 → `network`
 * - 完整性信号缺失 → `unverified`（**不当成功**，宁严勿宽）
 */

import { judgeSourceCompleteness } from './completeness.js';
import { NeteaseSessionError } from './providers/netease-session.js';
import type { MetingClient } from './providers/meting.js';
import type { SessionSourceAttempt, SessionSourceProvider } from './types.js';

export interface MetingSessionSourceDeps {
  /**
   * 解析用客户端 —— **必须带会话 cookie 注入**
   * （`createMetingClient({ getCookie })`；见 meting.ts 的合并语义）。
   */
  client: MetingClient;
  /** 取当前会话 cookie；`null` = 未登录 ⇒ 该段整体跳过（零网络开销）。 */
  getCookie: () => string | null;
  /** 会话失效上报（301/-201）；由主进程注入（标记「需重新登录」）。 */
  onSessionInvalid?: (detail: string) => void;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createMetingSessionSource(deps: MetingSessionSourceDeps): SessionSourceProvider {
  return {
    async tryResolveFullSource(track): Promise<SessionSourceAttempt | null> {
      if (track.platform !== 'netease') {
        return null;
      }
      if (!deps.getCookie()) {
        return null;
      }

      let result;
      try {
        result = await deps.client.url(track.urlId ?? track.id, 'netease');
      } catch (error) {
        if (error instanceof NeteaseSessionError && error.code === 'session_invalid') {
          const detail = '账号登录态：登录已失效，需重新登录';
          deps.onSessionInvalid?.(detail);
          return { ok: false, failure: 'session_invalid', detail };
        }
        return { ok: false, failure: 'network', detail: `账号登录态：请求失败（${messageOf(error)}）` };
      }

      if (!result.url) {
        if (result.sourceCode === 404) {
          return { ok: false, failure: 'no_copyright', detail: '账号登录态：无版权或已下架' };
        }
        return { ok: false, failure: 'no_entitlement', detail: '账号登录态：无权限（该曲未向当前账号开放）' };
      }

      const verdict = judgeSourceCompleteness({
        url: result.url,
        size: result.size ?? null,
        freeTrialInfo: result.freeTrialInfo,
        durationMs: track.durationMs ?? null
      });
      if (verdict === 'full') {
        return { ok: true, url: result.url };
      }
      if (verdict === 'trial') {
        return { ok: false, failure: 'no_entitlement', detail: '账号登录态：仅试听片段（当前账号无该曲权益）' };
      }
      return { ok: false, failure: 'unverified', detail: '账号登录态：直链完整性无法判定（信号缺失，按未取到处理）' };
    }
  };
}
