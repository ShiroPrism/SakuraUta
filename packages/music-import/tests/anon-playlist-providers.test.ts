/**
 * 两个匿名歌单provider 的**离线**行为测试（零网络）。
 *
 * 覆盖两类断言：
 * - **请求构造正确**（QQ 的加密体/签名、酷我的 secret 头与 cookie）；
 * - **失败显式抛错不吞成空结果**（ADR-0011）—— 这是本批的核心约束。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKuwoAnonClient, cookieValue, joinSetCookies, makeSecret } from '../src/providers/kuwo-anon.js';
import {
  createQqAnonClient,
  decryptRequest,
  decryptResponse,
  encryptRequest,
  zzcSign
} from '../src/providers/qq-anon.js';
import { ImportError } from '../src/types.js';

/** 最小 Response 替身。 */
function stubJson(ok: boolean, status: number, body: unknown): Response {
  const text = JSON.stringify(body);
  return {
    ok,
    status,
    headers: { getSetCookie: () => [] as string[] },
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
    text: async () => text
  } as unknown as Response;
}

/** Buffer → ArrayBuffer（`Response.arrayBuffer()` 的返回类型）。 */
function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

/** 按循环 XOR 加密（响应侧算法的逆运算，用于验证自反性）。 */
function encryptResponseForTest(plain: string): Buffer {
  const key = Buffer.from('7a3f8c1d5e9b2f0a6c4d7e8b1f3a5c9d0e2b6f4a81', 'hex');
  const input = Buffer.from(plain, 'utf8');
  const out = Buffer.allocUnsafe(input.length);
  for (let i = 0; i < input.length; i += 1) out[i] = input[i] ^ key[i % key.length];
  return out;
}

// ── QQ：加密与签名 ─────────────────────────────────────────────────────

test('QQ·zzcSign 产出 zzc… 的签名，且不含 undefined（越界守卫）', () => {
  const sig = zzcSign(JSON.stringify({ comm: {}, test: 1 }));
  assert.match(sig, /^zzc/);
  assert.equal(sig, sig.toLowerCase(), '签名须为小写');
  // ⚠️ `part1` 下标含 40，而 SHA1 hex 只有 40 字符（合法 0–39）⇒ 该位被守卫跳过。
  // 缺守卫时签名里会出现字面量 `undefined`（实测踩过）。这才是真正的不变量，
  // **不是**某个固定长度（base64 去特殊字符后长度随内容变化）。
  assert.equal(sig.includes('undefined'), false, '不得含越界产生的 undefined');
  assert.equal(/[^a-z0-9]/.test(sig), false, '只含小写字母与数字（zzc 前缀 + hex + base64）');
});

test('QQ·zzcSign 结构：zzc + part1 + base64段 + part2（实测总长 44）', () => {
  const sig = zzcSign(JSON.stringify({ a: 1 }));
  // part1 下标含越界的 40 被守卫跳过 ⇒ 7 字符；part2 为 8 字符。
  const part1 = sig.slice(3, 10);
  const part2 = sig.slice(-8);
  assert.equal(part1.length, 7, 'part1 应为 7 字符（8 个下标里 40 越界被跳过）');
  assert.equal(part2.length, 8, 'part2 应为 8 字符');
  // base64 段长度随内容变化（去掉了 `/+=`），故只断言它是纯 hex 字符集
  assert.equal(sig.length, 44, '实测总长 44（3+7+26+8）');
});

test('QQ·zzcSign 对同一输入稳定（签名本身不含随机量）', () => {
  const payload = JSON.stringify({ a: 1 });
  assert.equal(zzcSign(payload), zzcSign(payload));
});

test('QQ·ag-1 加密可解密还原（对称性自检，用 AES-GCM 解密而非 XOR）', () => {
  const plaintext = JSON.stringify({ hello: '世界' });
  const encrypted = encryptRequest(plaintext);
  // ⚠️ 必须用 AES-GCM 解密：响应解密用的循环 XOR 是**另一套**算法，
  // 拿它解 AES-GCM 密文只会得到乱码（实测踩过）。
  assert.equal(decryptRequest(encrypted), plaintext);
});

test('QQ·ag-1 每次加密结果不同（IV 随机）', () => {
  const p = JSON.stringify({ x: 1 });
  assert.notEqual(encryptRequest(p), encryptRequest(p));
});

