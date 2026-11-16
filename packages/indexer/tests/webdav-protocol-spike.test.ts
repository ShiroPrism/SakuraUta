import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { XMLParser } from 'fast-xml-parser';

import { startFixtureWebDavServer } from './fixtures/webdav-server.js';

const USER = 'fixture-user';
const PASS = 'fixture-pass';

function authHeader(): string {
  return `Basic ${Buffer.from(`${USER}:${PASS}`).toString('base64')}`;
}

test('Phase 0: fetch + fast-xml-parser 可解析 Depth 1、207、Unicode 与 propstat', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  try {
    const response = await fetch(`${fixture.baseUrl}/动画/Show`, {
      method: 'PROPFIND',
      headers: {
        Authorization: authHeader(),
        Depth: '1',
        'Content-Type': 'application/xml; charset=utf-8'
      },
      body: '<?xml version="1.0"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getetag/><D:getlastmodified/><D:getcontentlength/><D:getcontenttype/></D:prop></D:propfind>'
    });
    assert.equal(response.status, 207);
    const parser = new XMLParser({
      removeNSPrefix: true,
      ignoreAttributes: true,
      parseTagValue: false,
      trimValues: true
    });
    const parsed = parser.parse(await response.text()) as {
      multistatus?: {
        response?: Array<{
          href?: string;
          propstat?:
            | { prop?: Record<string, unknown>; status?: string }
            | Array<{ prop?: Record<string, unknown>; status?: string }>;
        }>;
      };
    };
    const entries = parsed.multistatus?.response ?? [];
    assert.equal(entries.length, 5);
    assert.ok(entries.some((entry) => decodeURIComponent(entry.href ?? '').endsWith('/动画/Show/')));
    const episode = entries.find((entry) => decodeURIComponent(entry.href ?? '').endsWith('/动画/Show/01.mkv'));
    assert.ok(episode);
    const propstats = Array.isArray(episode.propstat) ? episode.propstat : episode.propstat ? [episode.propstat] : [];
    assert.ok(propstats.some((propstat) => propstat.status?.includes('200')));
    assert.equal(propstats.find((propstat) => propstat.status?.includes('200'))?.prop?.getetag, '"ep-01-v1"');
  } finally {
    await fixture.close();
  }
});

test('Phase 0: fixture 拒绝 Depth infinity，Basic Auth 失败为 401', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  try {
    const authFailure = await fetch(`${fixture.baseUrl}/`, {
      method: 'PROPFIND',
      headers: { Authorization: 'Basic invalid', Depth: '0' }
    });
    assert.equal(authFailure.status, 401);

    const infinity = await fetch(`${fixture.baseUrl}/`, {
      method: 'PROPFIND',
      headers: { Authorization: authHeader(), Depth: 'infinity' }
    });
    assert.equal(infinity.status, 400);
  } finally {
    await fixture.close();
  }
});

test('Phase 0: GET Range 返回 206，忽略 Range 的服务器返回 200', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  try {
    const ranged = await fetch(`${fixture.baseUrl}/动画/Show/01.mkv`, {
      headers: { Authorization: authHeader(), Range: 'bytes=10-19' }
    });
    assert.equal(ranged.status, 206);
    assert.equal(ranged.headers.get('content-range'), 'bytes 10-19/8192');
    assert.equal((await ranged.arrayBuffer()).byteLength, 10);

    fixture.setFile('/ignored.mkv', '0123456789', { ignoreRange: true });
    const ignored = await fetch(`${fixture.baseUrl}/ignored.mkv`, {
      headers: { Authorization: authHeader(), Range: 'bytes=2-4' }
    });
    assert.equal(ignored.status, 200);
  } finally {
    await fixture.close();
  }
});

test('Phase 0: 跨 origin 302 可不带 Authorization 跟随，但 Range 保留', async () => {
  const received: Array<{ authorization?: string; range?: string }> = [];
  const target = createServer((req, res) => {
    received.push({ authorization: req.headers.authorization, range: req.headers.range });
    const body = Buffer.from('0123456789').subarray(2, 5);
    res.writeHead(206, {
      'Content-Range': 'bytes 2-4/10',
      'Content-Length': String(body.length),
      'Accept-Ranges': 'bytes'
    });
    res.end(body);
  });
  await new Promise<void>((resolve, reject) => {
    target.once('error', reject);
    target.listen(0, '127.0.0.1', () => {
      target.off('error', reject);
      resolve();
    });
  });
  const targetAddress = target.address() as AddressInfo;
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  try {
    fixture.redirect('/redirect/cross.mkv', `http://127.0.0.1:${targetAddress.port}/cross.mkv`);
    const first = await fetch(`${fixture.baseUrl}/redirect/cross.mkv`, {
      headers: { Authorization: authHeader(), Range: 'bytes=2-4' },
      redirect: 'manual'
    });
    assert.equal(first.status, 302);
    const location = first.headers.get('location');
    assert.ok(location);

    const crossOrigin = new URL(location);
    const second = await fetch(crossOrigin, {
      headers: { Range: first.headers.get('range') ?? 'bytes=2-4' },
      redirect: 'error'
    });
    assert.equal(second.status, 206);
    assert.equal(received.at(-1)?.authorization, undefined);
    assert.equal(received.at(-1)?.range, 'bytes=2-4');
  } finally {
    await fixture.close();
    await new Promise<void>((resolve) => target.close(() => resolve()));
  }
});
