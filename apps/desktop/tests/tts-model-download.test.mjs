/**
 * VVM 模型「是否允许下载」纯判定的回归断言（ADR-0037 决策 5 的 UI 侧收口）。
 *
 * 实机缺陷背景：引擎离线时清单回落 latest（engineCoreVersion 为空）却仍开放
 * 下载 —— 等于把已知的炸引擎路径（n0.vvm 装到 core 0.16.0 上 /speakers 500）
 * 重新递给用户。判定本体在 `src/renderer/utils/ttsModelDownload.ts`（纯函数，
 * 环境无关：不读磁盘、不连网络、不依赖运行中的应用）。
 *
 * 运行：`pnpm check:renderer`（或 `pnpm --filter @okashi/desktop test:renderer`）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MODEL_DOWNLOAD_BLOCKED_CORE_UNKNOWN,
  MODEL_DOWNLOAD_BLOCKED_NO_MANIFEST,
  resolveModelDownloadGate
} from '../src/renderer/utils/ttsModelDownload.ts';

test('core-matched 清单：missing 允许下载（可下载态只有 missing —— 只补缺、不覆盖）', () => {
  const gate = resolveModelDownloadGate({
    state: 'missing',
    manifestSource: 'core-matched',
    engineCoreVersion: '0.16.0'
  });
  assert.equal(gate.allowed, true);
  assert.equal(gate.reason, null);
});

test('latest-fallback 且 core 版本未知（引擎离线）：禁止下载并给出原因', () => {
  const gate = resolveModelDownloadGate({
    state: 'missing',
    manifestSource: 'latest-fallback',
    engineCoreVersion: null
  });
  assert.equal(gate.allowed, false, '无法核对兼容性时必须禁止');
  assert.equal(gate.reason, MODEL_DOWNLOAD_BLOCKED_CORE_UNKNOWN);
});

test('core 版本为空白串视同未知（防御空串假值绕过）', () => {
  for (const engineCoreVersion of ['', '   ']) {
    const gate = resolveModelDownloadGate({ state: 'missing', manifestSource: 'latest-fallback', engineCoreVersion });
    assert.equal(gate.allowed, false, `engineCoreVersion=${JSON.stringify(engineCoreVersion)} 应被禁`);
    assert.equal(gate.reason, MODEL_DOWNLOAD_BLOCKED_CORE_UNKNOWN);
  }
});

test('latest-fallback 但引擎在线（tag 404 回落）：允许下载 —— 知情选择，与离线情形刻意区分', () => {
  const gate = resolveModelDownloadGate({
    state: 'missing',
    manifestSource: 'latest-fallback',
    engineCoreVersion: '0.16.0'
  });
  assert.equal(gate.allowed, true, '用户已知 core 版本、官方无对应 tag，属知情选择（警示文案另行保留）');
  assert.equal(gate.reason, null);
});

test('清单不可用（manifestSource = null）：防御性禁止', () => {
  const gate = resolveModelDownloadGate({ state: 'missing', manifestSource: null, engineCoreVersion: null });
  assert.equal(gate.allowed, false);
  assert.equal(gate.reason, MODEL_DOWNLOAD_BLOCKED_NO_MANIFEST);
});

test('installed / unknown_local 没有下载动作：不允许且 reason 为 null（不是"被禁"）', () => {
  // ⚠️ installed 含「本地 sha 与官方 asset 不同」的引擎自带模型（实测 s0.vvm：
  // 自带构建与仓库 asset 字节不同）—— 一律 installed、永不提供覆盖下载，
  // 所以闸门对这两种状态连 manifestSource / core 版本都不看（ADR-0037 决策 5）。
  for (const state of ['installed', 'unknown_local']) {
    const gate = resolveModelDownloadGate({ state, manifestSource: 'latest-fallback', engineCoreVersion: null });
    assert.equal(gate.allowed, false, `${state} 无下载按钮`);
    assert.equal(gate.reason, null, `${state} 不该给出禁用原因文案`);
  }
});

test('禁止原因文案点名「启动引擎」出路（UI 直接展示该句）', () => {
  assert.match(MODEL_DOWNLOAD_BLOCKED_CORE_UNKNOWN, /引擎未连接/);
  assert.match(MODEL_DOWNLOAD_BLOCKED_CORE_UNKNOWN, /启动引擎/);
});
