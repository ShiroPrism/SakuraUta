/**
 * 探针：网易云账号连接的最小端点集（Trellis `10-16-netease-account-login` 批 0）。
 *
 * 目的（裁决三件事，结论回写 design.md D6 表）：
 *  1. **eapi 自实现是否可用**：复刻 `@meting/core` 的 netease eapi 请求形状
 *     （AES-128-ECB(`e82ckenh8dichen8`) + md5 摘要，路径 `/api/`→`/eapi/`），
 *     用 `login/qrcode/unikey` 做最小验证。
 *  2. **端点加密选型**：`account/get` 与 `user/playlist` 分别用 eapi 与 weapi 各打一次，
 *     据返回码决定「只用 eapi」还是「weapi 按需」。
 *  3. **登录态的播放地址行为（A/B 方案）**：带 `--cookie` 时测
 *     v0 `/api/song/enhance/player/url`（A，meting 现用端点）与
 *     v1 `/api/song/enhance/player/url/v1`（B，SPlayer 用端点）——
 *     重点看 `freeTrialInfo` 是否存在、完整 vs 试听。
 *
 * 用法：
 *   node scripts/probe-netease-auth.mjs                       # 无凭据组
 *   node scripts/probe-netease-auth.mjs --cookie "<cookie>" [--uid <uid>] [--song <id>]
 * 入口：pnpm probe:netease-auth
 *
 * 纪律：
 * - **永不打印 cookie 值**；set-cookie 只打印字段名；播放直链只打印 host。
 * - 一次性探针；协议腐烂时复跑本脚本即可判定「哪一段断了」（与 probe:qq-playlist 同定位）。
 * - eapi/weapi 是网易云 web/客户端请求的**公开协议形状**（scmp 派生），
 *   参考广泛存在的公开实现（如 NeteaseCloudMusicApi，MIT）；此处为自实现复刻，
 *   不引入第三方代码。
 */
import crypto from 'node:crypto';

// ---------------- args ----------------
function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const USER_COOKIE = argValue('--cookie') || '';
const FORCED_UID = argValue('--uid');
const FORCED_SONG = argValue('--song');

// ---------------- constants（与 @meting/core 的 netease provider 对齐） ----------------
const DOMAIN = 'https://music.163.com';
const EAPI_KEY = 'e82ckenh8dichen8';
const UA_ANDROID =
  'Mozilla/5.0 (Linux; Android 11; M2007J3SC Build/RKQ1.200826.002; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/77.0.3865.120 MQQBrowser/6.2 TBS/045714 Mobile Safari/537.36 NeteaseMusic/8.7.01';