test('QQ·响应解密是循环 XOR 且自反（异或两次还原）', () => {
  const original = 'plain-text-body';
  const encrypted = encryptResponseForTest(original);
  assert.equal(decryptResponse(encrypted), original);
  assert.equal(decryptResponse(encrypted), original, 'XOR 自反：解密两次结果一致');
});

test('QQ·匿名读歌单：请求含加密体与签名，解析出曲目（零凭据）', async () => {
  let capturedUrl = '';
  let capturedBody = '';
  let capturedCookie = '';
  const client = createQqAnonClient(async (input, init) => {
    capturedUrl = String(input);
    capturedBody = String(init?.body ?? '');
    capturedCookie = String((init?.headers as Record<string, string>)?.cookie ?? '');
    // ⚠️ 响应形状按**真网抓包**（网页端 `req_1..req_13` 批量请求）：
    // 顶层 `code` 是网关码，曲目在 `req_1.data` 下，**不在顶层 `data`**。
    // 最初 stub 把songlist 放顶层，导致离线全绿、真网全空。
    const payload = JSON.stringify({
      code: 0,
      req_1: {
        code: 0,
        data: {
          songlist: [
            {
              mid: '003dnuy00uuAj9',
              title: '奏 (かなで)',
              interval: 304,
              singer: [{ name: '飯田友子' }],
              album: { name: 'テストアルバム' }
            }
          ]
        }
      }
    });
    return {
      ok: true,
      status: 200,
      headers: { getSetCookie: () => [] },
      arrayBuffer: async () => toArrayBuffer(encryptResponseForTest(payload))
    } as unknown as Response;
  });

  const tracks = await client.playlistTracks('7014135887');
  assert.equal(capturedUrl.includes('encoding=ag-1'), true, 'URL 应带 encoding=ag-1');
  assert.match(capturedUrl, /sign=zzc/);
  assert.ok(capturedBody.length > 0, '请求体应非空（加密后 base64）');
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].id, '003dnuy00uuAj9');
  assert.equal(tracks[0].title, '奏 (かなで)');
  assert.deepEqual(tracks[0].artists, ['飯田友子']);
  assert.equal(tracks[0].durationMs, 304);
  // ⚠️ 必须置 playable=false，否则上层会直试原平台取到试听片段
  assert.equal(tracks[0].playable, false);
});

test('QQ·接口返回非 0 时显式抛 playlist_unavailable', async () => {
  const client = createQqAnonClient(async () => {
    // ⚠️ 顶层 `code` 是网关码（恒0），业务码在**请求节点内**（真网实测）。
    // ⚠️ 节点键名是 `req_1` 这类序号，不是模块名 —— 真实抓包（网页端 `req_1..req_13`）证实。
    const payload = JSON.stringify({ code: 0, req_1: { code: 500001, subcode: 860100001 } });
    return {
      ok: true,
      status: 200,
      headers: { getSetCookie: () => [] },
      arrayBuffer: async () => toArrayBuffer(encryptResponseForTest(payload))
    } as unknown as Response;
  });

  await assert.rejects(
    () => client.playlistTracks('123'),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.code, 'playlist_unavailable');
      return true;
    }
  );
});

test('QQ·网络失败显式抛 network（不吞成空结果）', async () => {
  const client = createQqAnonClient(async () => {
    throw new Error('ECONNRESET');
  });
  await assert.rejects(
    () => client.playlistTracks('123'),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.code, 'network');
      return true;
    }
  );
});

test('QQ·响应无法解密时显式抛 network（协议变更可见）', async () => {
  const client = createQqAnonClient(async () => {
    return {
      ok: true,
      status: 200,
      headers: { getSetCookie: () => [] },
      arrayBuffer: async () => new TextEncoder().encode('not-json-at-all').buffer
    } as unknown as Response;
  });
  await assert.rejects(
    () => client.playlistTracks('123'),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.code, 'network');
      return true;
    }
  );
});

// ── 酷我：secret 派生 ─────────────────────────────────────────────────

test('酷我·cookieValue 能取出指定 cookie（缺失返回 null）', () => {
  assert.equal(cookieValue('a=1; SECRET_XYZ=abc; b=2', 'SECRET_XYZ'), 'abc');
  assert.equal(cookieValue('a=1', 'SECRET_XYZ'), null);
});

test('酷我·joinSetCookies 去掉属性段', () => {
  assert.equal(joinSetCookies(['a=1; Path=/; HttpOnly', 'b=2; Path=/']), 'a=1; b=2');
});

