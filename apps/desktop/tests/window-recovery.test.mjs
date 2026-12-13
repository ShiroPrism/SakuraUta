import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { mainMessages } from '../src/main/i18n.ts';
import {
  appendDiagnosticLog,
  buildDomHealthProbeScript,
  decideCrashRecovery,
  decideHealthCheckAction,
  decideLoadFailureRecovery,
  formatDiagnosticLine,
  getDiagnosticLogPath,
  RecoveryBudget
} from '../src/main/windows/windowRecoveryPolicy.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAIN_DIR = path.join(HERE, '..', 'src', 'main');

test('RecoveryBudget 在 60 秒窗口内最多允许 3 次恢复并在滑动过期或 reset 后恢复可用', () => {
  const budget = new RecoveryBudget(60_000, 3);

  assert.deepEqual(budget.consume(1_000), { allowed: true, attemptCount: 1 });
  assert.deepEqual(budget.consume(10_000), { allowed: true, attemptCount: 2 });
  assert.deepEqual(budget.consume(20_000), { allowed: true, attemptCount: 3 });
  assert.deepEqual(budget.consume(30_000), { allowed: false, attemptCount: 3 });

  // 最早的一次（1_000）在 61_001 滑出窗口
  assert.deepEqual(budget.consume(61_001), { allowed: true, attemptCount: 3 });
  assert.deepEqual(budget.consume(61_002), { allowed: false, attemptCount: 3 });

  budget.reset();
  assert.equal(budget.count(61_003), 0);
  assert.deepEqual(budget.consume(61_003), { allowed: true, attemptCount: 1 });
});

test('decideCrashRecovery 正确区分 clean-exit / 退出中 / 异常崩溃与超限弹窗', () => {
  const budget = new RecoveryBudget(60_000, 2);

  assert.deepEqual(decideCrashRecovery({ reason: 'clean-exit', isQuitting: false, budget, now: 1_000 }), {
    action: 'ignore',
    attemptCount: 0
  });
  assert.deepEqual(decideCrashRecovery({ reason: 'crashed', isQuitting: true, budget, now: 1_000 }), {
    action: 'ignore',
    attemptCount: 0
  });

  assert.deepEqual(decideCrashRecovery({ reason: 'crashed', isQuitting: false, budget, now: 1_000 }), {
    action: 'reload',
    attemptCount: 1
  });
  assert.deepEqual(decideCrashRecovery({ reason: 'oom', isQuitting: false, budget, now: 2_000 }), {
    action: 'reload',
    attemptCount: 2
  });
  assert.deepEqual(decideCrashRecovery({ reason: 'abnormal-exit', isQuitting: false, budget, now: 3_000 }), {
    action: 'prompt',
    attemptCount: 2
  });
});

test('decideLoadFailureRecovery 忽略子框架与 ERR_ABORTED(-3)，主文档失败计入预算', () => {
  const budget = new RecoveryBudget(60_000, 1);

  assert.deepEqual(
    decideLoadFailureRecovery({ isMainFrame: false, errorCode: -102, isQuitting: false, budget, now: 1_000 }),
    { action: 'ignore', attemptCount: 0 }
  );
  assert.deepEqual(
    decideLoadFailureRecovery({ isMainFrame: true, errorCode: -3, isQuitting: false, budget, now: 1_000 }),
    { action: 'ignore', attemptCount: 0 }
  );
  assert.deepEqual(
    decideLoadFailureRecovery({ isMainFrame: true, errorCode: -102, isQuitting: true, budget, now: 1_000 }),
    { action: 'ignore', attemptCount: 0 }
  );

  assert.deepEqual(
    decideLoadFailureRecovery({ isMainFrame: true, errorCode: -102, isQuitting: false, budget, now: 1_000 }),
    { action: 'reload', attemptCount: 1 }
  );
  assert.deepEqual(
    decideLoadFailureRecovery({ isMainFrame: true, errorCode: -102, isQuitting: false, budget, now: 2_000 }),
    { action: 'prompt', attemptCount: 1 }
  );
});

test('decideHealthCheckAction 覆盖崩溃、探针失败、#app 空挂载与 GPU 重置重绘', () => {
  const budget = new RecoveryBudget(60_000, 2);

  assert.deepEqual(
    decideHealthCheckAction({
      isQuitting: true,
      isCrashed: true,
      hadGpuReset: true,
      hasMountedOnce: true,
      probeOk: false,
      appHasChildren: false,
      budget,
      now: 1_000
    }),
    { action: 'ignore' }
  );

  // 未完成首屏挂载且探针健康时不误判空根容器
  assert.deepEqual(
    decideHealthCheckAction({
      isQuitting: false,
      isCrashed: false,
      hadGpuReset: false,
      hasMountedOnce: false,
      probeOk: true,
      appHasChildren: false,
      budget,
      now: 1_000
    }),
    { action: 'ignore' }
  );

  // 仅经历 GPU 重置且 DOM 正常 -> invalidate 重绘，不打断播放
  assert.deepEqual(
    decideHealthCheckAction({
      isQuitting: false,
      isCrashed: false,
      hadGpuReset: true,
      hasMountedOnce: true,
      probeOk: true,
      appHasChildren: true,
      budget,
      now: 1_000
    }),
    { action: 'invalidate', reason: 'gpu-reset' }
  );

  // 已挂载后 #app 变空 -> 重载
  assert.deepEqual(
    decideHealthCheckAction({
      isQuitting: false,
      isCrashed: false,
      hadGpuReset: false,
      hasMountedOnce: true,
      probeOk: true,
      appHasChildren: false,
      budget,
      now: 1_000
    }),
    { action: 'reload', reason: 'empty-root', attemptCount: 1 }
  );

  // 探针失败 -> 重载；再崩溃 -> 超限弹窗
  assert.deepEqual(
    decideHealthCheckAction({
      isQuitting: false,
      isCrashed: false,
      hadGpuReset: false,
      hasMountedOnce: true,
      probeOk: false,
      appHasChildren: false,
      budget,
      now: 2_000
    }),
    { action: 'reload', reason: 'probe-failed', attemptCount: 2 }
  );
  assert.deepEqual(
    decideHealthCheckAction({
      isQuitting: false,
      isCrashed: true,
      hadGpuReset: false,
      hasMountedOnce: true,
      probeOk: false,
      appHasChildren: false,
      budget,
      now: 3_000
    }),
    { action: 'prompt', reason: 'crashed', attemptCount: 2 }
  );

  assert.match(buildDomHealthProbeScript(), /document\.getElementById\('app'\)/);
});