const UA_WEB =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const W_PRESET_KEY = '0CoJUm6Qyw8W8jud';
const W_IV = '0102030405060708';
const W_RAND_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const W_RSA_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB
-----END PUBLIC KEY-----`;

// ---------------- helpers ----------------
function deviceId() {
  return crypto.randomBytes(16).toString('hex').toUpperCase();
}
function androidCookie() {
  const t = Date.now().toString();
  const rnd = Math.floor(1000 * Math.random())
    .toString()
    .padStart(4, '0');
  return `osver=android; appver=8.7.01; os=android; deviceId=${deviceId()}; channel=netease; requestId=${t}_${rnd}; __remember_me=true`;
}
/** 默认设备 cookie + 用户 cookie（用户值优先，重复键由服务端按后出现者解释）。 */
function mergedCookie() {
  const base = androidCookie();
  return USER_COOKIE ? `${base}; ${USER_COOKIE}` : base;
}
function md5Hex(text) {
  return crypto.createHash('md5').update(text).digest('hex');
}
function csrfFromCookie(cookie) {
  const m = cookie.match(/(?:^|;\s*)__csrf=([^;]+)/);
  return m ? m[1] : '';
}

/** eapi：与 @meting/core 的 `eapiEncrypt` 同形状。 */
function eapiBody(path, data) {
  const text = JSON.stringify(data);
  const digestSource = `nobody${path}use${text}md5forencrypt`;
  const message = `${path}-36cd479b6b5-${text}-36cd479b6b5-${md5Hex(digestSource)}`;
  const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from(EAPI_KEY, 'utf8'), null);
  cipher.setAutoPadding(true);
  let hex = cipher.update(message, 'utf8', 'hex');
  hex += cipher.final('hex');
  return { url: DOMAIN + path.replace('/api/', '/eapi/'), params: hex.toUpperCase() };
}

function aesB64(text, key) {
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(key), Buffer.from(W_IV));
  return Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]).toString('base64');
}
/** weapi：AES-CBC 两次 + RSA 加密随机密钥（公开协议形状）。 */
function weapiBody(data) {
  const text = JSON.stringify(data);
  const secret = Array.from({ length: 16 }, () => W_RAND_CHARS[crypto.randomInt(W_RAND_CHARS.length)]).join('');
  const params = aesB64(aesB64(text, W_PRESET_KEY), secret);
  const encSecKey = crypto
    .publicEncrypt(
      { key: W_RSA_PUBLIC_KEY, padding: crypto.constants.RSA_PKCS1_PADDING },
      Buffer.from(secret.split('').reverse().join(''))
    )
    .toString('hex');
  return { params, encSecKey };
}

async function post(url, body, headers) {
  const search = new URLSearchParams(body).toString();
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: search,
    redirect: 'follow',
    signal: AbortSignal.timeout(15000)
  });
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const cookieNames = setCookie.map((raw) => raw.split('=')[0].trim()).filter(Boolean);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // 非 JSON：保留前 160 字供诊断
  }
  return { http: res.status, json, textHead: json ? '' : text.slice(0, 160), cookieNames };
}

function callEapi(path, data) {
  const { url, params } = eapiBody(path, data);
  return post(
    url,
    { params },
    {
      Referer: 'music.163.com',
      Cookie: mergedCookie(),
      'User-Agent': UA_ANDROID,
      Accept: '*/*',
      'Accept-Language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7',
      Connection: 'keep-alive',
      'Content-Type': 'application/x-www-form-urlencoded'
    }
  );
}

function callWeapi(path, data) {
  const body = { ...data, csrf_token: csrfFromCookie(USER_COOKIE) };
  const { params, encSecKey } = weapiBody(body);
  return post(
    `${DOMAIN}/weapi/${path.slice(5)}`,
    { params, encSecKey },
    {
      Referer: 'https://music.163.com',
      'User-Agent': UA_WEB,
      Cookie: mergedCookie(),
      'Content-Type': 'application/x-www-form-urlencoded'
    }
  );
}

// ---------------- output ----------------
let failures = 0;
function ok(msg) {
  console.log(`[OK]   ${msg}`);
}
function bad(msg) {
  failures += 1;
  console.log(`[FAIL] ${msg}`);
}
function info(msg) {
  console.log(`[info] ${msg}`);
}
function codeOf(r) {
  return r.json && typeof r.json.code !== 'undefined' ? r.json.code : `http=${r.http}`;
}
function redactUrl(url) {
  try {
    return new URL(url).host;
  } catch {
    return '(unparsable)';
  }
}

// ---------------- groups ----------------
async function groupAnonymous() {
  console.log('\n=== 无凭据组 ===');

  // 1) unikey（eapi 自实现的最小验证）
  const unikeyRes = await callEapi('/api/login/qrcode/unikey', { type: 3 });
  const unikey = unikeyRes.json?.unikey;
  if (codeOf(unikeyRes) === 200 && typeof unikey === 'string' && unikey.length > 0) {
    ok(`unikey(eapi) 可用：code=200, unikey 长度=${unikey.length}`);
    console.log(`[info] 二维码内容形如 https://music.163.com/login?codekey=<unikey>`);
  } else {
    bad(`unikey(eapi) 失败：code=${codeOf(unikeyRes)}${unikeyRes.textHead ? ` head=${unikeyRes.textHead}` : ''}`);
  }

  // 2) qr-check 一次（不扫码，期望 801/800）
  if (unikey) {
    const check = await callEapi('/api/login/qrcode/client/login', { key: unikey, type: 3 });
    const c = codeOf(check);
    if (c === 801 || c === 800) {
      ok(`qr-check(eapi) 可用：code=${c}（801=待扫码 / 800=已过期）`);
    } else {
      bad(`qr-check(eapi) 异常：code=${c}${check.textHead ? ` head=${check.textHead}` : ''}`);
    }
  }

  // 3) account/get：eapi vs weapi 对照（决定端点加密选型）
  const accEapi = await callEapi('/api/w/nuser/account/get', {});
  info(
    `account/get eapi: code=${codeOf(accEapi)} account=${accEapi.json?.account ? '有' : '无'} profile=${accEapi.json?.profile ? '有' : '无'}`
  );
  const accWeapi = await callWeapi('/api/w/nuser/account/get', {});
  info(
    `account/get weapi: code=${codeOf(accWeapi)} account=${accWeapi.json?.account ? '有' : '无'} profile=${accWeapi.json?.profile ? '有' : '无'}`
  );
  if (codeOf(accEapi) === 200 || codeOf(accWeapi) === 200) {
    ok(`account/get 至少一条通道可用（eapi=${codeOf(accEapi)}, weapi=${codeOf(accWeapi)}）`);
  } else {
    bad(`account/get 两条通道都失败（eapi=${codeOf(accEapi)}, weapi=${codeOf(accWeapi)}）`);
  }

  // 4) token/refresh（无凭据：期望非 200 或明确错误）
  const refresh = await callEapi('/api/login/token/refresh', {});
  info(`token/refresh eapi（无凭据）: code=${codeOf(refresh)} set-cookie=[${refresh.cookieNames.join(',')}]`);
}

