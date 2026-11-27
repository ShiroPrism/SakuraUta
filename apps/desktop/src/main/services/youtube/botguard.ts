import { getChallenge } from 'bgutils-js/botguard';
import { buildURL, getHeaders as getBgUtilsHeaders, parseLooseJSON, USER_AGENT } from 'bgutils-js/utils';
import { Innertube, UniversalCache } from 'youtubei.js';
import { RemoteMediaError } from '../remoteMediaError.js';
import { mintWebPoTokenInSandbox, runBotGuardSnapshotInSandbox } from '../youtubeSandbox.js';
import { ensurePlatformShimInstalled, youtubeFetch } from './net.js';

export const INNERTUBE_TIMEOUT_MS = 20_000;
const METADATA_INNERTUBE_TIMEOUT_MS = 10_000;
const DEFAULT_PO_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_ATTESTATION_REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo';

interface CachedBotGuardMinter {
  sessionId: string;
  integrityTokenBase64: string | null;
  fallbackToken?: string;
  expiresAt: number;
}

interface ExtractedBotGuardChallenge {
  program: string;
  globalName: string;
  interpreterHash: string;
  interpreterJavascript: string;
  interpreterUrl?: string;
  requestKey: string;
}

let innertubePromise: Promise<Innertube> | null = null;
let metadataInnertubePromise: Promise<Innertube> | null = null;
let botGuardMinterCache: CachedBotGuardMinter | null = null;
let botGuardInflight: Promise<CachedBotGuardMinter> | null = null;

const mintedVideoPoTokenCache = new Map<string, { token: string; expiresAt: number }>();

export async function getInnertube(): Promise<Innertube> {
  ensurePlatformShimInstalled();
  if (!innertubePromise) {
    innertubePromise = Promise.race([
      Innertube.create({
        cache: new UniversalCache(false),
        fetch: youtubeFetch
      }),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('Innertube 会话初始化超时')), INNERTUBE_TIMEOUT_MS)
      )
    ]).catch((error) => {
      innertubePromise = null;
      throw error;
    });
  }
  return innertubePromise;
}

/** 轻量级元数据会话（跳过 2 MB 播放器脚本加载与沙箱，专供封面解析）。 */
export async function getMetadataInnertube(): Promise<Innertube> {
  if (!metadataInnertubePromise) {
    metadataInnertubePromise = Promise.race([
      Innertube.create({
        retrieve_player: false,
        cache: new UniversalCache(false),
        fetch: youtubeFetch
      }),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('YouTube 元数据会话初始化超时')), METADATA_INNERTUBE_TIMEOUT_MS)
      )
    ]).catch((error) => {
      metadataInnertubePromise = null;
      throw error;
    });
  }
  return metadataInnertubePromise;
}

function extractBotGuardChallengeFields(raw: unknown): ExtractedBotGuardChallenge | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const program = typeof obj.program === 'string' ? obj.program : '';
  const globalName =
    typeof obj.globalName === 'string' ? obj.globalName : typeof obj.global_name === 'string' ? obj.global_name : '';
  const interpreterHash =
    typeof obj.interpreterHash === 'string'
      ? obj.interpreterHash
      : typeof obj.interpreter_hash === 'string'
        ? obj.interpreter_hash
        : '';
  const jsObj = (obj.interpreterJavascript ?? obj.interpreter_javascript) as
    | {
        privateDoNotAccessOrElseSafeScriptWrappedValue?: string;
        private_do_not_access_or_else_safe_script_wrapped_value?: string;
      }
    | undefined;
  const interpreterJavascript =
    jsObj?.privateDoNotAccessOrElseSafeScriptWrappedValue ??
    jsObj?.private_do_not_access_or_else_safe_script_wrapped_value ??
    '';
  const urlObj = (obj.interpreterUrl ?? obj.interpreter_url) as
    | {
        privateDoNotAccessOrElseTrustedResourceUrlWrappedValue?: string;
        private_do_not_access_or_else_trusted_resource_url_wrapped_value?: string;
      }
    | undefined;
  const interpreterUrl =
    urlObj?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue ??
    urlObj?.private_do_not_access_or_else_trusted_resource_url_wrapped_value;
  const requestKey =
    (typeof obj.requestKey === 'string' && obj.requestKey) ||
    (typeof obj.request_key === 'string' && obj.request_key) ||
    DEFAULT_ATTESTATION_REQUEST_KEY;

  if (!program || !globalName) {
    return null;
  }
  return {
    program,
    globalName,
    interpreterHash,
    interpreterJavascript,
    interpreterUrl,
    requestKey
  };
}

