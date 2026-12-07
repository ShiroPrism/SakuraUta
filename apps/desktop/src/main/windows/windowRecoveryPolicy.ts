import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_RECOVERY_WINDOW_MS = 60_000;
export const DEFAULT_MAX_RECOVERY_ATTEMPTS = 3;
export const DEFAULT_CRASH_RELOAD_DELAY_MS = 400;
export const DEFAULT_LOAD_FAIL_RELOAD_DELAY_MS = 1_000;
export const DEFAULT_UNRESPONSIVE_GRACE_MS = 10_000;
export const DEFAULT_RESUME_CHECK_DELAY_MS = 800;
export const DEFAULT_HEALTH_PROBE_TIMEOUT_MS = 3_000;
export const DEFAULT_STABLE_RESET_MS = 30_000;
export const MAX_DIAGNOSTIC_LOG_BYTES = 256 * 1024;
export const TRIM_DIAGNOSTIC_LOG_BYTES = 128 * 1024;

export type RecoveryAction = 'ignore' | 'reload' | 'prompt';
export type HealthCheckAction = 'ignore' | 'invalidate' | 'reload' | 'prompt';

export interface BudgetConsumeResult {
  allowed: boolean;
  attemptCount: number;
}

/**
 * 滑动窗口恢复预算：限制单位时间内的自动重载次数，避免 OOM 或持续崩溃陷入无限重启循环。
 */
export class RecoveryBudget {
  private readonly windowMs: number;
  private readonly maxAttempts: number;
  private attempts: number[] = [];

  constructor(windowMs = DEFAULT_RECOVERY_WINDOW_MS, maxAttempts = DEFAULT_MAX_RECOVERY_ATTEMPTS) {
    this.windowMs = windowMs;
    this.maxAttempts = maxAttempts;
  }

  private prune(now: number): void {
    const cutoff = now - this.windowMs;
    this.attempts = this.attempts.filter((ts) => ts > cutoff);
  }

  count(now = Date.now()): number {
    this.prune(now);
    return this.attempts.length;
  }

  consume(now = Date.now()): BudgetConsumeResult {
    this.prune(now);
    if (this.attempts.length < this.maxAttempts) {
      this.attempts.push(now);
      return { allowed: true, attemptCount: this.attempts.length };
    }
    return { allowed: false, attemptCount: this.attempts.length };
  }

  reset(): void {
    this.attempts = [];
  }
}

export interface CrashRecoveryDecisionInput {
  reason: string;
  isQuitting: boolean;
  budget: RecoveryBudget;
  now?: number;
}

export interface RecoveryDecision {
  action: RecoveryAction;
  attemptCount: number;
}

export function decideCrashRecovery(input: CrashRecoveryDecisionInput): RecoveryDecision {
  if (input.isQuitting || input.reason === 'clean-exit') {
    return { action: 'ignore', attemptCount: input.budget.count(input.now) };
  }
  const result = input.budget.consume(input.now);
  return {
    action: result.allowed ? 'reload' : 'prompt',
    attemptCount: result.attemptCount
  };
}

export interface LoadFailureDecisionInput {
  isMainFrame: boolean;
  errorCode: number;
  isQuitting: boolean;
  budget: RecoveryBudget;
  now?: number;
}

export function decideLoadFailureRecovery(input: LoadFailureDecisionInput): RecoveryDecision {
  // -3 为 Chromium ERR_ABORTED（如快速重定向或新导航打断旧加载），不视为故障。
  if (input.isQuitting || !input.isMainFrame || input.errorCode === -3) {
    return { action: 'ignore', attemptCount: input.budget.count(input.now) };
  }
  const result = input.budget.consume(input.now);
  return {
    action: result.allowed ? 'reload' : 'prompt',
    attemptCount: result.attemptCount
  };
}

export interface HealthCheckDecisionInput {
  isQuitting: boolean;
  isCrashed: boolean;
  hadGpuReset: boolean;
  hasMountedOnce: boolean;
  probeOk: boolean;
  appHasChildren: boolean;
  budget: RecoveryBudget;
  now?: number;
}

