/**
 * 语音合成设置页的展示口径（纯函数，环境无关）。
 *
 * 角色名来自 `/api/tts/models` 的 `characters`（官方 README 生成映射，best-effort）；
 * 「可用角色数」只认引擎 `/speakers`（`useTtsEngine.voices`），离线与未安装分别有独立文案，
 * 不用映射表估算「可用」。
 */

import type { TtsEngineState, TtsModelInfo, TtsModelState } from '@shared/types/tts.js';

export const missingModels = (models: readonly TtsModelInfo[]): TtsModelInfo[] =>
  models.filter((model) => model.state === 'missing');

/** 已装（磁盘上存在）：installed + 清单外，不算 missing。 */
export const installedModelCount = (models: readonly TtsModelInfo[]): number =>
  models.filter((model) => model.state !== 'missing').length;

/** 旧 main / 局部响应可能缺 characters：统一按空数组兜底（服务端正常总是提供）。 */
const charactersOf = (model: TtsModelInfo): readonly string[] => model.characters ?? [];

/** 缺失包行标签：角色名优先；表外回退为通用文案（不暴露 .vvm 文件名）。 */
export const missingModelLabel = (model: TtsModelInfo): string => {
  const characters = charactersOf(model);
  return characters.length > 0 ? characters.join(' / ') : '官方模型包';
};

/** 表外文件在诊断区仍要能自居其位，回退文案与主列表不同。 */
export const diagnosticsCharacterLabel = (model: TtsModelInfo): string => {
  const characters = charactersOf(model);
  return characters.length > 0 ? characters.join(' / ') : '未知角色';
};

/** 缺失包行是否显示「安装后角色出现在上方」的次级提示。 */
export const missingModelHint = (model: TtsModelInfo): string | null =>
  charactersOf(model).length > 0 ? null : '安装并重启后角色出现在上方';

export const modelStateLabel = (state: TtsModelState): string => {
  switch (state) {
    case 'installed':
      return '已安装';
    case 'missing':
      return '缺失';
    default:
      return '清单外';
  }
};

export const modelStateBadgeClass = (state: TtsModelState): string =>
  state === 'installed'
    ? 'bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]'
    : 'bg-[var(--ok-surface-3)] text-[var(--ok-text-muted)]';

/**
 * 摘要行：
 * - 未安装引擎 → 一句提示（不渲染「0 个角色可用」这种误导文案）
 * - 检测中 → 角色数未知
 * - 在线 → `/speakers` 长度；离线 → `—`
 */
export const roleSummaryText = (params: {
  modelCount: number;
  voiceCount: number | null;
  engineState: TtsEngineState | null;
}): string => {
  const { modelCount, voiceCount, engineState } = params;
  if (engineState === 'not_installed') {
    return '未检测到引擎，无法管理模型。';
  }
  const modelsPart = `已安装 ${modelCount} 个模型`;
  if (engineState === null) {
    return `${modelsPart} · 角色数检测中…`;
  }
  if (engineState !== 'online') {
    return `${modelsPart} · 角色数 —（引擎未运行）`;
  }
  return `${modelsPart} · ${voiceCount ?? 0} 个角色可用`;
};

export const modelsEmptyStateText = (manifestTag: string | null): string =>
  manifestTag ? `官方清单内的模型已全部安装（${manifestTag}）。` : '官方清单内的模型已全部安装。';
