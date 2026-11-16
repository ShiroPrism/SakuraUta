import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { WebDavClient, WebDavError } from '../src/webdav/index.js';
import { startFixtureWebDavServer } from './fixtures/webdav-server.js';

const USER = 'fixture-user';
const PASS = 'fixture-pass';

test('WebDAV 客户端列出 Depth 1 条目并解析 Unicode、ETag 与失败 propstat', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  try {
    const client = new WebDavClient({ baseUrl: fixture.baseUrl, username: USER, password: PASS });
    const entries = await client.list('/动画/Show');
    assert.deepEqual(
      entries.map((entry) => entry.path),
      ['/动画/Show/Sub', '/动画/Show/01.chs.srt', '/动画/Show/01.ja.ass', '/动画/Show/01.mkv']
    );
    assert.equal(entries.find((entry) => entry.path.endsWith('01.mkv'))?.etag, '"ep-01-v1"');
    assert.equal(entries.find((entry) => entry.path.endsWith('01.mkv'))?.sizeBytes, 8192);

    const stat = await client.stat('/资料/動画/03.mkv');
    assert.equal(stat.isDirectory, false);
    assert.equal(stat.sizeBytes, null, '失败 propstat 的 getcontentlength 不得被当成有效值');
    assert.equal(stat.etag, '"ep-03-v1"');
  } finally {
    await fixture.close();
  }
});

test('WebDAV 客户端读取 Unicode 字幕，认证失败映射为 auth', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  try {
    const client = new WebDavClient({ baseUrl: fixture.baseUrl, username: USER, password: PASS });
    const text = await client.readText('/动画/Show/01.ja.ass');
    assert.match(text, /こんにちは/);
    const stat = await client.stat('/');
    assert.equal(stat.isDirectory, true);

    const wrong = new WebDavClient({ baseUrl: fixture.baseUrl, username: USER, password: 'wrong' });
    await assert.rejects(
      () => wrong.stat('/'),
      (error: unknown) => error instanceof WebDavError && error.code === 'auth'
    );
  } finally {
    await fixture.close();
  }
});

test('WebDAV 客户端 Range 返回 206；忽略 Range 明确报 range_ignored', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  try {
    const client = new WebDavClient({ baseUrl: fixture.baseUrl, username: USER, password: PASS });
    const ranged = await client.openRange('/动画/Show/01.mkv', { start: 10, end: 19 });
    assert.equal(ranged.status, 206);
    assert.equal(ranged.contentLength, 10);
    assert.equal(ranged.contentRange, 'bytes 10-19/8192');
    const bytes = new Uint8Array(await new Response(ranged.body).arrayBuffer());
    assert.deepEqual([...bytes], [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);

    fixture.setFile('/ignored.mkv', '0123456789', { ignoreRange: true });
    await assert.rejects(
      () => client.openRange('/ignored.mkv', { start: 2, end: 4 }),
      (error: unknown) => error instanceof WebDavError && error.code === 'range_ignored'
    );
  } finally {
    await fixture.close();
  }
});

test('WebDAV 客户端同 origin 302 保留 Range，跨 origin 302 不转发 Authorization', async () => {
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
    const client = new WebDavClient({ baseUrl: fixture.baseUrl, username: USER, password: PASS });
    const sameOrigin = await client.openRange('/redirect/01.mkv', { start: 0, end: 3 });
    assert.equal(sameOrigin.status, 206);
    assert.equal(sameOrigin.contentLength, 4);

    fixture.redirect('/redirect/cross.mkv', `http://127.0.0.1:${targetAddress.port}/cross.mkv`);
    const crossOrigin = await client.openRange('/redirect/cross.mkv', { start: 2, end: 4 });
    assert.equal(crossOrigin.status, 206);
    assert.equal(received.at(-1)?.authorization, undefined);
    assert.equal(received.at(-1)?.range, 'bytes=2-4');
  } finally {
    await fixture.close();
    await new Promise<void>((resolve) => {
      target.closeAllConnections();
      target.close(() => resolve());
    });
  }
});

test('WebDAV 客户端拒绝跨 origin PROPFIND 302', async () => {
  const fixture = await startFixtureWebDavServer({ username: USER, password: PASS });
  try {
    fixture.redirect('/metadata-cross', 'http://127.0.0.1:9/dav');
    const client = new WebDavClient({ baseUrl: fixture.baseUrl, username: USER, password: PASS });
    await assert.rejects(
      () => client.stat('/metadata-cross'),
      (error: unknown) => error instanceof WebDavError && error.code === 'redirect_origin'
    );
  } finally {
    await fixture.close();
  }
});

test('WebDAV Range 响应头超时不等同于 body 总时长超时', async () => {
  const slowBody = createServer((_req, res) => {
    res.writeHead(206, {
      'Content-Range': 'bytes 0-3/4',
      'Accept-Ranges': 'bytes'
    });
    res.write('01');
    setTimeout(() => res.end('23'), 120);
  });
  await new Promise<void>((resolve, reject) => {
    slowBody.once('error', reject);
    slowBody.listen(0, '127.0.0.1', () => {
      slowBody.off('error', reject);
      resolve();
    });
  });
  const address = slowBody.address() as AddressInfo;
  try {
    const client = new WebDavClient({
      baseUrl: `http://127.0.0.1:${address.port}`,
      requestTimeoutMs: 40
    });
    const ranged = await client.openRange('/slow', { start: 0, end: 3 });
    assert.equal(ranged.contentLength, 4);
    const body = await new Response(ranged.body).text();
    assert.equal(body, '0123');
  } finally {
    slowBody.closeAllConnections();
    await new Promise<void>((resolve) => slowBody.close(() => resolve()));
  }
});