async function groupCredentialed() {
  console.log('\n=== 有凭据组（--cookie） ===');
  info('cookie 值不打印；以下仅打印字段名/数量/结构。');

  // 1) account/get（两通道都打，决定性证据）
  const accEapi = await callEapi('/api/w/nuser/account/get', {});
  const accWeapi = await callWeapi('/api/w/nuser/account/get', {});
  for (const [label, r] of [
    ['eapi', accEapi],
    ['weapi', accWeapi]
  ]) {
    const j = r.json || {};
    const profile = j.profile || j.data?.profile;
    const account = j.account || j.data?.account;
    info(
      `account/get ${label}: code=${codeOf(r)} anonimous=${String(account?.anonimous)} ` +
        `nickname=${profile?.nickname ? '有' : '无'} vipType=${profile?.vipType ?? '-'} userId=${profile?.userId ?? '-'}`
    );
  }
  const profile =
    accWeapi.json?.profile || accEapi.json?.profile || accWeapi.json?.data?.profile || accEapi.json?.data?.profile;
  const uid = FORCED_UID || profile?.userId;
  if (!uid) {
    bad('未取到 uid（profile 缺失）——后续逐曲端点跳过');
    return;
  }
  info(`使用 uid=${uid}`);

  // 2) user/playlist：eapi vs weapi
  const listEapi = await callEapi('/api/user/playlist', { uid, limit: 100, offset: 0, includeVideo: true });
  const listWeapi = await callWeapi('/api/user/playlist', { uid, limit: 100, offset: 0, includeVideo: true });
  for (const [label, r] of [
    ['eapi', listEapi],
    ['weapi', listWeapi]
  ]) {
    const items = Array.isArray(r.json?.playlist) ? r.json.playlist : null;
    info(`user/playlist ${label}: code=${codeOf(r)} count=${items ? items.length : 'n/a'}`);
    if (items && items.length > 0) {
      for (const p of items.slice(0, 3)) {
        info(`  · [${p.subscribed ? '收藏' : '创建'}] ${p.id} ${p.name} (${p.trackCount} 首)`);
      }
    }
  }

  // 3) like/get（eapi）
  const likeRes = await callEapi('/api/song/like/get', { uid });
  const ids = Array.isArray(likeRes.json?.ids) ? likeRes.json.ids : null;
  info(`like/get eapi: code=${codeOf(likeRes)} ids=${ids ? ids.length : 'n/a'}`);
  if (ids && ids.length > 0) {
    info(`  · 前 3 个 id：${ids.slice(0, 3).join(', ')}`);
  }

  // 4) song/detail 批量（eapi）
  const sampleIds = (FORCED_SONG ? [FORCED_SONG] : []).concat((ids || []).slice(0, 2).map(String)).slice(0, 3);
  if (sampleIds.length > 0) {
    const detail = await callEapi('/api/v3/song/detail', {
      c: JSON.stringify(sampleIds.map((id) => ({ id: Number(id), v: 0 })))
    });
    const songs = detail.json?.songs;
    info(`song/detail eapi: code=${codeOf(detail)} songs=${Array.isArray(songs) ? songs.length : 'n/a'}`);
    if (Array.isArray(songs)) {
      for (const s of songs.slice(0, 3)) {
        info(`  · ${s.id} ${s.name} fee=${s.fee} dt=${s.dt} al=${s.al?.name ?? '-'}`);
      }
    }
  }

  // 5) 播放地址 A/B 对照（A=v0 现端点；B=v1）
  const songId = FORCED_SONG || (ids && ids[0] ? String(ids[0]) : undefined);
  if (!songId) {
    info('无 --song 且无 like ids：跳过播放地址 A/B 对照');
    return;
  }
  info(`播放地址对照曲目：${songId}`);

  const v0 = await callEapi('/api/song/enhance/player/url', { ids: [songId], br: 320000 });
  const d0 = v0.json?.data?.[0];
  if (d0) {
    info(
      `A(v0/eapi): code=${codeOf(v0)} url=${d0.url ? `有(${redactUrl(d0.url)})` : '无'} size=${d0.size ?? '-'} br=${d0.br ?? '-'} fee=${d0.fee ?? '-'} freeTrialInfo=${d0.freeTrialInfo ? JSON.stringify(d0.freeTrialInfo) : 'null'}`
    );
  } else {
    info(`A(v0/eapi): code=${codeOf(v0)} data 缺失${v0.textHead ? ` head=${v0.textHead}` : ''}`);
  }

  const v1 = await callEapi('/api/song/enhance/player/url/v1', {
    ids: `[${songId}]`,
    level: 'exhigh',
    encodeType: 'flac'
  });
  const d1 = v1.json?.data?.[0];
  if (d1) {
    info(
      `B(v1/eapi): code=${codeOf(v1)} url=${d1.url ? `有(${redactUrl(d1.url)})` : '无'} size=${d1.size ?? '-'} br=${d1.br ?? '-'} level=${d1.level ?? '-'} fee=${d1.fee ?? '-'} freeTrialInfo=${d1.freeTrialInfo ? JSON.stringify(d1.freeTrialInfo) : 'null'}`
    );
  } else {
    info(`B(v1/eapi): code=${codeOf(v1)} data 缺失${v1.textHead ? ` head=${v1.textHead}` : ''}`);
  }

  const verdict = (label, d) => {
    if (!d) return `${label}: 无 data`;
    if (!d.url) return `${label}: 无直链（无权限/下架）`;
    if (d.freeTrialInfo) return `${label}: 试听片段`;
    return `${label}: 疑似完整（size=${d.size ?? '-'}）`;
  };
  ok(`播放地址裁决 → ${verdict('A(v0)', d0)}；${verdict('B(v1)', d1)}`);
}

// ---------------- main ----------------
console.log('网易云账号连接探针（批 0）— 不打印任何 cookie 值');
if (USER_COOKIE) {
  await groupCredentialed();
} else {
  await groupAnonymous();
  console.log(
    '\n[提示] 有凭据组（登录态/歌单/播放地址 A/B）需传 --cookie；建议在批 1 的登录链路跑通后用真实会话复跑。'
  );
}
console.log(`\n== 完成：${failures} 个核心检查失败 ==`);
process.exitCode = failures > 0 ? 1 : 0;