export interface HealthCheckDecision {
  action: HealthCheckAction;
  reason?: 'crashed' | 'probe-failed' | 'empty-root' | 'gpu-reset';
  attemptCount?: number;
}

export function decideHealthCheckAction(input: HealthCheckDecisionInput): HealthCheckDecision {
  if (input.isQuitting) {
    return { action: 'ignore' };
  }

  if (input.isCrashed) {
    const result = input.budget.consume(input.now);
    return {
      action: result.allowed ? 'reload' : 'prompt',
      reason: 'crashed',
      attemptCount: result.attemptCount
    };
  }

  if (!input.probeOk) {
    const result = input.budget.consume(input.now);
    return {
      action: result.allowed ? 'reload' : 'prompt',
      reason: 'probe-failed',
      attemptCount: result.attemptCount
    };
  }

  if (input.hasMountedOnce && !input.appHasChildren) {
    const result = input.budget.consume(input.now);
    return {
      action: result.allowed ? 'reload' : 'prompt',
      reason: 'empty-root',
      attemptCount: result.attemptCount
    };
  }

  if (input.hadGpuReset) {
    return { action: 'invalidate', reason: 'gpu-reset' };
  }

  return { action: 'ignore' };
}

export function buildDomHealthProbeScript(): string {
  return `(() => {
    const app = document.getElementById('app');
    return {
      readyState: document.readyState,
      hasBody: Boolean(document.body),
      appHasChildren: Boolean(app && app.childElementCount > 0)
    };
  })()`;
}

function sanitizeFieldValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') {
    return JSON.stringify(value.replace(/[\r\n]+/g, ' '));
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    return JSON.stringify(value).replace(/[\r\n]+/g, ' ');
  } catch {
    return '"[unserializable]"';
  }
}

export function formatDiagnosticLine(event: string, fields?: Record<string, unknown>, now: Date = new Date()): string {
  const safeEvent = event.replace(/[\r\n\s]+/g, '-');
  const pairs: string[] = [];
  if (fields) {
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      pairs.push(`${key}=${sanitizeFieldValue(value)}`);
    }
  }
  const suffix = pairs.length > 0 ? ` ${pairs.join(' ')}` : '';
  return `[${now.toISOString()}] [${safeEvent}]${suffix}\n`;
}

export function getDiagnosticLogPath(userDataDir: string): string {
  return path.join(userDataDir, 'logs', 'window-recovery.log');
}

export interface DiagnosticLogLimits {
  maxBytes?: number;
  trimBytes?: number;
}

/**
 * 将主进程窗口恢复诊断日志追加到 `<userData>/logs/window-recovery.log`。
 * 超过上限时截断保留尾部最新记录；写盘失败静默降级，绝不中断窗口恢复流程。
 */
export function appendDiagnosticLog(
  userDataDir: string,
  event: string,
  fields?: Record<string, unknown>,
  limits: DiagnosticLogLimits = {}
): void {
  if (!userDataDir) return;

  const maxBytes = limits.maxBytes ?? MAX_DIAGNOSTIC_LOG_BYTES;
  const trimBytes = Math.min(limits.trimBytes ?? TRIM_DIAGNOSTIC_LOG_BYTES, maxBytes);
  const logPath = getDiagnosticLogPath(userDataDir);
  const line = formatDiagnosticLine(event, fields);

  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, line, 'utf8');

    const stat = fs.statSync(logPath);
    if (stat.size > maxBytes) {
      const content = fs.readFileSync(logPath);
      const keepStart = Math.max(0, content.length - trimBytes);
      let slice = content.subarray(keepStart);
      const firstNewline = slice.indexOf(0x0a);
      if (keepStart > 0 && firstNewline >= 0 && firstNewline + 1 < slice.length) {
        slice = slice.subarray(firstNewline + 1);
      }
      fs.writeFileSync(logPath, slice);
    }
  } catch {
    // 诊断日志写盘失败不得影响窗口自愈
  }
}
