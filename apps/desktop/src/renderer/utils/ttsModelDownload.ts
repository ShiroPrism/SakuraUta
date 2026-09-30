/**
 * VVM 模型「是否允许下载」的**纯判定**（单一来源；`TtsSettingsPanel.vue` 的
 * 按钮禁用与原因文案都从这里来，环境无关断言见 `apps/desktop/tests/tts-model-download.test.mjs`）。
 *
 * 背景（ADR-0037 决策 5 的实机事故）：官方清单必须按引擎 core 版本匹配
 * `releases/tags/<core>`；引擎离线/探测失败时服务端回落 `releases/latest` 且
 * `engineCoreVersion` 为空 —— 此时**无法验证兼容性**，而 latest 清单会把需要
 * 更高 core 的模型（实测 `n0.vvm` 装到 core 0.16.0 引擎上 `/speakers` 直接 500）
 * 当「缺失」列出来。在不知道引擎 core 版本的情况下开放下载，等于把已知的
 * 炸引擎路径重新递给用户 —— 禁止，直到引擎上线能探测到 core 版本。
 *
 * ⚠️ 刻意区分的一种**允许**情形：引擎**在线**（`engineCoreVersion` 有值）但
 * 官方仓库没有对应 tag（404 回落 latest，`manifestSource` 仍是 `latest-fallback`）
 * → 允许下载。用户已知自己的 core 版本、面板已给出「可能不兼容」警示，属知情
 * 选择；且装错仍有重启 `/speakers` 健康检查 + quarantine 自动回滚兜底。
 * 两种 latest-fallback 的差别只在 `engineCoreVersion` 是否有值，别合并处理。
 *
 * 本地 `.vvm` 导入**不经过**本判定（用户显式选择文件，且已有同一套回滚兜底）。
 */

import type { TtsManifestSource, TtsModelState } from '@shared/types/tts.js';

/** core 版本未知（引擎离线/探测失败）时禁止下载的原因文案。 */
export const MODEL_DOWNLOAD_BLOCKED_CORE_UNKNOWN = '引擎未连接，无法核对 CORE 版本；启动引擎后再下载';

/** 清单本身不可用（拉取失败/引擎未安装）时的原因文案（此时通常也没有可下载行）。 */
export const MODEL_DOWNLOAD_BLOCKED_NO_MANIFEST = '官方清单不可用，无法下载';

export interface TtsModelDownloadGate {
  allowed: boolean;
  /** 禁止时的原因（可直接展示）；允许时为 null。 */
  reason: string | null;
}

/**
 * 判定一个清单项当前是否允许下载。
 *
 * 闸门**只对 `missing` 有意义**（VVM 管理只补缺、永不覆盖 —— 本地已存在一律
 * `installed`，见 ADR-0037 决策 5）。`state` 传 `installed` / `unknown_local` 时
 * 恒为不允许且 `reason` 为 null —— 这两种状态根本没有下载动作（按钮不渲染），
 * 不是"被禁"。
 */
export function resolveModelDownloadGate(input: {
  state: TtsModelState;
  manifestSource: TtsManifestSource | null;
  engineCoreVersion: string | null;
}): TtsModelDownloadGate {
  const { state, manifestSource, engineCoreVersion } = input;
  if (state !== 'missing') {
    return { allowed: false, reason: null };
  }
  if (manifestSource === null) {
    // 清单拉取失败/引擎未安装：models 列表本就为空，这里是防御性收口。
    return { allowed: false, reason: MODEL_DOWNLOAD_BLOCKED_NO_MANIFEST };
  }
  if (manifestSource === 'latest-fallback' && !(engineCoreVersion ?? '').trim()) {
    // 无法核对兼容性 → 禁止（见文件头注释；引擎在线但 tag 404 的情形不走这里）。
    return { allowed: false, reason: MODEL_DOWNLOAD_BLOCKED_CORE_UNKNOWN };
  }
  return { allowed: true, reason: null };
}