test('appendDiagnosticLog 落盘、格式化单行并在超限时保留尾部截断', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'okashi-window-recovery-'));
  try {
    const line = formatDiagnosticLine(
      'render-process-gone',
      { reason: 'crashed', exitCode: 1, note: 'line1\nline2' },
      new Date('2026-12-07T08:00:00.000Z')
    );
    assert.equal(
      line,
      '[2026-12-07T08:00:00.000Z] [render-process-gone] reason="crashed" exitCode=1 note="line1 line2"\n'
    );

    const logPath = getDiagnosticLogPath(tempRoot);
    for (let i = 0; i < 12; i += 1) {
      appendDiagnosticLog(
        tempRoot,
        'power-resume',
        { seq: i, detail: 'x'.repeat(40) },
        { maxBytes: 400, trimBytes: 200 }
      );
    }

    const content = await fs.readFile(logPath, 'utf8');
    const stat = await fs.stat(logPath);
    assert.ok(stat.size <= 400, `日志文件大小应受上限保护，实际为 ${stat.size}`);
    assert.match(content, /seq=11/);
    assert.doesNotMatch(content, /seq=0\b/);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('mainMessages 三语恢复弹窗字段完整且非空', () => {
  const requiredKeys = [
    'rendererCrashTitle',
    'rendererCrashMessage',
    'rendererCrashDetail',
    'windowUnresponsiveTitle',
    'windowUnresponsiveMessage',
    'recoveryReloadButton',
    'recoveryWaitButton',
    'recoveryQuitButton'
  ];

  for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja']) {
    const dialogs = mainMessages(locale).dialogs;
    for (const key of requiredKeys) {
      assert.equal(typeof dialogs[key], 'string', `${locale}.dialogs.${key} 缺失`);
      assert.ok(dialogs[key].trim().length > 0, `${locale}.dialogs.${key} 不得为空`);
    }
  }
});

test('mainWindow.ts 与 index.ts 正确接入恢复钩子与 safeSendToWindow', async () => {
  const mainWindowSrc = await fs.readFile(path.join(MAIN_DIR, 'windows', 'mainWindow.ts'), 'utf8');
  const indexSrc = await fs.readFile(path.join(MAIN_DIR, 'index.ts'), 'utf8');

  assert.match(mainWindowSrc, /export function safeSendToWindow\(/);
  assert.match(mainWindowSrc, /attachMainWindowRecovery\(/);
  const directSendMatches = mainWindowSrc.match(/\.webContents\.send\(/g) ?? [];
  assert.equal(directSendMatches.length, 1, 'mainWindow.ts 内只允许在 safeSendToWindow 中调用 webContents.send');
  assert.match(mainWindowSrc, /safeSendToWindow\(win,\s*'window-maximized-state'/);
  assert.match(mainWindowSrc, /safeSendToWindow\(win,\s*'window-fullscreen-state'/);

  assert.match(indexSrc, /attachAppRecoveryHooks\(/);
  assert.match(indexSrc, /recoverMainWindowIfNeeded\(existing,\s*'second-instance'\)/);
  assert.match(indexSrc, /safeSendToWindow\(getMainWindow\(\),\s*'library-index-updated'/);
  assert.doesNotMatch(indexSrc, /getMainWindow\(\)\?\.webContents\.send\(/);
});

test('启动与单实例恢复消除无窗残留与竞态', async () => {
  const mainWindowSrc = await fs.readFile(path.join(MAIN_DIR, 'windows', 'mainWindow.ts'), 'utf8');
  const indexSrc = await fs.readFile(path.join(MAIN_DIR, 'index.ts'), 'utf8');

  assert.match(
    mainWindowSrc,
    /win\.on\('closed',\s*\(\)\s*=>\s*\{[\s\S]*disposeYoutubeSandbox\(\);[\s\S]*mainWindow = null;/
  );
  assert.match(indexSrc, /app\.whenReady\(\)\.then\(/);
  assert.doesNotMatch(indexSrc, /app\.on\('ready'/);
  assert.match(indexSrc, /existing\.isDestroyed\(\)/);
  assert.match(indexSrc, /existing\.show\(\)/);
  assert.match(indexSrc, /pendingSecondInstanceFocus/);
});
