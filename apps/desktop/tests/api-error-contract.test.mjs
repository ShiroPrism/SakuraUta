/**
 * apiClient 的错误契约与基址单一真相。
 *
 * 收敛前每个 composable 自己写 `payload.error || '默认文案'`；收敛后统一走 `ApiError.detail`
 * 与 `apiErrorMessage`。本测试钉住两者之间**必须逐字等价**的不变量 —— 尤其是「没有服务端
 * 文案时，不得把『（HTTP 400）』这个尾巴漏给用户」，以及 `apps/desktop/AGENTS.md` 要求的
 * 「曲库路径错误文案逐字不变」。
 *
 * 环境无关：纯函数，不触网、不触库、不需要 Electron。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError, apiErrorMessage, apiGet } from '../src/renderer/utils/apiClient.ts';
import { API_BASE, resolveApiPort } from '../src/renderer/utils/apiBase.ts';
import { getSongAudioUrl, isSameAudioUrl } from '../src/renderer/utils/audioUrl.ts';
import { getSongVideoUrl } from '../src/renderer/utils/mediaUrl.ts';
import { getSongCoverUrl } from '../src/renderer/utils/coverUrl.ts';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

/** `workspaceConfig.validateLibraryPaths` 的七条文案（前端契约，逐字）。 */
const LIBRARY_PATH_MESSAGES = [
  '至少需要一个音频文件夹',
  '至少需要一个歌词文件夹',
  '音频路径必须是绝对路径: relative-not-abs',
  '歌词路径必须是绝对路径: relative-not-abs',
  '歌词目录中未检测到 .lrc 或 .suta 歌词文件',
  '视频路径必须是绝对路径: relative-not-abs',
  '字幕路径必须是绝对路径: relative-not-abs'
];

test('ApiError 有 detail 时 message 就是 detail 本身，不拼任何前缀', () => {
  const err = new ApiError('至少需要一个音频文件夹', 400, '至少需要一个音频文件夹');
  assert.equal(err.message, '至少需要一个音频文件夹');
  assert.equal(err.detail, '至少需要一个音频文件夹');
  assert.equal(err.status, 400);
  assert.equal(err.name, 'ApiError');
  assert.ok(err instanceof Error);
});

test('ApiError 无 detail 时 detail 为 null，调用点据此回落到自己的默认文案', () => {
  assert.equal(new ApiError('更新路径失败（HTTP 500）', 500).detail, null);
});

test('曲库路径文案经 useSettings 的映射后逐字不变', () => {
  for (const message of LIBRARY_PATH_MESSAGES) {
    // useSettings.applyLibraryPath 的 catch：`更新失败: ${apiErrorMessage(e, '更新路径失败')}`
    const displayed = `更新失败: ${apiErrorMessage(new ApiError(message, 400, message), '更新路径失败')}`;
    assert.equal(displayed, `更新失败: ${message}`);
  }
});

test('apiErrorMessage：无服务端文案时回落调用点默认文案，不漏出「（HTTP n）」尾巴', () => {
  const err = new ApiError('更新路径失败（HTTP 500）', 500, null);
  assert.equal(apiErrorMessage(err, '更新路径失败'), '更新路径失败');
});

test('apiErrorMessage：非 ApiError 的 Error 用它自己的 message（等价于收敛前的 err.message）', () => {
  assert.equal(apiErrorMessage(new Error('socket hang up'), '更新路径失败'), 'socket hang up');
});

test('apiErrorMessage：非 Error 的抛出回落默认文案', () => {
  assert.equal(apiErrorMessage('boom', '更新路径失败'), '更新路径失败');
  assert.equal(apiErrorMessage(undefined, '保存 TTS 设置失败'), '保存 TTS 设置失败');
});

test('resolveApiPort：优先使用有效 apiPort 查询参数，否则回退预览端口或 3001', () => {
  assert.equal(resolveApiPort('?apiPort=54321', null), 54321);
  assert.equal(resolveApiPort('?foo=bar&apiPort=49152', 3002), 49152);
  assert.equal(resolveApiPort('', 3002), 3002);
  assert.equal(resolveApiPort('', null), 3001);
  assert.equal(resolveApiPort('?apiPort=0', null), 3001);
  assert.equal(resolveApiPort('?apiPort=70000', null), 3001);
  assert.equal(resolveApiPort('?apiPort=abc', 3002), 3002);
});

test('基址只有一份真相，业务 JSON 与三个媒体 URL 构造器共用它', () => {
  // 服务端只绑 IPv4；写 localhost 会在偏好 IPv6 的机器上先解析到 ::1 而连不上。
  assert.equal(API_BASE, 'http://127.0.0.1:3001');
  const urls = [getSongAudioUrl('a/b.flac'), getSongVideoUrl('video:x.mkv'), getSongCoverUrl('a/b.flac')];
  for (const url of urls) {
    assert.ok(url.startsWith(`${API_BASE}/api/`), url);
    assert.ok(!url.includes('localhost'), url);
  }
});

test('三个媒体 URL 构造器对 songId 做百分号编码', () => {
  const songId = 'a b&c.flac';
  assert.equal(getSongAudioUrl(songId), `${API_BASE}/api/audio-file?songId=a%20b%26c.flac`);
  assert.equal(getSongVideoUrl(songId), `${API_BASE}/api/video-file?songId=a%20b%26c.flac`);
  assert.equal(getSongCoverUrl(songId), `${API_BASE}/api/cover-file?songId=a%20b%26c.flac`);

  const quotedId = "μ's/Snow halation";
  const audioUrl = getSongAudioUrl(quotedId);
  assert.equal(audioUrl, `${API_BASE}/api/audio-file?songId=%CE%BC%27s%2FSnow%20halation`);
  assert.equal(audioUrl, new URL(audioUrl).href);
});

test('isSameAudioUrl：兼容浏览器 URL 归一化后的 %27 与原始撇号，同时拦截不同曲目与端点', () => {
  const raw = `${API_BASE}/api/audio-file?songId=%CE%BC's%2FSnow%20halation`;
  const normalized = `${API_BASE}/api/audio-file?songId=%CE%BC%27s%2FSnow%20halation`;
  assert.equal(isSameAudioUrl(raw, normalized), true);
  assert.equal(isSameAudioUrl(normalized, normalized), true);
  assert.equal(isSameAudioUrl(`${API_BASE}/api/audio-file?songId=A`, `${API_BASE}/api/audio-file?songId=B`), false);
  assert.equal(isSameAudioUrl(`${API_BASE}/api/audio-file?songId=A`, `${API_BASE}/api/remote-audio?songId=A`), false);
  assert.equal(isSameAudioUrl('', normalized), false);
});

test('业务 JSON 请求一律 no-store（坏 HTTP 缓存条目不得让请求永久挂起）', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  try {
    await apiGet('/api/probe', '探测');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init?.cache, 'no-store');
    assert.equal(calls[0].url, `${API_BASE}/api/probe`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('调用方显式 cache 策略优先于默认 no-store（合并顺序由源码钉住）', () => {
  const source = fs
    .readFileSync(path.join(moduleDir, '..', 'src', 'renderer', 'utils', 'apiClient.ts'), 'utf8')
    .replace(/\r\n/g, '\n');
  assert.match(source, /fetch\(`\$\{API_BASE\}\$\{path\}`, \{ \.\.\.init, cache: init\?\.cache \?\? 'no-store' \}\)/);
});
