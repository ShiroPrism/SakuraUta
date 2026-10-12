/**
 * 一次性探针：QQ 音乐「plain 通道」（`_webcgikey` 查询参数 + 小程序 UA + 明文 JSON 体）
 * 能否匿名读歌单。
 *
 * 背景：加密通道（`ag-1`）匿名读歌单被服务端拒（`code=10006`，ADR-0044 修订记录）。
 * 参考项目 `Anomi-oo/wow-origin`（MIT，2026-10 仍活跃）的 request.js 存在第二条
 * 「plain」传输：body 明文、`_webcgikey=<method>`、iPhone miniProgram UA、
 * 且 cookie 在有 `uin+qm_keyst` 时才附加（匿名时可无 cookie）。
 *
 * 本探针对比两条通道 + 两种 comm 形态的返回码，判定 10006 是「协议问题」还是
 * 「服务端对匿名歌单读取的策略封锁」。
 *
 * 用法：node scripts/probe-qq-plain-playlist.mjs [disstid]（入口：pnpm probe:qq-playlist）
 *
 * 保留用途：QQ 当前「冻结保留」（ADR-0044 决策 1 / 修订记录 #2）。**复查触发 = 风控放开
 * 或社区出现匿名方案**时复跑本探针即可判定：五通道全 `10006` 且搜索 `code=0` = 仍被封锁。
 */
import crypto from 'node:crypto';

const DISSTID = process.argv[2] || '7014135887';

const REQUEST_KEY = Buffer.from('bd305f10d0ff74b6ef54dab835b5e1cf', 'hex');
const RESPONSE_KEY = Buffer.from('7a3f8c1d5e9b2f0a6c4d7e8b1f3a5c9d0e2b6f4a81', 'hex');
const IV_LEN = 12;
const SIGN_P1 = [23, 14, 6, 36, 16, 40, 7, 19];
const SIGN_P2 = [16, 1, 32, 12, 19, 27, 8, 5];
const SCRAMBLE = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179];

function zzcSign(payload) {
  const hash = crypto.createHash('sha1').update(payload).digest('hex').toUpperCase();
  let part1 = '';
  for (const i of SIGN_P1) if (i < 40) part1 += hash[i];
  let part2 = '';
  for (const i of SIGN_P2) if (i < 40) part2 += hash[i];
  const scrambled = Buffer.allocUnsafe(20);
  for (let i = 0; i < 20; i += 1) {
    scrambled[i] = Number.parseInt(hash.slice(i * 2, i * 2 + 2), 16) ^ SCRAMBLE[i];
  }
  return `zzc${part1}${scrambled.toString('base64').replace(/[/+=]/g, '')}${part2}`.toLowerCase();
}

function encryptRequest(plaintext) {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-128-gcm', REQUEST_KEY, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, ct, cipher.getAuthTag()]).toString('base64');
}

function decryptResponse(data) {
  const out = Buffer.allocUnsafe(data.length);
  for (let i = 0; i < data.length; i += 1) out[i] = data[i] ^ RESPONSE_KEY[i % RESPONSE_KEY.length];
  return out.toString('utf8');
}

function hash33(text, seed = 5381) {
  let n = seed;
  for (let i = 0; i < text.length; i += 1) n += (n << 5) + text.charCodeAt(i);
  return n & 0x7fffffff;
}

function buildComm({ uin, gtk }) {
  return {
    ct: 24,
    cv: 4747474,
    uin,
    format: 'json',
    inCharset: 'utf-8',
    outCharset: 'utf-8',
    notice: 0,
    platform: 'yqq.json',
    needNewCode: 1,
    g_tk_new_20200303: gtk,
    g_tk: gtk
  };
}

async function call({ nodeKey, module, method, param, transport, comm, webCgiKey, cookie }) {
  const body = {};
  body[nodeKey] = { module, method, param };
  const json = JSON.stringify({ comm, ...body });
  const sign = zzcSign(json);
  const plain = transport === 'plain';
  const url = plain
    ? `https://u6.y.qq.com/cgi-bin/musics.fcg?_webcgikey=${encodeURIComponent(webCgiKey ?? method)}&_=${Date.now()}&sign=${sign}`
    : `https://u6.y.qq.com/cgi-bin/musics.fcg?_=${Date.now()}&encoding=ag-1&sign=${sign}`;
  const headers = plain
    ? {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        'user-agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) MicroMessenger/8.0 miniProgram'
      }
    : {
        'content-type': 'text/plain',
        origin: 'https://y.qq.com',
        referer: 'https://y.qq.com/',
        accept: 'application/octet-stream',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/146.0.0.0'
      };
  if (cookie) headers.cookie = cookie;
  const payload = plain ? json : encryptRequest(json);
  const res = await fetch(url, { method: 'POST', headers, body: payload });
  const buf = Buffer.from(await res.arrayBuffer());
  let text;
  try {
    text = plain ? buf.toString('utf8') : decryptResponse(buf);
  } catch {
    text = '';
  }
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* 非 JSON（多半是拒绝响应） */
  }
  return { status: res.status, len: buf.length, text, parsed };
}