test('酷我·makeSecret 产出 hex 且长度 = 2×输入长度 + 8，且每次不同（一次性令牌）', () => {
  const salt = 'Hm_Iuvt_cdb524f42f23cer9b268564v7y735ewrq2324';
  // ⚠️ 长度**不是固定 72**：算法对输入逐字符产出 2 位 hex，再追加 8 位 ⇒ `2n+8`。
  // 实测抓到 72 是因为那次的 csrf cookie 值恰好 32 字符。
  // 故此处断言**不变量**（公式 + 随机性），不锁魔数。
  for (const input of ['abc', 'tdBStj8dimGZHsJh4Gey3dZsabcdefg', 'x'.repeat(32)]) {
    const s1 = makeSecret(input, salt);
    const s2 = makeSecret(input, salt);
    assert.ok(s1);
    assert.match(s1 as string, /^[0-9a-f]+$/);
    assert.equal(
      (s1 as string).length,
      input.length * 2 + 8,
      `输入 ${input.length} 字符时长度应为 ${input.length * 2 + 8}`
    );
    assert.notEqual(s1, s2, 'secret 内含随机数 ⇒ 每次不同（这解释了「复用原值必然失败」）');
  }
});

test('酷我·makeSecret 对空输入返回 null（不静默产出垃圾）', () => {
  assert.equal(makeSecret('', 'Hm_Iuvt_cdb524f42f23cer9b268564v7y735ewrq2324'), null);
});

test('酷我·匿名读歌单：带 secret 头，解析出曲目（零登录凭据）', async () => {
  let capturedSecret = '';
  let capturedCookie = '';
  const client = createKuwoAnonClient(async (input, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (String(input).endsWith('/')) {
      // 站点下发 csrf cookie
      return {
        ok: true,
        status: 200,
        headers: {
          getSetCookie: () => ['Hm_Iuvt_cdb524f42f23cer9b268564v7y735ewrq2324=tdBStj8dimGZHsJh4Gey3dZsabcdefg; Path=/']
        },
        text: async () => ''
      } as unknown as Response;
    }
    capturedSecret = headers.secret ?? '';
    capturedCookie = headers.cookie ?? '';
    return stubJson(true, 200, {
      code: 200,
      curTime: 1791452419908,
      data: {
        name: '测试歌单',
        musicList: [{ rid: 460799039, name: '沧海一声笑', artist: '许冠杰', album: '宝丽金', duration: 177 }]
      }
    });
  });

  const tracks = await client.playlistTracks('3671486485');
  assert.match(capturedSecret, /^[0-9a-f]+$/, '请求应带 hex secret 头');
  assert.match(capturedCookie, /Hm_Iuvt_cdb524f42f23cer9b268564v7y735ewrq2324=/);
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].id, '460799039');
  assert.equal(tracks[0].title, '沧海一声笑');
  assert.deepEqual(tracks[0].artists, ['许冠杰']);
  assert.equal(tracks[0].durationMs, 177000, '酷我 duration 是秒⇒ 归一为毫秒');
  assert.equal(tracks[0].playable, false);
});

test('酷我·站点未下发 csrf 时显式抛 playlist_unavailable（不静默返回空）', async () => {
  const client = createKuwoAnonClient(async () => {
    return {
      ok: true,
      status: 200,
      headers: { getSetCookie: () => ['other=1; Path=/'] },
      text: async () => ''
    } as unknown as Response;
  });
  await assert.rejects(
    () => client.playlistTracks('123'),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.code, 'playlist_unavailable');
      return true;
    }
  );
});

test('酷我·接口返回 success=false 时显式抛 playlist_unavailable', async () => {
  const client = createKuwoAnonClient(async (input) => {
    if (String(input).endsWith('/')) {
      return {
        ok: true,
        status: 200,
        headers: {
          getSetCookie: () => ['Hm_Iuvt_cdb524f42f23cer9b268564v7y735ewrq2324=abc123; Path=/']
        },
        text: async () => ''
      } as unknown as Response;
    }
    return stubJson(true, 200, { code: 500001, msg: 'The request is illegal!' });
  });

  await assert.rejects(
    () => client.playlistTracks('123'),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.code, 'playlist_unavailable');
      assert.match(error.message, /illegal/);
      return true;
    }
  );
});
