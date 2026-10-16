/**
 * 会话客户端（`providers/netease-session.ts`）的离线用例：stub fetch，零网络。
 *
 * 覆盖：eapi 编码自洽（可解密回原文）、QR 四态与 cookie 合并、登录态形状（含 `anonimous` 壳）、
 * 续期判定、登出、个人歌单 / 喜欢 / 批量详情、错误映射（session_invalid / network / protocol）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { NeteaseSessionError, createNeteaseSessionClient } from '../src/providers/netease-session.js';

// ── 工具：解出 eapi body，验证编码自洽 ──────────────────────────────────────────

interface DecodedRequest {
  path: string;
  data: Record<string, unknown>;
  digestOk: boolean;
  cookieHeader: string;
}

const EAPI_KEY = 'e82ckenh8dichen8';

function decodeEapi(params: string): DecodedRequest {
  const decipher = crypto.createDecipheriv('aes-128-ecb', Buffer.from(EAPI_KEY, 'utf8'), null);
  decipher.setAutoPadding(true);
  let text = decipher.update(Buffer.from(params, 'hex')).toString('utf8');
  text += decipher.final('utf8');
  const [path, dataText, digest] = text.split('-36cd479b6b5-');
  const expected = crypto.createHash('md5').update(`nobody${path}use${dataText}md5forencrypt`).digest('hex');
  return {
    path: path ?? '',
    data: JSON.parse(dataText ?? '{}') as Record<string, unknown>,
    digestOk: digest === expected,
    cookieHeader: ''
  };
}

function jsonResponse(body: unknown, setCookies: string[] = []): Response {
  return {
    headers: { getSetCookie: () => setCookies },
    text: async () => JSON.stringify(body)
  } as unknown as Response;
}

function createStub(handler: (decoded: DecodedRequest) => Response | Promise<Response>) {
  const calls: DecodedRequest[] = [];
  const fetchImpl = (async (_url: string, init: { headers: Record<string, string>; body: string }) => {
    const params = new URLSearchParams(init.body).get('params') ?? '';
    const decoded = decodeEapi(params);
    decoded.cookieHeader = init.headers.Cookie ?? '';
    calls.push(decoded);
    return handler(decoded);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

// ── 用例 ─────────────────────────────────────────────────────────────────────

test('qrCreate：eapi 编码自洽（可解密回原路径与参数）并返回 unikey', async () => {
  const { fetchImpl, calls } = createStub(() => jsonResponse({ code: 200, unikey: 'KEY-1234567890' }));
  const client = createNeteaseSessionClient({ fetch: fetchImpl });

  const key = await client.qrCreate();
  assert.equal(key, 'KEY-1234567890');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/login/qrcode/unikey');
  assert.equal(calls[0].data.type, 3);
  assert.equal(calls[0].digestOk, true, 'eapi 摘要必须与协议一致（md5(nobody…use…md5forencrypt)）');
  assert.match(calls[0].cookieHeader, /deviceId=[0-9A-F]{32}/, '默认设备 Cookie 必须带上');
});

test('qrCreate：服务端拒绝（code 非 200）→ protocol 错误', async () => {
  const { fetchImpl } = createStub(() => jsonResponse({ code: 400 }));
  const client = createNeteaseSessionClient({ fetch: fetchImpl });
  await assert.rejects(
    () => client.qrCreate(),
    (error: unknown) => {
      assert.ok(error instanceof NeteaseSessionError);
      assert.equal(error.code, 'protocol');
      return true;
    }
  );
});

test('qrCheck：801 待扫码 / 803 成功时合并 set-cookie 并返回完整会话', async () => {
  const { fetchImpl } = createStub((decoded) => {
    const key = decoded.data.key;
    if (key === 'WAITING') {
      return jsonResponse({ code: 801 });
    }
    return jsonResponse({ code: 803, message: '授权登陆成功' }, [
      'MUSIC_U=USER-TOKEN; Path=/; HttpOnly',
      '__csrf=CSRF-TOKEN; Path=/',
      'NMTID=NM-1; Path=/'
    ]);
  });
  const client = createNeteaseSessionClient({ fetch: fetchImpl });

  const waiting = await client.qrCheck('WAITING');
  assert.equal(waiting.status, 801);
  assert.equal(waiting.cookie, undefined);

  const done = await client.qrCheck('CONFIRM');
  assert.equal(done.status, 803);
  assert.ok(done.cookie);
  assert.match(done.cookie as string, /MUSIC_U=USER-TOKEN/);
  assert.match(done.cookie as string, /__csrf=CSRF-TOKEN/);
  assert.equal(client.getCookie(), done.cookie, '803 后客户端自身的会话即最新值');
});

test('account：已登录形状 → 返回 uid/昵称/会员；anonimous 壳按未登录处理', async () => {
  let mode: 'ok' | 'anon' | 'empty' = 'ok';
  const { fetchImpl } = createStub(() => {
    if (mode === 'ok') {
      return jsonResponse({
        code: 200,
        account: { id: 42 },
        profile: { userId: 42, nickname: '昵称', avatarUrl: 'https://img', vipType: 11 }
      });
    }
    if (mode === 'anon') {
      return jsonResponse({ code: 200, account: { id: 0, anonimous: true }, profile: { userId: 0 } });
    }
    return jsonResponse({ code: 200, account: null, profile: null });
  });
  const client = createNeteaseSessionClient({ fetch: fetchImpl });

  const info = await client.account();
  assert.deepEqual(info, { uid: '42', nickname: '昵称', avatarUrl: 'https://img', vipType: 11 });

  mode = 'anon';
  assert.equal(await client.account(), null);

  mode = 'empty';
  assert.equal(await client.account(), null);
});

test('account：code=301 → session_invalid（供失效识别）', async () => {
  const { fetchImpl } = createStub(() => jsonResponse({ code: 301, msg: '需要登录' }));
  const client = createNeteaseSessionClient({ fetch: fetchImpl });
  await assert.rejects(
    () => client.account(),
    (error: unknown) => {
      assert.ok(error instanceof NeteaseSessionError);
      assert.equal(error.code, 'session_invalid');
      return true;
    }
  );
});

test('refresh：仅当本次 set-cookie 带 MUSIC_U 才判 refreshed', async () => {
  let withMusicU = true;
  const { fetchImpl } = createStub(() =>
    jsonResponse({ code: 200 }, withMusicU ? ['MUSIC_U=NEW-TOKEN; Path=/'] : ['NMTID=NM-2; Path=/'])
  );
  const client = createNeteaseSessionClient({ fetch: fetchImpl });

  assert.deepEqual(await client.refresh(), { refreshed: true });
  withMusicU = false;
  assert.deepEqual(await client.refresh(), { refreshed: false });
});

test('logout：服务端登出后清空本地会话', async () => {
  const { fetchImpl, calls } = createStub(() => jsonResponse({ code: 200 }));
  const client = createNeteaseSessionClient({ fetch: fetchImpl });
  client.setCookie('MUSIC_U=STALE');

  await client.logout();
  assert.equal(client.getCookie(), null);
  assert.equal(calls.at(-1)?.path, '/api/logout');
});

test('userPlaylists：映射 subscribed / 封面 / 数量', async () => {
  const { fetchImpl, calls } = createStub(() =>
    jsonResponse({
      code: 200,
      playlist: [
        { id: 1, name: '我创建的', trackCount: 3, coverImgUrl: 'https://c1', subscribed: false },
        { id: 2, name: '收藏的', trackCount: 5, coverImgUrl: 'https://c2', subscribed: true }
      ]
    })
  );
  const client = createNeteaseSessionClient({ fetch: fetchImpl });
  client.setCookie('MUSIC_U=X');

  const list = await client.userPlaylists('42');
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], { id: '1', name: '我创建的', coverUrl: 'https://c1', trackCount: 3, subscribed: false });
  assert.equal(list[1].subscribed, true);
  assert.equal(calls[0].data.uid, '42');
  assert.match(calls[0].cookieHeader, /MUSIC_U=X/, '会话 cookie 必须随请求携带');
});

test('likedIds：返回字符串 id 列表', async () => {
  const { fetchImpl } = createStub(() => jsonResponse({ code: 200, ids: [111, 222, 333] }));
  const client = createNeteaseSessionClient({ fetch: fetchImpl });
  assert.deepEqual(await client.likedIds('42'), ['111', '222', '333']);
});

test('songDetails：字段映射 + 按入参顺序回填', async () => {
  const { fetchImpl, calls } = createStub(() =>
    jsonResponse({
      code: 200,
      songs: [
        {
          id: 222,
          name: '第二首',
          ar: [{ name: '乙' }],
          al: { name: '专辑B', picUrl: 'https://p1.music.126.net/abc/1099511.jpg' },
          dt: 200000,
          fee: 1
        },
        {
          id: 111,
          name: '第一首',
          ar: [{ name: '甲' }, { name: '甲2' }],
          al: { name: '专辑A', pic_str: '999' },
          dt: 180000,
          fee: 0
        }
      ]
    })
  );
  const client = createNeteaseSessionClient({ fetch: fetchImpl });

  const tracks = await client.songDetails(['111', '222']);
  assert.equal(tracks.length, 2);
  assert.equal(tracks[0].id, '111', '必须按入参顺序回填（likelist 的顺序 = 用户红心顺序）');
  assert.equal(tracks[0].title, '第一首');
  assert.deepEqual(tracks[0].artists, ['甲', '甲2']);
  assert.equal(tracks[0].picId, '999');
  assert.equal(tracks[0].playable, true);
  assert.equal(tracks[0].durationMs, 180000);
  assert.equal(tracks[1].id, '222');
  assert.equal(tracks[1].playable, false);
  assert.equal(tracks[1].unplayableReason, 'vip');
  assert.equal(tracks[1].picId, '1099511', 'picId 从 picUrl 提取（与 meting format 同法）');
  assert.deepEqual(JSON.parse(String(calls[0].data.c)), [
    { id: 111, v: 0 },
    { id: 222, v: 0 }
  ]);
});

test('网络失败 → network 错误（不吞、不泄 cookie）', async () => {
  const fetchImpl = (async () => {
    throw new Error('ECONNRESET');
  }) as unknown as typeof fetch;
  const client = createNeteaseSessionClient({ fetch: fetchImpl });
  client.setCookie('MUSIC_U=SECRET');
  await assert.rejects(
    () => client.account(),
    (error: unknown) => {
      assert.ok(error instanceof NeteaseSessionError);
      assert.equal(error.code, 'network');
      assert.ok(!error.message.includes('SECRET'), '错误消息不得包含 cookie 值');
      return true;
    }
  );
});

test('响应不可解析 → protocol 错误', async () => {
  const fetchImpl = (async () => ({
    headers: { getSetCookie: () => [] },
    text: async () => '<html>waf</html>'
  })) as unknown as typeof fetch;
  const client = createNeteaseSessionClient({ fetch: fetchImpl });
  await assert.rejects(
    () => client.account(),
    (error: unknown) => {
      assert.ok(error instanceof NeteaseSessionError);
      assert.equal(error.code, 'protocol');
      return true;
    }
  );
});
