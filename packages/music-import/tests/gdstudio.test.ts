/**
 * gdstudio 通道的**离线**行为测试（零网络）。
 *
 * 覆盖 ADR-0043 决策 2.2 里那些不是「能否取到音」、而是「故障时怎么处理」的约束：
 * 503 重试有上限、Content-Type 不被信任、失败显式抛错不吞成空结果。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GDSTUDIO_MAX_ATTEMPTS, createGdstudioClient } from '../src/providers/gdstudio.js';
import { ImportError } from '../src/types.js';

interface StubResponse {
  status?: number;
  body?: unknown;
}

/** 构造 stub fetch：按脚本依次返回响应；脚本用尽后重复最后一个。 */
function stubFetch(script: StubResponse[], seen: string[]): typeof fetch {
  let index = 0;
  return (async (input: RequestInfo | URL) => {
    seen.push(String(input));
    const step = script[Math.min(index, script.length - 1)];
    index += 1;
    const status = step.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => step.body
    } as Response;
  }) as unknown as typeof fetch;
}

test('取到直链：返回 url/size/br；请求串含 source=netease 与 br 档位', async () => {
  const seen: string[] = [];
  const client = createGdstudioClient(
    stubFetch([{ body: { url: 'https://cdn.example/a.flac', size: 23988588, br: 1031 } }], seen)
  );

  const result = await client.url('2057797337');
  assert.equal(result.url, 'https://cdn.example/a.flac');
  assert.equal(result.size, 23988588);
  assert.equal(result.br, 1031);
  assert.match(seen[0], /types=url/);
  assert.match(seen[0], /source=netease/);
  assert.match(seen[0], /id=2057797337/);
});

test('空 url = 重试耗尽后仍取不到：返回空结果而非抛错（交调用方降级）', async () => {
  const seen: string[] = [];
  const client = createGdstudioClient(stubFetch([{ body: { url: '', br: -1, size: 0 } }], seen));
  const result = await client.url('123');
  assert.equal(result.url, '');
  // 关键：空 url 也必须走完重试（2026-10-07 修）—— 原来首次即 return，
  // 会把「这次没出 url」误判成「该 id 不可取源」。
  assert.equal(seen.length, GDSTUDIO_MAX_ATTEMPTS, '空 url 应重试到上限');
  assert.equal(result.emptyRetries, GDSTUDIO_MAX_ATTEMPTS, '应带上尝试次数供调用方显式上报');
});

test('空 url 后恢复：重试命中直链（瞬时空响应不得被当成永久不可取源）', async () => {
  const seen: string[] = [];
  const client = createGdstudioClient(
    stubFetch([{ body: { url: '' } }, { body: { url: 'https://cdn.example/late.flac' } }], seen)
  );
  const result = await client.url('123');
  assert.equal(result.url, 'https://cdn.example/late.flac', '第二次出 url 就该成功，不该判不可取源');
  assert.equal(seen.length, 2);
});

test('空 url 与 503 混合：两者都重试，直到拿到直链', async () => {
  const seen: string[] = [];
  const client = createGdstudioClient(
    stubFetch([{ status: 503, body: {} }, { body: { url: '' } }, { body: { url: 'https://cdn.example/x.flac' } }], seen)
  );
  const result = await client.url('1');
  assert.equal(result.url, 'https://cdn.example/x.flac');
  assert.equal(seen.length, 3, '503 → 空 → 命中，三次都该被用上');
});

test('503 随机故障：重试后恢复（实测约 15% 概率，故必须重试）', async () => {
  const seen: string[] = [];
  const client = createGdstudioClient(
    stubFetch([{ status: 503, body: {} }, { body: { url: 'https://cdn.example/retry.flac' } }], seen)
  );

  const result = await client.url('1');
  assert.equal(result.url, 'https://cdn.example/retry.flac');
  assert.equal(seen.length, 2, '503 后应重试一次');
});

test('持续 503：重试次数有上限，且错误显式（不静默、不无限重试）', async () => {
  const seen: string[] = [];
  const client = createGdstudioClient(stubFetch([{ status: 503, body: {} }], seen));

  await assert.rejects(
    () => client.url('1'),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.code, 'network');
      assert.match(error.message, /503/);
      return true;
    }
  );
  assert.equal(seen.length, GDSTUDIO_MAX_ATTEMPTS, `重试次数应恰好为上限 ${GDSTUDIO_MAX_ATTEMPTS}`);
});

test('非 503 的4xx 不重试（端点/参数错，重试无意义）', async () => {
  const seen: string[] = [];
  const client = createGdstudioClient(stubFetch([{ status: 400, body: { detail: 'not supported' } }], seen));

  await assert.rejects(
    () => client.url('1'),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.match(error.message, /HTTP 400/);
      return true;
    }
  );
  assert.equal(seen.length, 1, '400 不该被当成随机故障重试');
});

test('Content-Type 撒谎时不据其判类型（实测 FLAC 报 audio/mpeg、404 报 image/jpg）', async () => {
  // 响应的「类型」信息只能来自 body 的 url 字段；客户端不得因 content-type 而拒收。
  const client = createGdstudioClient(stubFetch([{ body: { url: 'https://cdn.example/actually-flac.flac' } }], []));
  const result = await client.url('1');
  assert.match(result.url, /\.flac$/);
});

test('空曲目 id 直接判非法输入，不打网络', async () => {
  const seen: string[] = [];
  const client = createGdstudioClient(stubFetch([{ body: {} }], seen));
  await assert.rejects(
    () => client.url(''),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.code, 'bad_input');
      return true;
    }
  );
  assert.equal(seen.length, 0, '非法输入不该发请求');
});