function summarize(label, r) {
  const p = r.parsed;
  let nodeInfo = '';
  if (p) {
    for (const key of ['req_0', 'req_1', 'req_2']) {
      if (p[key]) nodeInfo += ` ${key}: code=${p[key].code} subcode=${p[key].subcode ?? '-'}`;
    }
  }
  const songlist = p?.req_0?.data?.songlist ?? p?.req_1?.data?.songlist;
  const n = Array.isArray(songlist) ? songlist.length : 'n/a';
  const first = Array.isArray(songlist) && songlist[0]?.title ? songlist[0].title : '';
  console.log(`\n[${label}] HTTP ${r.status} len=${r.len}`);
  console.log(`  top.code=${p?.code ?? 'n/a'}${nodeInfo}`);
  console.log(`  songlist=${n}${first ? ' 首曲=' + first : ''}`);
  if (!p) console.log(`  非JSON前160字节: ${JSON.stringify(r.text.slice(0, 160))}`);
}

const MODULE = 'music.srfDissInfo.aiDissInfo';
const METHOD = 'uniform_get_Dissinfo';
const PARAM = (id) => ({ song_begin: 0, song_num: 100, disstid: id, ctx: 1 });

// A. 基线：现仓加密通道形态（已知会被 10006 拒）
summarize(
  'A 加密通道·现仓形态',
  await call({
    nodeKey: 'req_1',
    module: MODULE,
    method: METHOD,
    param: PARAM(DISSTID),
    transport: 'ag-1',
    comm: buildComm({ uin: '', gtk: hash33('') }),
    cookie: 'login_type=1; tmeLoginType=2'
  })
);

// B. 加密通道·wow-origin 形态（req_0 / uin=0 / g_tk=1083888122 / 无 cookie）
summarize(
  'B 加密通道·wow-origin形态',
  await call({
    nodeKey: 'req_0',
    module: MODULE,
    method: METHOD,
    param: PARAM(DISSTID),
    transport: 'ag-1',
    comm: buildComm({ uin: 0, gtk: 1083888122 })
  })
);

// C. plain 通道·wow-origin 形态（req_0 / uin=0 / _webcgikey=method / 无 cookie）
summarize(
  'C plain·wow-origin形态(req_0)',
  await call({
    nodeKey: 'req_0',
    module: MODULE,
    method: METHOD,
    param: PARAM(DISSTID),
    transport: 'plain',
    comm: buildComm({ uin: 0, gtk: 1083888122 }),
    webCgiKey: METHOD
  })
);

// D. plain 通道·req_1 + 现仓 comm
summarize(
  'D plain·req_1+现仓comm',
  await call({
    nodeKey: 'req_1',
    module: MODULE,
    method: METHOD,
    param: PARAM(DISSTID),
    transport: 'plain',
    comm: buildComm({ uin: '', gtk: hash33('') }),
    webCgiKey: METHOD
  })
);

// E. plain 通道·webCgiKey 用 module 名
summarize(
  'E plain·webCgiKey=module名',
  await call({
    nodeKey: 'req_1',
    module: MODULE,
    method: METHOD,
    param: PARAM(DISSTID),
    transport: 'plain',
    comm: buildComm({ uin: '', gtk: hash33('') }),
    webCgiKey: MODULE
  })
);

// F. 判别对照：加密通道·匿名搜索（已知匿名可用，用于区分「歌单被策略封锁」与「本机环境被风控」）
summarize(
  'F 加密通道·匿名搜索（对照）',
  await call({
    nodeKey: 'req_1',
    module: 'music.search.SearchCgiService',
    method: 'DoSearchForQQMusicDesktop',
    param: { query: '夜に駆ける', num_per_page: 5, page_num: 1, search_type: 0 },
    transport: 'ag-1',
    comm: buildComm({ uin: '', gtk: hash33('') }),
    cookie: 'login_type=1; tmeLoginType=2'
  })
);
