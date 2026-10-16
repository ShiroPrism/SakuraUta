/**
 * 取源完整性判定（Trellis `10-16-netease-account-login` 批 2）——**试听片段硬闸门**。
 *
 * ## 背景（ADR-0043 发现 1）
 *
 * 网易云对 `fee=1`（VIP）曲在**无权益**时返回 HTTP 200 + **恒定 481,115 字节 /
 * 30.000 秒 / 128kbps** 的试听片段；有权益（登录 + 会员）时才给完整曲目。
 * 「导入显示成功、播放 30 秒即断」正是把片段当成功的产物。
 *
 * ## 判定信号（优先级从高到低）
 *
 * 1. **`freeTrialInfo`（服务端显式信号）**：非空对象 ⇒ 片段（最直接；meting 的解码输出会丢它，
 *    但从 `meting.raw` 读得到）；
 * 2. **字节 / 时长指纹**：时长 ≥45s 时 —— 字节数与片段常量（481,115 ±15%）吻合 ⇒ 片段；
 *    或反推码率 < 64kbps（完整曲不可能这么低）⇒ 片段；
 * 3. 短时长（≤45s）或时长缺失：与片段常量同量级（≤512KB）一律从严 ⇒ 片段。
 *
 * ## 为什么短时长从严是**免费**的
 *
 * 登录态段只对 `playable=false`（VIP/付费）曲目是**唯一指望**；`playable=true` 的曲目
 * 在段内失败后仍会走「平台官方直试」拿到同一份完整 URL（换的只是 channel 名字）。
 * 因此从严的代价 = 极少数真实短曲从 `netease-session` 通道改走 `platform` 通道，
 * **不是**播放失败；而放宽的代价 = 用户真的听到 30 秒就断（本仓历史事故类）。
 */

/** ADR-0043 实测的试听片段字节常量（`fee=1`，40/40 全量一致）。 */
export const TRIAL_CLIP_BYTES = 481_115;
/** 片段常量指纹的容差（±15%）。 */
const TRIAL_SIZE_TOLERANCE = 0.15;
/** 反推码率下限（完整曲目不可能低于 64kbps）。 */
const MIN_FULL_BITRATE = 64_000;
/** 字节指纹检查的时长门槛（更短的曲目走「从严」分支）。 */
const MIN_DURATION_SEC_FOR_BYTE_CHECK = 45;
/** 短时长 / 无时长时的保险丝上限（≤ 512KB 从严按片段处理）。 */
const FUSE_BYTES = 512 * 1024;

export type CompletenessVerdict = 'full' | 'trial' | 'unknown';

export interface CompletenessInput {
  url: string;
  size?: number | null;
  /** `undefined` = 信号未知（raw 不可读）；`null` = 服务端明确无试听区间。 */
  freeTrialInfo?: { start?: number; end?: number } | null;
  durationMs?: number | null;
}

/**
 * 判定一条直链是否指向完整音源。
 * `unknown` 的调用方处置：**不当成功**（回退既有链），并在 detail 里说明信号缺失。
 */
export function judgeSourceCompleteness(input: CompletenessInput): CompletenessVerdict {
  if (!input.url) {
    return 'unknown';
  }

  // 1) 服务端显式信号最优先。
  if (input.freeTrialInfo && typeof input.freeTrialInfo === 'object') {
    return 'trial';
  }

  const size = typeof input.size === 'number' && Number.isFinite(input.size) && input.size > 0 ? input.size : null;
  const durationSec =
    typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) && input.durationMs > 0
      ? input.durationMs / 1000
      : null;

  if (size === null) {
    return 'unknown';
  }

  // 2) 字节 / 时长指纹（仅当时长足够长、指纹有判别力时启用）。
  if (durationSec !== null && durationSec >= MIN_DURATION_SEC_FOR_BYTE_CHECK) {
    const deltaRatio = Math.abs(size - TRIAL_CLIP_BYTES) / TRIAL_CLIP_BYTES;
    if (deltaRatio <= TRIAL_SIZE_TOLERANCE) {
      return 'trial';
    }
    if ((size * 8) / durationSec < MIN_FULL_BITRATE) {
      return 'trial';
    }
    return 'full';
  }

  // 3) 短时长 / 时长缺失：与片段常量同量级一律从严（代价见模块注释：只是回退既有链）。
  return size <= FUSE_BYTES ? 'trial' : 'full';
}