async function getOrCreateBotGuardMinter(
  forceRefresh = false,
  innertubeFallback?: Innertube
): Promise<CachedBotGuardMinter> {
  if (forceRefresh) {
    botGuardMinterCache = null;
    botGuardInflight = null;
  } else if (botGuardMinterCache && Date.now() < botGuardMinterCache.expiresAt) {
    return botGuardMinterCache;
  } else if (botGuardInflight) {
    return botGuardInflight;
  }

  const promise = (async () => {
    let ytConfig: Record<string, unknown> | null = null;
    let challenge: ExtractedBotGuardChallenge | null = null;

    // 主路径：bgutils-js getChallenge({ useYouTubeAPI: true }) 直连 lightweight Create 接口
    try {
      const rawChallenge = await getChallenge({
        fetchFunction: youtubeFetch,
        requestKey: DEFAULT_ATTESTATION_REQUEST_KEY,
        useYouTubeAPI: true
      });
      challenge = extractBotGuardChallengeFields(rawChallenge);
    } catch {
      // Create 接口失败时回退首页 HTML ytcfg + window.ytAtN
    }

    // 兜底 1：抓取首页 ytcfg + window.ytAtN challenge
    if (!challenge) {
      try {
        const pageRes = await youtubeFetch('https://www.youtube.com', {
          headers: {
            accept: '*/*',
            'accept-language': 'en-US,en;q=0.7',
            'user-agent': USER_AGENT
          }
        });
        if (pageRes.ok) {
          const pageHtml = await pageRes.text();
          const ytCfgMatch = pageHtml.match(/ytcfg\.set\(({.+?})\);/s);
          if (ytCfgMatch?.[1]) {
            try {
              ytConfig = JSON.parse(ytCfgMatch[1]) as Record<string, unknown>;
            } catch {
              // ytcfg 解析失败时回退无 ytConfig 模式
            }
          }
          const ytAtNMatch = pageHtml.match(/window\.ytAtN\(\s*({[\s\S]*?})\s*\)/);
          if (ytAtNMatch?.[1]) {
            try {
              const parsed = parseLooseJSON(ytAtNMatch[1]) as { R?: { bgChallenge?: unknown } };
              challenge = extractBotGuardChallengeFields(parsed?.R?.bgChallenge);
            } catch {
              // ytAtN 解析失败时走 InnerTube getAttestationChallenge 兜底
            }
          }
        }
      } catch {
        // 首页抓取失败时走 InnerTube getAttestationChallenge 兜底
      }
    }

    // 兜底 2：InnerTube attestation challenge
    if (!challenge) {
      const yt = innertubeFallback ?? (await getInnertube());
      const challengeRes = await yt.getAttestationChallenge('ENGAGEMENT_TYPE_UNBOUND');
      challenge = extractBotGuardChallengeFields(challengeRes.bg_challenge);
    }
    if (!challenge) {
      throw new Error('未能获取有效的 BotGuard challenge');
    }

    let interpreterJavascript = challenge.interpreterJavascript;
    if (!interpreterJavascript) {
      if (!challenge.interpreterUrl) {
        throw new Error('BotGuard interpreter 脚本与地址均缺失');
      }
      const scriptUrl = challenge.interpreterUrl.startsWith('//')
        ? `https:${challenge.interpreterUrl}`
        : challenge.interpreterUrl;
      const scriptRes = await youtubeFetch(scriptUrl);
      if (!scriptRes.ok) {
        throw new Error(`下载 BotGuard 脚本失败：HTTP ${scriptRes.status}`);
      }
      interpreterJavascript = await scriptRes.text();
    }

    const { sessionId, botguardResponse } = await runBotGuardSnapshotInSandbox({
      interpreterHash: challenge.interpreterHash,
      interpreterJavascript,
      globalName: challenge.globalName,
      program: challenge.program,
      ytConfig
    });

    const itRes = await youtubeFetch(buildURL('GenerateIT', true), {
      method: 'POST',
      headers: getBgUtilsHeaders(),
      body: JSON.stringify([challenge.requestKey, botguardResponse])
    });
    if (!itRes.ok) {
      throw new Error(`WAA GenerateIT 请求失败：HTTP ${itRes.status}`);
    }
    const itJson = (await itRes.json()) as [string?, number?, number?, string?];
    const integrityTokenBase64 = itJson[0] ?? '';
    const fallbackToken = typeof itJson[3] === 'string' && itJson[3] ? itJson[3] : undefined;
    if (!integrityTokenBase64 && !fallbackToken) {
      throw new Error(`WAA GenerateIT 未返回可用 Token（payload=${JSON.stringify(itJson).slice(0, 120)}）`);
    }

    const ttlSec = typeof itJson[1] === 'number' && itJson[1] > 60 ? itJson[1] : DEFAULT_PO_TOKEN_TTL_MS / 1000;
    const ttlMs = Math.min(ttlSec * 1000, DEFAULT_PO_TOKEN_TTL_MS) - 60_000;
    const entry: CachedBotGuardMinter = {
      sessionId,
      integrityTokenBase64: integrityTokenBase64 || null,
      fallbackToken: integrityTokenBase64 ? undefined : fallbackToken,
      expiresAt: Date.now() + Math.max(60_000, ttlMs)
    };
    botGuardMinterCache = entry;
    return entry;
  })();

  botGuardInflight = promise;
  return promise.finally(() => {
    if (botGuardInflight === promise) {
      botGuardInflight = null;
    }
  });
}

export async function mintPoTokenForBinding(
  contentBinding: string,
  options?: { forceRefresh?: boolean; innertube?: Innertube }
): Promise<string | undefined> {
  const forceRefresh = options?.forceRefresh === true;
  if (forceRefresh) {
    mintedVideoPoTokenCache.delete(contentBinding);
  } else {
    const cached = mintedVideoPoTokenCache.get(contentBinding);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.token;
    }
  }

  try {
    const minter = await getOrCreateBotGuardMinter(forceRefresh, options?.innertube);
    const token = minter.integrityTokenBase64
      ? await mintWebPoTokenInSandbox({
          sessionId: minter.sessionId,
          integrityTokenBase64: minter.integrityTokenBase64,
          contentBinding
        })
      : minter.fallbackToken;
    if (!token) {
      return undefined;
    }
    mintedVideoPoTokenCache.set(contentBinding, {
      token,
      expiresAt: minter.expiresAt
    });
    return token;
  } catch (error) {
    if (error instanceof RemoteMediaError && error.code === 'sandbox_unavailable') {
      throw error;
    }
    console.warn(`[youtube] PO Token 生成降级失败：${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

export function invalidateBotGuardCache(videoId?: string): void {
  if (videoId) {
    mintedVideoPoTokenCache.delete(videoId);
  } else {
    mintedVideoPoTokenCache.clear();
    botGuardMinterCache = null;
    innertubePromise = null;
  }
}
